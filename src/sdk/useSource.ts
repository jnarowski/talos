import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { nextDelaySec } from "./schedule";
import { useCanvasVisible } from "./visibility";

export type Freshness = { updatedAt: number | null; intervalSec: number; error: string | null; retryAt: number | null };

/** The widget frame provides this so it can show "Updated 3m ago" / stale / retrying. */
export const FreshnessContext = createContext<(f: Freshness) => void>(() => {});

export type Source<T> = {
  data: T | null;
  error: string | null;
  updatedAt: number | null;
  loading: boolean;
  refresh: () => void;
};

/**
 * Poll a data source for a widget: refreshes every `intervalSec`, backs off exponentially on
 * errors, pauses while Talos isn't visible, and refreshes immediately on becoming visible
 * if the data is due. `key` restarts it (e.g. when the URL in the widget's config changes).
 */
export function useSource<T>(fetcher: () => Promise<T>, { intervalSec, key }: { intervalSec: number; key: unknown }): Source<T> {
  const visible = useCanvasVisible();
  const report = useContext(FreshnessContext);
  const [state, setState] = useState<Omit<Source<T>, "refresh">>({ data: null, error: null, updatedAt: null, loading: true });
  const failures = useRef(0);
  const dueAt = useRef(0); // ms timestamp of the next scheduled fetch
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const [tick, setTick] = useState(0);

  const run = useCallback(async () => {
    setState((s) => ({ ...s, loading: true }));
    try {
      const data = await fetcherRef.current();
      failures.current = 0;
      const now = Date.now();
      dueAt.current = now + intervalSec * 1000;
      setState({ data, error: null, updatedAt: now, loading: false });
    } catch (e) {
      failures.current += 1;
      dueAt.current = Date.now() + nextDelaySec(intervalSec, failures.current) * 1000;
      setState((s) => ({ ...s, error: String(e instanceof Error ? e.message : e), loading: false }));
    }
    setTick((t) => t + 1);
  }, [intervalSec]);

  // New source → start over.
  useEffect(() => {
    failures.current = 0;
    dueAt.current = 0;
    setState({ data: null, error: null, updatedAt: null, loading: true });
    setTick((t) => t + 1);
  }, [key, intervalSec]);

  // Schedule the next fetch, only while visible.
  useEffect(() => {
    clearTimeout(timer.current);
    if (!visible) return;
    timer.current = setTimeout(run, Math.max(0, dueAt.current - Date.now()));
    return () => clearTimeout(timer.current);
  }, [visible, tick, run]);

  useEffect(() => {
    report({
      updatedAt: state.updatedAt,
      intervalSec,
      error: state.error,
      retryAt: state.error ? dueAt.current : null,
    });
  }, [state.updatedAt, state.error, intervalSec, report]);

  const refresh = useCallback(() => {
    dueAt.current = 0;
    setTick((t) => t + 1);
  }, []);

  return { ...state, refresh };
}
