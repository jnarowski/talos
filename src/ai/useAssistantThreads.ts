import { useCallback, useEffect, useState } from "react";
import { subscribe } from "../sdk/events";
import { type Threads, type TurnStatus, listThreads } from "./assistant";

const CHECK_MS = 10_000;

/** Every thread's status, plus whether Claude can run and where. `info` is null until the first answer. */
export function useAssistantThreads() {
  const [info, setInfo] = useState<Threads | null>(null);

  const reload = useCallback(
    () => listThreads().then((t) => setInfo(t ?? null), (e) => console.error("assistant_threads:", e)),
    [],
  );
  useEffect(() => {
    reload();
    return subscribe("assistant-changed", reload);
  }, [reload]);

  // Events cover the normal case; this catches one missed while the window was asleep.
  const working = info?.threads.some((t) => t.status === "working") ?? false;
  useEffect(() => {
    if (!working) return;
    const id = setInterval(reload, CHECK_MS);
    return () => clearInterval(id);
  }, [working, reload]);

  const statusOf = (thread: string): TurnStatus | undefined => info?.threads.find((t) => t.id === thread)?.status;
  return { info, statusOf, reload };
}
