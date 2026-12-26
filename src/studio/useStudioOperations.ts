import { useCallback, useRef, useState } from "react";
import type { SyncReport } from "./plannerUtils";

type Operation = "sync" | "cleanup" | "reload" | "direction";

/** Owned by the studio window so switching tabs cannot release a pending write. */
export function useStudioOperations() {
  const locked = useRef(false);
  const [active, setActive] = useState<Operation | null>(null);
  const [syncReport, setSyncReport] = useState<SyncReport | null>(null);
  const [undoMessage, setUndoMessage] = useState<string | null>(null);

  const begin = useCallback((operation: Operation) => {
    if (locked.current) return false;
    locked.current = true;
    setActive(operation);
    if (operation === "reload") {
      setSyncReport(null);
      setUndoMessage(null);
    }
    return true;
  }, []);
  const finish = useCallback(() => {
    locked.current = false;
    setActive(null);
  }, []);

  return { active, begin, finish, syncReport, setSyncReport, undoMessage, setUndoMessage };
}

export type StudioOperations = ReturnType<typeof useStudioOperations>;
