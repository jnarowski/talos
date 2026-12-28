import { addDaysIso } from "./recapUtils";
import { type PlanData, type PlanDraft, type PlanTask, inWeek, isParked, isRecurring, isSomeday } from "./weekPlan";
import { isoDay } from "../widgets/todoist";

/** What Tidy up remembers from week to week: what you've been through, and which tasks are this week's to decide. */

/** A filed task this old should have earned its place. */
const OLD_DAYS = 30;
/** How long a decision to keep a task holds, and how long one waits in Someday before you're asked about it. */
export const REST_DAYS = 90;
/** The most to decide in a week, and how much of it the backlog may fill, so what Claude flags still fits. */
const WEEK_CAP = 15;
const BACKLOG_CAP = 10;
const SOMEDAY_CAP = 5;
const P1_CAP = 3;

/** This week's tasks, by id. Fixed once picked, so finishing one doesn't bring in another. */
export type WeekPicks = { monday: string; decide: string[]; someday: string[]; p1: string[] };

export type Reviews = {
  /** Task id to the day you last decided to keep it. */
  reviewed: Record<string, string>;
  /** Task id to the day it was first seen in Someday. Null until the first look. */
  parked: Record<string, string> | null;
  /** Projects and sections that aren't task lists, like wishes. */
  ignored: string[];
  /** Pairs you said aren't the same task, as `pairKey`s. */
  apart: string[];
  week: WeekPicks | null;
};

const STORE = "talos-tidy-reviews";
const none: Reviews = { reviewed: {}, parked: null, ignored: [], apart: [], week: null };

export function readReviews(): Reviews {
  try {
    return { ...none, ...(JSON.parse(localStorage.getItem(STORE) ?? "null") as Partial<Reviews> | null) };
  } catch {
    return none;
  }
}

export function writeReviews(reviews: Reviews) {
  try {
    localStorage.setItem(STORE, JSON.stringify(reviews));
  } catch (e) {
    console.error("saving tidy up reviews:", e);
  }
}

const addedDay = (t: PlanTask) => (t.task?.added_at ? isoDay(new Date(t.task.added_at)) : null);
const isOver = (day: string | undefined, days: number, today: string) => day === undefined || day <= addDaysIso(today, -days);

/** On a list you told Tidy up to leave alone. */
export const isIgnored = (t: PlanTask, ignored: string[]) => ignored.includes(t.projectId ?? "") || ignored.includes(t.task?.section_id ?? "");

/** Labeled for one of your people, like "People - Ben". */
export const isForSomeone = (t: PlanTask) => (t.task?.labels ?? []).some((l) => /^people\b/i.test(l.trim()));

/** Yours to decide about: not a subtask, a repeating task, a suggestion or your agents' work. */
const isOwn = (t: PlanTask) => t.task !== null && !t.task.parent_id && !t.suggested && !t.agent && !isRecurring(t);

/** You kept it lately, and no date of its own has passed since. */
export function isSettled(t: PlanTask, reviews: Reviews, today: string): boolean {
  const kept = reviews.reviewed[t.id];
  return kept !== undefined && !isOver(kept, REST_DAYS, today) && !(t.dueDay && t.dueDay >= kept) && !(t.deadline && t.deadline >= kept);
}

/** Filed a while ago with nothing coming up, and not looked at since. The longest unseen first. */
export function backlog(tasks: PlanTask[], data: PlanData, reviews: Reviews, today: string): PlanTask[] {
  const inbox = data.projects.find((p) => p.inbox_project)?.id;
  const seen = (t: PlanTask) => reviews.reviewed[t.id] ?? addedDay(t)!;
  return tasks
    .filter((t) => {
      const added = addedDay(t);
      if (!isOwn(t) || !added || !isOver(added, OLD_DAYS, today) || t.projectId === inbox || isParked(t) || isIgnored(t, reviews.ignored)) return false;
      if ((t.place.day && t.place.day >= today) || (t.deadline && t.deadline >= today)) return false;
      return isOver(reviews.reviewed[t.id], REST_DAYS, today);
    })
    .sort((a, b) => seen(a).localeCompare(seen(b)));
}

