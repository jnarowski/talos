import { createContext } from "react";
import type { FocusRecord } from "../widgets/focus";

/** Completed focus sessions. They live in app state, outside any widget, so deleting one keeps them. */
export const FocusLogContext = createContext<{ sessions: FocusRecord[]; add: (record: FocusRecord) => void }>({
  sessions: [],
  add: () => {},
});
