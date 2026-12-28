import { subtasksOf } from "./tidy";
import { type Idea, type Merge, type PlanData, type PlanDraft, type PlanTask, isRecurring, plainTitle, shownLabels } from "./weekPlan";

/** Repeats: finding two tasks for the same thing, and making them one without losing what either knows. */

const SMALL = new Set(["a", "an", "and", "at", "for", "in", "my", "of", "on", "the", "to", "with"]);
const wordsOf = (title: string) => new Set(title.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w && !SMALL.has(w)));

/** The same words, give or take one in a longer title. Different numbers mean different tasks. */
export function sameTitle(a: string, b: string): boolean {
  const [x, y] = [wordsOf(a), wordsOf(b)];
  const shared = [...x].filter((w) => y.has(w)).length;
  const all = x.size + y.size - shared;
  if (Math.min(x.size, y.size) < 2) return a.trim().toLowerCase() === b.trim().toLowerCase();
  const different = [...x, ...y].filter((w) => !(x.has(w) && y.has(w)));
  return shared / all >= 0.8 && !different.some((w) => /\d/.test(w));
}

/**
 * Which of two tasks to keep: a real one over a suggestion, then the one with the most that can't be
 * carried over. Null when merging would lose subtasks, a repeating schedule or notes that didn't load.
 */
export function mergePair(data: PlanData, a: PlanTask, b: PlanTask): { keep: PlanTask; drop: PlanTask } | null {
  const weight = (t: PlanTask) => Number(!t.suggested) * 8 + Number(subtasksOf(data, t.id) > 0) * 4 + Number(isRecurring(t)) * 2 + Number((t.task?.note_count ?? 0) > 0);
  const [keep, drop] = weight(a) > weight(b) ? [a, b] : [b, a];
  if (!keep.task || !drop.task || keep.suggested || subtasksOf(data, drop.id) > 0 || isRecurring(drop) || (drop.task.note_count ?? 0) > drop.comments.length) return null;
  // A subtask is part of something else.
  if (drop.task.parent_id === keep.id || keep.task.parent_id === drop.id) return null;
  return { keep, drop };
}

/** Tasks that say the same thing, as the one to let go and the one it repeats. */
export function findRepeats(data: PlanData, tasks: PlanTask[]): Map<string, PlanTask> {
  const repeats = new Map<string, PlanTask>();
  const open = tasks.filter((t) => t.task && !t.agent && !t.task.parent_id && !isRecurring(t));
  open.forEach((b, i) => {
    for (const a of open.slice(0, i)) {
      if (repeats.has(a.id) || repeats.has(b.id) || !sameTitle(a.title, b.title)) continue;
      const pair = mergePair(data, b, a) ?? { keep: a, drop: b };
      repeats.set(pair.drop.id, pair.keep);
    }
  });
  return repeats;
}

/** Everything `drop` knows that `keep` doesn't goes into `keep`. `drop` leaves Todoist once that's saved. */
export function mergeTasks(draft: PlanDraft, { keep, drop }: { keep: PlanTask; drop: PlanTask }): PlanDraft {
  const [to, from] = [keep.task!, drop.task!];
  const before: Merge["before"] = { edit: draft.edits[keep.id], place: draft.places[keep.id], minutes: draft.minutes[keep.id] };

  const notes = [
    plainTitle(from.content).toLowerCase() === plainTitle(to.content).toLowerCase() ? "" : `Also: ${from.content}`,
    from.description?.trim() === to.description?.trim() ? "" : (from.description?.trim() ?? ""),
    ...drop.comments.map((c) => c.content.trim()),
  ].filter(Boolean);
  const labels = [...new Set([...shownLabels(to), ...shownLabels(from)])];
  const edit = {
    ...draft.edits[keep.id],
    ...(notes.length && { description: [to.description?.trim(), ...notes].filter(Boolean).join("\n\n") }),
    ...(labels.length > shownLabels(to).length && { labels }),
    ...(from.priority > to.priority && { priority: from.priority }),
    ...(drop.deadline && (!keep.deadline || drop.deadline < keep.deadline) && { deadline: drop.deadline }),
  };

  const ideas: Record<string, Idea> = {};
  for (const [id, idea] of Object.entries(draft.ideas)) {
    const { duplicate, duplicateId, ask, ...rest } = idea;
    // What repeated the one that's gone repeats the one that's left.
    if (id === keep.id && duplicateId === drop.id) ideas[id] = rest;
    else ideas[id] = duplicateId === drop.id ? { ...idea, duplicateId: keep.id, duplicate: keep.title } : idea;
  }
  return {
    ...draft,
    ideas,
    edits: Object.keys(edit).length ? { ...draft.edits, [keep.id]: edit } : draft.edits,
    places: !keep.place.day && drop.place.day ? { ...draft.places, [keep.id]: drop.place } : draft.places,
    minutes: keep.minutes === null && drop.minutes !== null ? { ...draft.minutes, [keep.id]: { value: drop.minutes, by: "you" } } : draft.minutes,
    outcomes: { ...draft.outcomes, [drop.id]: drop.suggested ? "dismissed" : "deleted" },
    merged: { ...draft.merged, [drop.id]: { into: keep.id, before } },
  };
}
