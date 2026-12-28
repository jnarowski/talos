import { type TodoistComment, isoDay } from "../widgets/todoist";
import { addDaysIso } from "./recapUtils";
import { type PlanTask, isParked, isRecurring, isSomeday } from "./weekPlan";

/** What the Plan screen remembers from week to week: what you decided to keep, and the tasks to tidy up. */

/** A filed task this old should have earned its place. */
const OLD_DAYS = 30;
/** How long a decision to keep a task holds, and how long one waits in Someday before you're asked about it. */
const REST_DAYS = 90;
/** How many tasks to tidy up at a time. */
export const BATCH = 10;

type Batch = {
  monday: string;
  /** The week's tasks to tidy up with the title each had, so a rewrite counts. Only grows when you load more. */
  picked: Record<string, string>;
  /** How many there were at first. Clearing that many keeps the streak. */
  goal: number;
  /** How many are dealt with, duplicates too, and how many need tidying in all. */
  cleared: number;
  count: number;
  /** How many there were at the end of last week. */
  before: number | null;
  /** Weeks in a row, before this one, that you reached the goal. */
  streak: number;
};

/** A task that needs tidying and why: a date that can't be right, its age, or only something it's missing. */
export type Messy = { task: PlanTask; kind: "wrong" | "old" | "gap"; problem: string };

export type Reviews = {
  /** Task id to the day you last decided to keep it. */
  reviewed: Record<string, string>;
  /** Task id to the day it was first seen in Someday. Null until the first look. */
  parked: Record<string, string> | null;
  /** Projects and sections that aren't task lists, like wishes. */
  ignored: string[];
  /** Pairs you said aren't the same task, as `pairKey`s. */
  apart: string[];
  /** Titles of Claude's ideas you decided on, so it doesn't have them again. */
  ideas: string[];
  batch: Batch | null;
};

const STORE = "talos-tidy-reviews";
const none: Reviews = { reviewed: {}, parked: null, ignored: [], apart: [], ideas: [], batch: null };

export function readReviews(): Reviews {
  try {
    const { reviewed, parked, ignored, apart, ideas, batch } = { ...none, ...(JSON.parse(localStorage.getItem(STORE) ?? "null") as Partial<Reviews> | null) };
    return { reviewed, parked, ignored, apart, ideas, batch };
  } catch {
    return none;
  }
}

export function writeReviews(reviews: Reviews) {
  try {
    localStorage.setItem(STORE, JSON.stringify(reviews));
  } catch (e) {
    console.error("saving reviews:", e);
  }
}

const REVIEWED = "Reviewed: ";
/** A comment that says what you decided about a task, for next time. */
export const reviewNote = (what: string) => `${REVIEWED}${what}`;
/** On a task you ignored in Tidy up. It never comes up again for its age or for what it's missing while it has this comment. */
export const IGNORE_NOTE = reviewNote("fine where it is.");
export const isReviewNote = (text: string) => text.startsWith(REVIEWED);

/** Reviews saved from another Mac or another copy of Talos count here too. */
export function readReviewed(reviews: Reviews, comments: Record<string, TodoistComment[]>): Reviews {
  const found = Object.entries(comments).flatMap(([id, list]) => {
    const day = list.filter((c) => isReviewNote(c.content)).map((c) => isoDay(new Date(c.posted_at))).sort().pop();
    return day && day > (reviews.reviewed[id] ?? "") ? [[id, day] as const] : [];
  });
  return found.length ? { ...reviews, reviewed: { ...reviews.reviewed, ...Object.fromEntries(found) } } : reviews;
}

const addedDay = (t: PlanTask) => (t.task.added_at ? isoDay(new Date(t.task.added_at)) : null);
const isOver = (day: string | undefined, days: number, today: string) => day === undefined || day <= addDaysIso(today, -days);
export const isOld = (t: PlanTask, today: string) => addedDay(t) !== null && isOver(addedDay(t)!, OLD_DAYS, today);

/** On a list you told Talos to leave alone. */
export const isIgnored = (t: PlanTask, ignored: string[]) => ignored.includes(t.task.project_id ?? "") || ignored.includes(t.task.section_id ?? "");

/** You said it's fine the way it is. */
export const isFine = (t: PlanTask) => t.comments.some((c) => c.content === IGNORE_NOTE);

/** Labeled for one of your people, like "People - Ben". */
export const isForSomeone = (t: PlanTask) => (t.task.labels ?? []).some((l) => /^people\b/i.test(l.trim()));

