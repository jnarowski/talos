import type { SyncCommand } from "../widgets/todoist";
import type { GroupId, Idea, Proposal } from "./queue";

/** This week's queue, kept on this Mac: what Claude proposed and what you decided. */

const STORE = "talos-plan-queue";

export type Decision = {
  /** The card's key: a task id, or both of a pair. */
  key: string;
  group: GroupId;
  title: string;
  /** `was` is a suggestion you had already done. */
  state: "yes" | "no" | "was";
  /** What happened, in words. */
  summary: string;
  /** Where the card was in its group, so it stays there. */
  at: number;
  /** The tasks it's about, which get no other card this week. */
  ids: string[];
  /** Takes it back in Todoist. Null when that can't be done. */
  undo: SyncCommand[] | null;
  /** On its way to Todoist, or waiting to be. */
  saving?: boolean;
};

export type Stored = {
  week: string;
  proposals: Record<string, Proposal>;
  /** New tasks Claude suggests for your goals. Null until it has been asked. */
  ideas: Idea[] | null;
  /** Tasks Claude has been asked about, so one it leaves out isn't asked about forever. */
  asked: string[];
  decisions: Decision[];
  /** The question Claude is still answering, and the tasks it's about. */
  pending: { turn: number; ids: string[]; at: number } | null;
};

export function readStore(week: string): Stored {
  const fresh: Stored = { week, proposals: {}, ideas: null, asked: [], decisions: [], pending: null };
  try {
    const stored = JSON.parse(localStorage.getItem(STORE) ?? "null") as Partial<Stored> | null;
    if (stored?.week === week) return { ...fresh, ...stored };
  } catch {
    // Unreadable: start fresh.
  }
  return fresh;
}

/** A decision counts once Todoist has it. */
export function writeStore(stored: Stored) {
  try {
    localStorage.setItem(STORE, JSON.stringify({ ...stored, decisions: stored.decisions.filter((d) => !d.saving) }));
  } catch (e) {
    console.error("saving the plan queue:", e);
  }
}
