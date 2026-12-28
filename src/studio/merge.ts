import { isReviewNote } from "./notes";
import { subtasksOf } from "./tidy";
import { type Idea, type Merge, type PlanData, type PlanDraft, type PlanTask, duration, isParked, isRecurring, plainTitle, planTasks, shortDay, shownLabels } from "./weekPlan";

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

const SOMEDAY = /^(?:maybe )?someday\b/i;

export type Pair = { keep: PlanTask; drop: PlanTask };

/** Why `drop` can't go into `keep` without losing something, or null when it can. */
export function mergeBlock(data: PlanData, { keep, drop }: Pair): string | null {
  if (!keep.task || !drop.task) return "one isn’t in Todoist yet";
  if (keep.suggested) return "a suggestion isn’t a real task yet";
  // A subtask is part of something else.
  if (drop.task.parent_id === keep.id || keep.task.parent_id === drop.id) return "one is a subtask of the other";
  if (subtasksOf(data, drop.id) > 0) return `“${drop.title}” has subtasks`;
  if (isRecurring(drop)) return `“${drop.title}” repeats on a schedule`;
  if ((drop.task.note_count ?? 0) > drop.comments.length) return `the notes on “${drop.title}” didn’t load`;
  if (drop.comments.some((c) => c.file_attachment)) return `a note on “${drop.title}” has a file`;
  return null;
}

/**
 * Which of two tasks to keep: a real one over a suggestion, then the one with the most that can't be
 * carried over, then one that isn't in Someday. Null when merging would lose subtasks, a repeating schedule or notes that didn't load.
 */
export function mergePair(data: PlanData, a: PlanTask, b: PlanTask): Pair | null {
  const weight = (t: PlanTask) => Number(!t.suggested) * 16 + Number(subtasksOf(data, t.id) > 0) * 8 + Number(isRecurring(t)) * 4 + Number((t.task?.note_count ?? 0) > 0) * 2 + Number(!isParked(t));
  const [keep, drop] = weight(a) > weight(b) ? [a, b] : [b, a];
  return mergeBlock(data, { keep, drop }) ? null : { keep, drop };
}

/** Two tasks, whichever comes first. */
export const pairKey = (a: string, b: string) => [a, b].sort().join("|");

/** Tasks that say the same thing, as the one to let go and the one it repeats. `apart` are pairs you kept. */
export function findRepeats(data: PlanData, tasks: PlanTask[], apart: string[] = []): Map<string, PlanTask> {
  const repeats = new Map<string, PlanTask>();
  const open = tasks.filter((t) => t.task && !t.agent && !t.task.parent_id && !isRecurring(t));
  open.forEach((b, i) => {
    for (const a of open.slice(0, i)) {
      if (repeats.has(a.id) || repeats.has(b.id) || apart.includes(pairKey(a.id, b.id)) || !sameTitle(a.title, b.title)) continue;
      const pair = mergePair(data, b, a) ?? { keep: a, drop: b };
      repeats.set(pair.drop.id, pair.keep);
    }
  });
  return repeats;
}

/** A task and the one it repeats. `same` when their titles say so, not just Claude. */
export type Twin = { task: PlanTask; other: PlanTask; same: boolean };

/** Every pair that may be one task: the ones that say the same, then the ones Claude noticed. */
export function findTwins(data: PlanData, tasks: PlanTask[], draft: PlanDraft, apart: string[]): Twin[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const twins: Twin[] = [...findRepeats(data, tasks, apart)].map(([id, other]) => ({ task: byId.get(id)!, other, same: true }));
  const seen = new Set(twins.map((w) => pairKey(w.task.id, w.other.id)));
  const listed = new Set(twins.map((w) => w.task.id));
  for (const task of tasks) {
    const other = byId.get(draft.ideas[task.id]?.duplicateId ?? "");
    if (!other?.task || !task.task || task.agent || task.task.parent_id || listed.has(task.id)) continue;
    const key = pairKey(task.id, other.id);
    if (seen.has(key) || apart.includes(key)) continue;
    seen.add(key);
    twins.push({ task, other, same: false });
  }
  return twins;
}

/** Drop what Claude said about pairs you kept, so it doesn't ask again. */
export function keepApart(draft: PlanDraft, apart: string[]): PlanDraft {
  const stale = Object.entries(draft.ideas).filter(([id, i]) => i.duplicateId && apart.includes(pairKey(id, i.duplicateId)));
  if (!stale.length) return draft;
  const cleared = stale.map(([id, { duplicate: _d, duplicateId: _i, ask: _a, remove: _r, why: _w, ...rest }]) => [id, rest] as const);
  return { ...draft, ideas: { ...draft.ideas, ...Object.fromEntries(cleared) } };
}

