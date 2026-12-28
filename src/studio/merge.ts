import type { Proposal } from "./queue";
import { isReviewNote } from "./review";
import type { Change } from "./saveCard";
import { type PlanData, type PlanTask, duration, isParked, isRecurring, isSomedayLabel, plainTitle, shortDay, shownLabels, subtasksOf } from "./weekPlan";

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

export type Pair = { keep: PlanTask; drop: PlanTask };

/** Why `drop` can't go into `keep` without losing something, or null when it can. */
export function mergeBlock(data: PlanData, { keep, drop }: Pair): string | null {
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
 * carried over, then one that isn't in Someday. Null when merging would lose something.
 */
export function mergePair(data: PlanData, a: PlanTask, b: PlanTask): Pair | null {
  const weight = (t: PlanTask) => Number(!t.suggested) * 16 + Number(subtasksOf(data, t.id) > 0) * 8 + Number(isRecurring(t)) * 4 + Number((t.task.note_count ?? 0) > 0) * 2 + Number(!isParked(t));
  const [keep, drop] = weight(a) > weight(b) ? [a, b] : [b, a];
  return mergeBlock(data, { keep, drop }) ? null : { keep, drop };
}

/** Two tasks, whichever comes first. */
export const pairKey = (a: string, b: string) => [a, b].sort().join("|");

/**
 * Pairs that may be one task and can be merged: the ones that say the same, then the ones Claude noticed.
 * Each task is in one pair at a time. `apart` are pairs you kept.
 */
export function findPairs(data: PlanData, tasks: PlanTask[], proposals: Record<string, Proposal>, apart: string[]): Pair[] {
  const open = tasks.filter((t) => !t.agent && !t.task.parent_id && !isRecurring(t));
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const taken = new Set<string>();
  const pairs: Pair[] = [];
  const add = (a: PlanTask, b: PlanTask) => {
    if (a.id === b.id || taken.has(a.id) || taken.has(b.id) || apart.includes(pairKey(a.id, b.id))) return;
    const pair = mergePair(data, a, b);
    if (!pair) return;
    pairs.push(pair);
    taken.add(a.id).add(b.id);
  };
  open.forEach((b, i) => open.slice(0, i).forEach((a) => sameTitle(a.title, b.title) && add(b, a)));
  for (const t of open) {
    const other = byId.get(proposals[t.id]?.duplicateOf ?? "");
    if (other && !other.agent) add(t, other);
  }
  return pairs;
}

const linksIn = (text: string) => text.match(/https?:\/\/[^\s)]+/g) ?? [];

/** With no description of its own, `keep` takes the other one's. A suggestion's says where it came from, so that's a note. */
const takesDescription = ({ keep, drop }: Pair) => !keep.task.description?.trim() && Boolean(drop.task.description?.trim()) && !drop.suggested;

/** What `drop` says that `keep` doesn't, to add to it as a comment. Null when there's nothing. */
function mergeNote({ keep, drop }: Pair): string | null {
  const [to, from] = [keep.task, drop.task];
  const known = [to.description ?? "", ...keep.comments.map((c) => c.content)];
  const said = [takesDescription({ keep, drop }) ? "" : (from.description ?? ""), ...drop.comments.map((c) => c.content).filter((c) => !isReviewNote(c))];
  const texts = [...new Set(said.map((x) => x.trim()))].filter((x) => x && !known.some((k) => k.includes(x)));
  const sameName = sameTitle(plainTitle(from.content), plainTitle(to.content)) && linksIn(from.content).every((l) => to.content.includes(l));
  return texts.length || !sameName ? [`Merged from “${from.content}”`, ...texts].join("\n\n") : null;
}

/** Everything `drop` knows that `keep` doesn't, and the same in words. */
export function mergeChange(pair: Pair): { change: Change; note: string | null; gains: string[] } {
  const { keep, drop } = pair;
  const had = shownLabels(keep.task);
  // It's only still in Someday when both were.
  const active = isParked(keep) !== isParked(drop);
  const addLabels = shownLabels(drop.task).filter((l) => !had.includes(l) && !(active && isSomedayLabel(l)));
  const dropLabels = active ? had.filter(isSomedayLabel) : [];
  const change: Change = {
    ...(takesDescription(pair) && { description: drop.task.description }),
    ...(addLabels.length && { addLabels }),
    ...(dropLabels.length && { dropLabels }),
    ...(drop.task.priority > keep.task.priority && { priority: drop.task.priority }),
    ...(drop.deadline && (!keep.deadline || drop.deadline < keep.deadline) && { deadline: drop.deadline }),
    ...(!keep.day && drop.day && { day: drop.day }),
    ...(keep.minutes === null && drop.minutes !== null && { minutes: drop.minutes }),
  };
  const note = mergeNote(pair);
  const gains = [
    ...addLabels.map((l) => `+ ${l}`),
    change.minutes && `+ ${duration(change.minutes)}`,
    change.day && `+ ${shortDay(change.day)}`,
    change.deadline && `+ deadline ${shortDay(change.deadline)}`,
    change.priority && `+ P${5 - change.priority}`,
    dropLabels.length > 0 && "out of Someday",
    change.description && "+ its description",
    note && (note.includes("\n\n") ? "+ its notes, as a comment" : "+ the other title, as a comment"),
  ].filter((x) => typeof x === "string");
  return { change, note, gains };
}