/** Yours to decide about: not a subtask, a repeating task, a suggestion or your agents' work. */
export const isOwn = (t: PlanTask) => !t.task.parent_id && !t.suggested && !t.agent && !isRecurring(t);

/** You kept it lately, and no date of its own has passed since. */
export function isSettled(t: PlanTask, reviews: Reviews, today: string): boolean {
  const kept = reviews.reviewed[t.id];
  const passed = (day: string | null) => day !== null && day >= kept && day < today;
  return kept !== undefined && !isOver(kept, REST_DAYS, today) && !passed(t.day) && !passed(t.deadline);
}

/** Keep the clock on Someday tasks. The first time, a task has been there since it was added, as far as anyone knows. */
export function trackParked(reviews: Reviews, tasks: PlanTask[], today: string): Reviews {
  const before = reviews.parked;
  const parked = Object.fromEntries(tasks.filter((t) => isOwn(t) && isSomeday(t)).map((t) => [t.id, before ? (before[t.id] ?? today) : (addedDay(t) ?? today)]));
  const same = before && Object.keys(before).length === Object.keys(parked).length && Object.keys(parked).every((id) => id in before);
  return same ? reviews : { ...reviews, parked };
}

/** Filed over 30 days ago with nothing coming up, or in Someday for over 90. */
export function isLingering(t: PlanTask, inbox: string | undefined, reviews: Reviews, today: string): boolean {
  const ahead = (day: string | null) => day !== null && day >= today;
  if (!isOver(reviews.reviewed[t.id], REST_DAYS, today)) return false;
  if (isSomeday(t)) return isOver(reviews.parked?.[t.id] ?? today, REST_DAYS, today);
  return !isParked(t) && t.task.project_id !== inbox && isOld(t, today) && !ahead(t.day) && !ahead(t.deadline);
}

/** Days since a task was added. */
export const ageOf = (t: PlanTask, today: string) => Math.round((Date.parse(today) - Date.parse(addedDay(t) ?? today)) / 86_400_000);

const titles = (messy: Messy[]) => Object.fromEntries(messy.slice(0, BATCH).map((m) => [m.task.id, m.task.title]));

/** Add the next ones to this week's tasks. */
export const loadMore = (reviews: Reviews, pickable: Messy[]): Reviews =>
  reviews.batch ? { ...reviews, batch: { ...reviews.batch, picked: { ...reviews.batch.picked, ...titles(pickable) } } } : reviews;

type Progress = {
  monday: string;
  today: string;
  /** Everything that still needs tidying, and what can be picked from it. */
  messy: Messy[];
  pickable: Messy[];
  /** Pairs waiting to be merged or kept apart, and the ones you decided on this week, as `pairKey`s. */
  pairs: string[];
  settledPairs: string[];
};

/** Pick the week's first tasks once, and keep the score. */
export function trackBatch(reviews: Reviews, { monday, today, messy, pickable, pairs, settledPairs }: Progress): Reviews {
  const old = reviews.batch;
  const first = titles(pickable);
  const now: Batch =
    old?.monday === monday
      ? old
      : {
          monday,
          picked: first,
          goal: Object.keys(first).length,
          cleared: 0,
          count: messy.length + pairs.length,
          before: old?.count ?? null,
          streak: old && old.monday === addDaysIso(monday, -7) && old.goal > 0 && old.cleared >= old.goal ? old.streak + 1 : 0,
        };
  const ids = Object.keys(now.picked);
  // One you rewrote in Todoist has earned its rest.
  const rewritten = messy.filter((m) => m.kind === "old" && m.task.id in now.picked && m.task.title !== now.picked[m.task.id]).map((m) => m.task.id);
  const still = new Set([...messy.map((m) => m.task.id), ...pairs.flatMap((key) => key.split("|"))]);
  const merged = settledPairs.filter((key) => !key.split("|").some((id) => id in now.picked)).length;
  const count = messy.length + pairs.length;
  const cleared = merged + ids.filter((id) => !still.has(id) || rewritten.includes(id)).length;
  if (now === old && !rewritten.length && cleared === now.cleared && count === now.count) return reviews;
  const reviewed = { ...reviews.reviewed, ...Object.fromEntries(rewritten.map((id) => [id, today])) };
  return { ...reviews, reviewed, batch: { ...now, cleared, count } };
}