const linksIn = (text: string) => text.match(/https?:\/\/[^\s)]+/g) ?? [];

/** What `drop` says that `keep` doesn't, to add to it as a comment. Null when there's nothing. */
function mergeNote(draft: PlanDraft, { keep, drop }: Pair): string | null {
  const [to, from] = [keep.task!, drop.task!];
  const known = [to.description ?? "", ...keep.comments.map((c) => c.content), ...Object.values(draft.merged).flatMap((m) => (m.into === keep.id && m.note ? [m.note.text] : []))];
  // Notes that came with an earlier merge into `drop` aren't in Todoist yet, and find their own way.
  const texts = [...new Set([takesDescription({ keep, drop }) ? "" : (from.description ?? ""), ...drop.comments.map((c) => c.content).filter((c) => !isReviewNote(c))].map((x) => x.trim()))].filter((x) => x && !known.some((k) => k.includes(x)));
  const sameName = sameTitle(plainTitle(from.content), plainTitle(to.content)) && linksIn(from.content).every((l) => to.content.includes(l));
  return texts.length || !sameName ? [`Merged from “${from.content}”`, ...texts].join("\n\n") : null;
}

/** With no description of its own, `keep` takes the other one's. A suggestion's says where it came from, so that's a note. */
const takesDescription = ({ keep, drop }: Pair) => !keep.task!.description?.trim() && Boolean(drop.task!.description?.trim()) && !drop.suggested;

/** Everything `drop` knows that `keep` doesn't goes into `keep`. `drop` leaves Todoist once that's saved. */
export function mergeTasks(draft: PlanDraft, { keep, drop }: Pair): PlanDraft {
  const [to, from] = [keep.task!, drop.task!];
  const before: Merge["before"] = { edit: draft.edits[keep.id], place: draft.places[keep.id], minutes: draft.minutes[keep.id] };

  const note = mergeNote(draft, { keep, drop });
  const nth = Object.values(draft.merged).filter((m) => m.into === keep.id).length;
  // It's only still in Someday when both were.
  const active = isParked(keep) !== isParked(drop);
  const labels = [...new Set([...shownLabels(to), ...shownLabels(from)])].filter((l) => !active || !SOMEDAY.test(l.trim()));
  const edit = {
    ...draft.edits[keep.id],
    ...(takesDescription({ keep, drop }) && { description: from.description }),
    ...(labels.join() !== shownLabels(to).join() && { labels }),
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
    merged: { ...draft.merged, [drop.id]: { into: keep.id, nth, ...(note && { note: { uuid: crypto.randomUUID(), text: note } }), before } },
  };
}

/** Merge several pairs in a row, leaving out any that an earlier one made impossible. */
export function mergeAll(data: PlanData, draft: PlanDraft, pairs: Pair[]): PlanDraft {
  return pairs.reduce((d, pair) => {
    // As they are after the merges before this one.
    const now = planTasks(data, d);
    const [keep, drop] = [pair.keep, pair.drop].map((p) => now.find((t) => t.id === p.id));
    return keep && drop && !mergeBlock(data, { keep, drop }) ? mergeTasks(d, { keep, drop }) : d;
  }, draft);
}

/** What `keep` gets from `drop`, in words. */
export function mergeGains(draft: PlanDraft, pair: Pair): string[] {
  const { keep, drop } = pair;
  const after = mergeTasks(draft, pair);
  const edit = after.edits[keep.id] ?? {};
  const had = shownLabels(keep.task!);
  const added = (edit.labels ?? []).filter((l) => !had.includes(l));
  const woken = edit.labels && had.some((l) => SOMEDAY.test(l.trim()) && !edit.labels!.includes(l));
  const place = after.places[keep.id];
  return [
    takesDescription(pair) && "description",
    after.merged[drop.id].note && (after.merged[drop.id].note!.text.includes("\n\n") ? "notes, as a comment" : "title, as a comment"),
    place !== draft.places[keep.id] && place?.day && `date ${shortDay(place.day)}`,
    edit.deadline && edit.deadline !== keep.deadline && `deadline ${shortDay(edit.deadline)}`,
    edit.priority && edit.priority !== keep.task!.priority && `priority P${5 - edit.priority}`,
    added.length > 0 && `${added.length === 1 ? "label" : "labels"} ${added.join(", ")}`,
    woken && "out of Someday",
    keep.minutes === null && drop.minutes !== null && `estimate ${duration(drop.minutes)}`,
  ].filter((x) => typeof x === "string");
}
