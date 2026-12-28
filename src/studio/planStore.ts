import { type Task, type TodoistProject, type TodoistSection, fetchProjects, fetchSections, fetchTasks } from "../widgets/todoist";
import { type PlanDraft, emptyDraft, fridayOf } from "./weekPlan";

/** The unsaved plan, kept on this Mac. Plan writes it on every change. */

const STORE = "talos-week-plan";

export type Stored = {
  week: string;
  draft: PlanDraft;
  seen: string[];
  tidySkipped: boolean;
  planSaved: boolean;
  /** Repeating tasks you completed here. Todoist keeps them open, on their next date. */
  completed: string[];
};

/** Unsaved changes survive closing the window, until the next week comes up. */
export function readStore(week: string): Stored {
  const fresh: Stored = { week, draft: emptyDraft(), seen: [], tidySkipped: false, planSaved: false, completed: [] };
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

export type Loaded = { tasks: Task[]; projects: TodoistProject[]; sections: TodoistSection[] };

export async function loadTasks(): Promise<Loaded> {
  const [tasks, projects, sections] = await Promise.all([fetchTasks("!assigned to: others"), fetchProjects(), fetchSections()]);
  return { tasks, projects, sections };
}
