// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FreshnessContext, useSource } from "./useSource";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let visibility: DocumentVisibilityState = "visible";
beforeEach(() => {
  vi.useFakeTimers();
  visibility = "visible";
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility });
});
afterEach(() => vi.useRealTimers());

const setVisible = (v: boolean) =>
  act(() => {
    visibility = v ? "visible" : "hidden";
    document.dispatchEvent(new Event("visibilitychange"));
  });

const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

function mount(fetcher: () => Promise<number>) {
  const seen: { data: number | null; error: string | null }[] = [];
  function W() {
    const s = useSource(fetcher, { intervalSec: 60, key: "k" });
    seen.push({ data: s.data, error: s.error });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  act(() => root.render(<W />));
  return { seen, root };
}

describe("useSource", () => {
  it("fetches immediately, then every interval", async () => {
    let n = 0;
    const fetcher = vi.fn(async () => ++n);
    const { seen, root } = mount(fetcher);
    await flush();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(seen[seen.length - 1].data).toBe(1);
    await advance(59_000);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await advance(1_000);
    expect(fetcher).toHaveBeenCalledTimes(2);
    act(() => root.unmount());
  });

  it("backs off after errors and keeps the last good data", async () => {
    let fail = false;
    const fetcher = vi.fn(async () => {
      if (fail) throw new Error("down");
      return 7;
    });
    const { seen, root } = mount(fetcher);
    await flush();
    fail = true;
    await advance(60_000); // failure 1 → retry in 60s
    expect(seen[seen.length - 1]).toEqual({ data: 7, error: "down" });
    await advance(60_000); // failure 2 → retry in 120s
    expect(fetcher).toHaveBeenCalledTimes(3);
    await advance(60_000);
    expect(fetcher).toHaveBeenCalledTimes(3);
    await advance(60_000);
    expect(fetcher).toHaveBeenCalledTimes(4);
    act(() => root.unmount());
  });

  it("pauses while hidden and catches up when visible again", async () => {
    const fetcher = vi.fn(async () => 1);
    const { root } = mount(fetcher);
    await flush();
    setVisible(false);
    await advance(10 * 60_000);
    expect(fetcher).toHaveBeenCalledTimes(1);
    setVisible(true);
    await flush();
    expect(fetcher).toHaveBeenCalledTimes(2);
    act(() => root.unmount());
  });

  it("ignores stale responses when key changes mid-flight", async () => {
    let resolveA!: (v: number) => void;
    let resolveB!: (v: number) => void;
    const seen: (number | null)[] = [];
    function W({ sourceKey }: { sourceKey: string }) {
      const s = useSource(
        () => new Promise<number>((r) => (sourceKey === "a" ? (resolveA = r) : (resolveB = r))),
        { intervalSec: 60, key: sourceKey },
      );
      seen.push(s.data);
      return null;
    }
    const root = createRoot(document.createElement("div"));
    act(() => root.render(<W sourceKey="a" />));
    await flush();
    act(() => root.render(<W sourceKey="b" />));
    await flush();
    await act(async () => {
      resolveB(2);
      await Promise.resolve();
    });
    expect(seen[seen.length - 1]).toBe(2);
    await act(async () => {
      resolveA(1);
      await Promise.resolve();
    });
    expect(seen[seen.length - 1]).toBe(2);
    act(() => root.unmount());
  });

  it("does not update state after unmount", async () => {
    let resolveFetch!: (v: number) => void;
    const report = vi.fn();
    function W() {
      useSource(() => new Promise<number>((r) => (resolveFetch = r)), { intervalSec: 60, key: "u" });
      return null;
    }
    const root = createRoot(document.createElement("div"));
    act(() => root.render(<FreshnessContext.Provider value={report}><W /></FreshnessContext.Provider>));
    await flush();
    const callsBeforeUnmount = report.mock.calls.length;
    act(() => root.unmount());
    await act(async () => {
      resolveFetch(99);
      await Promise.resolve();
    });
    expect(report).toHaveBeenCalledTimes(callsBeforeUnmount);
  });

  it("skips freshness reporting when reportFreshness is false", async () => {
    const report = vi.fn();
    function W() {
      useSource(async () => 42, { intervalSec: 60, key: "secondary", reportFreshness: false });
      return null;
    }
    const root = createRoot(document.createElement("div"));
    act(() => root.render(<FreshnessContext.Provider value={report}><W /></FreshnessContext.Provider>));
    await flush();
    expect(report).not.toHaveBeenCalled();
    act(() => root.unmount());
  });
});
