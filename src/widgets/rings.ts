import { httpJson } from "../sdk/http";
import { dayKey } from "./habitherd";

const API = "https://app.habitherd.com/api";
const AUTH = { "x-api-key": "env:HABITHERD_API_KEY" };

/** One day of HabitHerd's Apple Health summary, the fields the rings use. */
export type ActivityDay = { date: string; activeCalories: number; exerciseMinutes: number; steps: number };

export type Ring = "move" | "exercise" | "steps";
export type Goals = Record<Ring, number>;
export type View = "day" | "week" | "month";

export const VIEWS: Record<View, string> = { day: "Day", week: "Week", month: "Month" };
export const RINGS: Ring[] = ["move", "exercise", "steps"];

/** HabitHerd's own ring goals, used until the widget's settings change them. */
export const DEFAULT_GOALS: Goals = { move: 500, exercise: 30, steps: 10000 };

export const RING_META: Record<Ring, { label: string; unit: string; color: string }> = {
  move: { label: "Move", unit: "kcal", color: "#fa114f" },
  exercise: { label: "Exercise", unit: "min", color: "#a6ff00" },
  steps: { label: "Steps", unit: "steps", color: "#00d8ff" },
};

/** How far back to fetch: enough for a month view and a streak of up to this many days. */
export const HISTORY_DAYS = 60;

const value = (day: ActivityDay, ring: Ring) =>
  ring === "move" ? day.activeCalories : ring === "exercise" ? day.exerciseMinutes : day.steps;

/** Fraction of the goal reached; over 1 when beaten. */
export const progress = (day: ActivityDay | undefined, ring: Ring, goals: Goals) =>
  day && goals[ring] > 0 ? value(day, ring) / goals[ring] : 0;

export const ringValue = (day: ActivityDay | undefined, ring: Ring) => (day ? value(day, ring) : 0);

/** The ring that decides whether a day is closed, until the widget's settings pick another. The others are shown but don't count. */
export const DEFAULT_KEY_RING: Ring = "steps";

export const isClosed = (day: ActivityDay | undefined, goals: Goals, key: Ring) => progress(day, key, goals) >= 1;

export type DayStatus = "closed" | "missed" | "pending" | "future";

/** Whether a day closed its key ring. Today stays pending until it does. */
export function dayStatus(date: string, today: string, day: ActivityDay | undefined, goals: Goals, key: Ring): DayStatus {
  if (date > today) return "future";
  if (isClosed(day, goals, key)) return "closed";
  return date === today ? "pending" : "missed";
}

const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

/**
 * Days in a row with the key ring closed, ending today. Today still counts as in progress, so an
 * open today doesn't break a streak that ran through yesterday.
 */
export function streak(byDate: Map<string, ActivityDay>, goals: Goals, key: Ring, now: Date): number {
  let d = isClosed(byDate.get(dayKey(now)), goals, key) ? now : addDays(now, -1);
  let n = 0;
  while (isClosed(byDate.get(dayKey(d)), goals, key)) {
    n++;
    d = addDays(d, -1);
  }
  return n;
}

/** The days a view shows. Weeks run Monday to Sunday; a month is padded to whole weeks. */
export function viewDays(view: View, now: Date): Date[] {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (view === "day") return [today];
  const monday = (d: Date) => addDays(d, -((d.getDay() + 6) % 7));
  if (view === "week") return Array.from({ length: 7 }, (_, i) => addDays(monday(today), i));
  const first = new Date(now.getFullYear(), now.getMonth(), 1);
  const last = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  const start = monday(first);
  const weeks = Math.ceil(((last.getTime() - start.getTime()) / 864e5 + 1) / 7);
  return Array.from({ length: weeks * 7 }, (_, i) => addDays(start, i));
}

/** The first day of the recent history every view and the streak read from. */
export const historyStart = (now: Date) => addDays(now, -(HISTORY_DAYS - 1));

/** The date a view shows `offset` days, weeks or months from now (a month's first day). */
export function shiftAnchor(view: View, now: Date, offset: number): Date {
  if (view === "month") return new Date(now.getFullYear(), now.getMonth() + offset, 1);
  return addDays(now, offset * (view === "week" ? 7 : 1));
}

export async function fetchActivity(from: Date, to: Date): Promise<ActivityDay[]> {
  const res = await httpJson<{ data: ActivityDay[] }>(`${API}/health/monthly?from=${dayKey(from)}&to=${dayKey(to)}`, { headers: AUTH });
  return res.data.map(({ date, activeCalories, exerciseMinutes, steps }) => ({ date, activeCalories, exerciseMinutes, steps }));
}
