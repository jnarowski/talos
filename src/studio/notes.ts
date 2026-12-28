import type { TodoistComment } from "../widgets/todoist";
import { isoDay } from "../widgets/todoist";
import type { Reviews } from "./review";
import type { PlanDraft, PlanTask } from "./weekPlan";

/** What you decide in Tidy up, kept as comments on the task in Todoist. They're sent when you save. */

const REVIEWED = "Reviewed: ";
export const isReviewNote = (text: string) => text.startsWith(REVIEWED);

/** Add a line to the comment a task gets when you save. */
export function addNote(draft: PlanDraft, id: string, line: string, apart?: string): PlanDraft {
  const old = draft.notes[id];
  const key = apart ?? old?.apart;
  return { ...draft, notes: { ...draft.notes, [id]: { uuid: old?.uuid ?? crypto.randomUUID(), text: [old?.text, line].filter(Boolean).join("\n"), ...(key && { apart: key }) } } };
}

/** Change the comment, or leave it out when it's empty. */
export function editNote(draft: PlanDraft, id: string, text: string): PlanDraft {
  if (text.trim()) return { ...draft, notes: { ...draft.notes, [id]: { ...draft.notes[id], text: text.trim() } } };
  const { [id]: _gone, ...notes } = draft.notes;
  return { ...draft, notes };
}

const reason = (draft: PlanDraft, t: PlanTask) => (draft.ideas[t.id]?.why ? ` Claude’s reason: ${draft.ideas[t.id].why}` : "");

/** Say what you decided about a task. With `agreed`, Claude's reason goes along. A suggestion you accept becomes a new task, so there's nothing to say. */
export const noteReview = (draft: PlanDraft, t: PlanTask, what: string, agreed = false): PlanDraft => (t.suggested ? draft : addNote(draft, t.id, `${REVIEWED}${what}.${agreed ? reason(draft, t) : ""}`));

const ADVICE = { done: "it was done", someday: "Someday", delete: "deleting it", dismiss: "dismissing it" };

/** You kept it, maybe against Claude's advice. */
export function noteKept(draft: PlanDraft, t: PlanTask, what = "kept"): PlanDraft {
  const idea = draft.ideas[t.id];
  const noted = noteReview(draft, t, what);
  return idea?.remove && !t.suggested ? addNote(noted, t.id, `Claude suggested ${ADVICE[idea.remove]}${idea.why ? `: ${idea.why}` : "."}`) : noted;
}

/** You took it off the list. A deleted task takes its comments with it, so it gets none. */
export const noteGone = (draft: PlanDraft, t: PlanTask, outcome: "done" | "dismissed"): PlanDraft => {
  const { [t.id]: _old, ...notes } = draft.notes;
  return addNote({ ...draft, notes }, t.id, `${outcome === "done" ? "Already done." : "Dismissed."}${draft.ideas[t.id]?.remove ? reason(draft, t) : ""}`);
};

/** Reviews saved from another Mac or another copy of Talos count here too. */
export function readReviewed(reviews: Reviews, comments: Record<string, TodoistComment[]>): Reviews {
  const found = Object.entries(comments).flatMap(([id, list]) => {
    const day = list.filter((c) => isReviewNote(c.content)).map((c) => isoDay(new Date(c.posted_at))).sort().pop();
    return day && day > (reviews.reviewed[id] ?? "") ? [[id, day] as const] : [];
  });
  return found.length ? { ...reviews, reviewed: { ...reviews.reviewed, ...Object.fromEntries(found) } } : reviews;
}
