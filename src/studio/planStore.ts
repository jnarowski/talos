import { type Task, type TodoistProject, type TodoistSection, fetchProjects, fetchSections, fetchTasks } from "../widgets/todoist";
import { type PlanDraft, emptyDraft, fridayOf } from "./weekPlan";

/** The unsaved plan, kept on this Mac. Plan writes it on every change, and Recap adds to it. */

const STORE = "talos-week-plan";
/** Recap changed the plan while the Plan screen is open. */
const CHANGED = "talos-week-plan-changed";

export type Stored = {
  week: string;
  draft: PlanDraft;
  seen: string[];
  tidySkipped: boolean;
  planSaved: boolean;
  /** Titles Recap suggested that you turned down. */
  notNow: string[];
};

/** Unsaved changes survive closing the window, until the next week comes up. */
export function readStore(week: string): Stored {
  const fresh: Stored = { week, draft: emptyDraft(), seen: [], tidySkipped: false, planSaved: false, notNow: [] };
  try {
    const stored = JSON.parse(localStorage.getItem(STORE) ?? "null") as Stored | null;
    // Drafts from before plans went by due date had "any day" as a pick without a day.
    for (const place of Object.values(stored?.draft?.places ?? {}) as { day: string | null; picked?: boolean }[]) {
      if (place.picked && !place.day) place.day = fridayOf(week);
    }
    if (stored?.week === week && stored.draft) return { ...fresh, ...stored, draft: { ...emptyDraft(), ...stored.draft } };
  } catch {
    // Unreadable: start fresh.
  }
  return fresh;
}

export function writeStore(stored: Stored) {
  try {
    localStorage.setItem(STORE, JSON.stringify(stored));
  } catch (e) {
    console.error("saving the plan draft:", e);
  }
}

/** Change the stored plan from outside the Plan screen. */
export function editStore(week: string, edit: (stored: Stored) => Stored): Stored {
  const next = edit(readStore(week));
  writeStore(next);
  window.dispatchEvent(new Event(CHANGED));
  return next;
}

export function onStoreEdited(handler: () => void): () => void {
  window.addEventListener(CHANGED, handler);
  return () => window.removeEventListener(CHANGED, handler);
}

export type Loaded = { tasks: Task[]; projects: TodoistProject[]; sections: TodoistSection[] };

export async function loadTasks(): Promise<Loaded> {
  const [tasks, projects, sections] = await Promise.all([fetchTasks("!assigned to: others"), fetchProjects(), fetchSections()]);
  return { tasks, projects, sections };
}