/** In Someday long enough to ask whether you still want it. Keeping it starts the wait over. */
export function longParked(tasks: PlanTask[], reviews: Reviews, today: string): PlanTask[] {
  const since = (t: PlanTask) => [reviews.parked?.[t.id] ?? today, reviews.reviewed[t.id] ?? ""].sort()[1];
  return tasks
    .filter((t) => isOwn(t) && isSomeday(t) && !isIgnored(t, reviews.ignored) && isOver(since(t), REST_DAYS, today))
    .sort((a, b) => since(a).localeCompare(since(b)));
}

/** P1 tasks nothing is planned for, the ones for a goal first. */
export const unplannedP1 = (tasks: PlanTask[], reviews: Reviews, today: string): PlanTask[] =>
  tasks
    .filter((t) => isOwn(t) && t.task!.priority === 4 && !t.deadline && !(t.place.day && t.place.day >= today) && !isParked(t) && !isForSomeone(t) && !isIgnored(t, reviews.ignored))
    .sort((a, b) => Number(!a.goalId) - Number(!b.goalId) || (a.dueDay ?? "9999").localeCompare(b.dueDay ?? "9999"));

/** Keep the clock on Someday tasks. The first time, a task has been there since it was added, as far as anyone knows. */
export function trackParked(reviews: Reviews, tasks: PlanTask[], today: string): Reviews {
  const before = reviews.parked;
  const parked = Object.fromEntries(tasks.filter((t) => isOwn(t) && isSomeday(t)).map((t) => [t.id, before ? (before[t.id] ?? today) : (addedDay(t) ?? today)]));
  const same = before && Object.keys(before).length === Object.keys(parked).length && Object.keys(parked).every((id) => id in before);
  return same ? reviews : { ...reviews, parked };
}

/** Remember what was kept, and forget what was taken back. */
export function markReviewed(reviews: Reviews, kept: string[], undone: string[], today: string): Reviews {
  // A kept task stays on this week's list, so the day it was decided doesn't move along.
  const add = kept.filter((id) => isOver(reviews.reviewed[id], 7, today));
  const remove = undone.filter((id) => id in reviews.reviewed);
  if (!add.length && !remove.length) return reviews;
  const reviewed = { ...reviews.reviewed, ...Object.fromEntries(add.map((id) => [id, today])) };
  for (const id of remove) delete reviewed[id];
  return { ...reviews, reviewed };
}

type Found = { urgent: PlanTask[]; backlog: PlanTask[]; someday: PlanTask[]; p1: PlanTask[] };

/** Fill this week's lists up to their limits, keeping what's already on them. */
export function pickWeek(reviews: Reviews, monday: string, found: Found): Reviews {
  const now = reviews.week?.monday === monday ? reviews.week : { monday, decide: [], someday: [], p1: [] };
  const fill = (ids: string[], from: PlanTask[], cap: number) => [...ids, ...from.map((t) => t.id).filter((id) => !ids.includes(id)).slice(0, Math.max(0, cap - ids.length))];
  const week = {
    monday,
    decide: fill(fill(now.decide, found.urgent, WEEK_CAP), found.backlog, BACKLOG_CAP),
    someday: fill(now.someday, found.someday, SOMEDAY_CAP),
    p1: fill(now.p1, found.p1, P1_CAP),
  };
  const same = reviews.week?.monday === monday && (["decide", "someday", "p1"] as const).every((k) => week[k].length === now[k].length);
  return same ? reviews : { ...reviews, week };
}

/** "15 decided: 8 to Someday, 3 this week, 4 kept", or null while there's something left. */
export function weekSummary(week: WeekPicks | null, tasks: PlanTask[], draft: PlanDraft, today: string): string | null {
  if (!week?.decide.length) return null;
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const ends = { "to Someday": 0, "this week": 0, kept: 0, "done or removed": 0 };
  for (const id of week.decide) {
    const t = byId.get(id);
    if (!t) ends["done or removed"]++;
    else if (isSomeday(t)) ends["to Someday"]++;
    else if (inWeek(t.place.day, week.monday)) ends["this week"]++;
    else if (id in draft.tidied || isParked(t) || (t.place.day && t.place.day >= today)) ends.kept++;
    else return null;
  }
  const parts = Object.entries(ends).filter(([, n]) => n > 0).map(([name, n]) => `${n} ${name}`);
  return `${week.decide.length} decided: ${parts.join(", ")}`;
}
