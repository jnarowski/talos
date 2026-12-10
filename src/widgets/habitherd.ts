import { emit } from "@tauri-apps/api/event";
import { type LucideIcon, icons } from "lucide-react";
import { httpJson, httpText } from "../sdk/http";

const API = "https://app.habitherd.com/api";
const AUTH = { "x-api-key": "env:HABITHERD_API_KEY" };

/** Sent after any completion change, so widgets in every window (and the popover's) refetch. */
export const HABITS_CHANGED = "habitherd-changed";

export type Habit = {
  id: string;
  name: string;
  /** A Lucide icon name, e.g. "biceps-flexed". */
  icon: string | null;
  color: string | null;
  /** Consecutive successful weeks, not days. */
  currentStreak: number;
  trackingMode: "BOOLEAN" | "COUNT";
  dailyTarget: number | null;
  scheduleType: string;
  /** 0 = Sunday. */
  scheduleDays: number[];
  scheduleTimesPerWeek: number | null;
  /** Keyed by YYYY-MM-DD. A date is present only if it has a completion. */
  completionCounts: Record<string, number>;
  completionNotes: Record<string, string>;
};

export type View = "today" | "week" | "month";
export type Action = "toggle" | "increment" | "decrement" | "clear" | "update-note";

export const VIEWS: Record<View, string> = { today: "Today", week: "Week", month: "Month" };

/** HabitHerd's palette: Tailwind's 200, 300, 400, 600 and 800 shades, one per level. */
const COLORS: Record<string, string[]> = {
  red: ["#fecaca", "#fca5a5", "#f87171", "#dc2626", "#991b1b"],
  rose: ["#fecdd3", "#fda4af", "#fb7185", "#e11d48", "#9f1239"],
  pink: ["#fbcfe8", "#f9a8d4", "#f472b6", "#db2777", "#9d174d"],
  fuchsia: ["#f5d0fe", "#f0abfc", "#e879f9", "#c026d3", "#86198f"],
  purple: ["#e9d5ff", "#d8b4fe", "#c084fc", "#9333ea", "#6b21a8"],
  violet: ["#ddd6fe", "#c4b5fd", "#a78bfa", "#7c3aed", "#5b21b6"],
  indigo: ["#c7d2fe", "#a5b4fc", "#818cf8", "#4f46e5", "#3730a3"],
  blue: ["#bfdbfe", "#93c5fd", "#60a5fa", "#2563eb", "#1e40af"],
  sky: ["#bae6fd", "#7dd3fc", "#38bdf8", "#0284c7", "#075985"],
  cyan: ["#a5f3fc", "#67e8f9", "#22d3ee", "#0891b2", "#155e75"],
  teal: ["#99f6e4", "#5eead4", "#2dd4bf", "#0d9488", "#115e59"],
  emerald: ["#a7f3d0", "#6ee7b7", "#34d399", "#059669", "#065f46"],
  green: ["#bbf7d0", "#86efac", "#4ade80", "#16a34a", "#166534"],
  lime: ["#d9f99d", "#bef264", "#a3e635", "#65a30d", "#3f6212"],
  yellow: ["#fef08a", "#fde047", "#facc15", "#ca8a04", "#854d0e"],
  amber: ["#fde68a", "#fcd34d", "#fbbf24", "#d97706", "#92400e"],
  orange: ["#fed7aa", "#fdba74", "#fb923c", "#ea580c", "#9a3412"],
  slate: ["#e2e8f0", "#cbd5e1", "#94a3b8", "#475569", "#1e293b"],
};

/** The cell color for a level: lightest at 0, darkest at 4. */
export const habitColor = (color: string | null, level: number) => (color && COLORS[color]?.[level]) || "var(--primary)";

/** The Lucide icon for a habit, by the kebab-case name HabitHerd stores. */
export function habitIcon(name: string | null): LucideIcon {
  // Lucide renamed Home to House; `icons` only lists current names.
  const lucideName = name === "home" ? "house" : (name ?? "");
  const key = lucideName.split("-").map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join("");
  return icons[key as keyof typeof icons] ?? icons.Check;
}

export const LEVEL_NAMES = ["New", "Forming", "Routine", "Committed", "Identity"];

/** A local date as YYYY-MM-DD. toISOString would give the UTC day, which is tomorrow on US evenings. */
export function dayKey(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** The days a view covers. Weeks run Monday to Sunday, as in HabitHerd. */
export function viewDays(view: View, now: Date): Date[] {
  const [y, m, d] = [now.getFullYear(), now.getMonth(), now.getDate()];
  if (view === "today") return [new Date(y, m, d)];
  if (view === "week") {
    const monday = d - ((now.getDay() + 6) % 7);
    return Array.from({ length: 7 }, (_, i) => new Date(y, m, monday + i));
  }
  return Array.from({ length: new Date(y, m + 1, 0).getDate() }, (_, i) => new Date(y, m, i + 1));
}

/** Mirrors HabitHerd's isHabitDueToday: "X per week" habits are always due. */
export function isDue(habit: Habit, day: Date): boolean {
  if (habit.scheduleType === "WEEKDAYS") return day.getDay() >= 1 && day.getDay() <= 5;
  if (habit.scheduleType === "SPECIFIC_DAYS") return habit.scheduleDays.includes(day.getDay());
  return true;
}

/** Mirrors HabitHerd's createRuleForHabit. */
export function weeklyGoal(habit: Habit): number {
  if (habit.scheduleType === "WEEKDAYS") return 5;
  if (habit.scheduleType === "SPECIFIC_DAYS") return habit.scheduleDays.length || 1;
  if (habit.scheduleType === "X_PER_WEEK") return habit.scheduleTimesPerWeek ?? 1;
  return 7;
}

export const countOn = (habit: Habit, date: string) => habit.completionCounts[date] ?? 0;

/** Whether the day's target is reached. */
export const isDone = (habit: Habit, date: string) => countOn(habit, date) >= (habit.trackingMode === "COUNT" ? (habit.dailyTarget ?? 1) : 1);

/** Days with any completion. HabitHerd's weekly goal counts these, even below a daily target. */
export const completedDays = (habit: Habit, days: Date[]) => days.filter((d) => countOn(habit, dayKey(d)) > 0).length;

const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const monday = (d: Date) => addDays(d, -((d.getDay() + 6) % 7));

/** The key of a day's week in `weekLevels`. */
export const weekOf = (d: Date) => dayKey(monday(d));

/**
 * Each week's level (0-4), mirroring HabitHerd's computeLevels: starting at 0 twenty weeks before
 * `days`, a met goal adds a level and a miss drops one. The current week can only add.
 */
export function weekLevels(habit: Habit, days: Date[], now: Date): Map<string, number> {
  const levels = new Map<string, number>();
  const last = monday(days[days.length - 1]);
  let level = 0;
  for (let start = addDays(monday(days[0]), -140); start <= last; start = addDays(start, 7)) {
    const week = Array.from({ length: 7 }, (_, i) => addDays(start, i));
    const current = start <= now && now < addDays(start, 7);
    if (completedDays(habit, week) >= weeklyGoal(habit)) level = Math.min(level + 1, 4);
    else if (!current) level = Math.max(level - 1, 0);
    levels.set(dayKey(start), level);
  }
  return levels;
}

/** The change the server will make, so the widget can show it before the response. */
export function applyAction(habit: Habit, date: string, action: Action, note?: string): Habit {
  const count = countOn(habit, date);
  const withCount = (n: number): Habit => {
    const { [date]: _count, ...counts } = habit.completionCounts;
    if (n > 0) return { ...habit, completionCounts: { ...counts, [date]: n } };
    const { [date]: _note, ...notes } = habit.completionNotes;
    return { ...habit, completionCounts: counts, completionNotes: notes };
  };
  switch (action) {
    case "toggle":
      return withCount(count > 0 ? 0 : 1);
    case "increment":
      return withCount(count + 1);
    case "decrement":
      return withCount(Math.max(0, count - 1));
    case "clear":
      return withCount(0);
    case "update-note": {
      const { [date]: _note, ...notes } = habit.completionNotes;
      const text = note?.trim();
      return { ...habit, completionNotes: text ? { ...notes, [date]: text } : notes };
    }
  }
}

export async function fetchHabits(from: string, to: string): Promise<Habit[]> {
  // No proxy cache: after a completion, the next refresh must not return the stale grid.
  const res = await httpJson<{ data: Habit[] }>(`${API}/habits/grid?from=${from}&to=${to}`, { headers: AUTH, cacheSec: 0 });
  return res.data;
}

/**
 * Record a finished focus session. HabitHerd creates sessions as active, and completing one is what
 * fires its automations. A session that can't be completed is removed so it isn't left active.
 */
export async function logFocusSession(durationMs: number): Promise<void> {
  const headers = { ...AUTH, "Content-Type": "application/json" };
  const { data } = await httpJson<{ data: { id: string } }>(`${API}/focus`, { method: "POST", headers, body: JSON.stringify({ durationMs }) });
  const url = `${API}/focus/${encodeURIComponent(data.id)}`;
  try {
    await httpText(url, { method: "PATCH", headers, body: JSON.stringify({ status: "COMPLETED" }) });
  } catch (e) {
    await httpText(url, { method: "DELETE", headers: AUTH }).catch((err) => console.error("focus session cleanup failed", err));
    throw e;
  }
  await emit(HABITS_CHANGED);
}

/** Complete the habits for `date`. Yes/no habits already done stay done; toggling would undo them. */
export async function completeHabits(ids: string[], date: string): Promise<void> {
  if (!ids.length) return;
  const habits = (await fetchHabits(date, date)).filter((h) => ids.includes(h.id));
  for (const h of habits) {
    if (h.trackingMode === "COUNT") await sendAction(h.id, date, "increment");
    else if (countOn(h, date) === 0) await sendAction(h.id, date, "toggle");
  }
}

export async function sendAction(habitId: string, date: string, action: Action, note?: string): Promise<void> {
  await httpText(`${API}/habits/${encodeURIComponent(habitId)}/completions`, {
    method: "POST",
    headers: { ...AUTH, "Content-Type": "application/json" },
    body: JSON.stringify({ date, action, note }),
  });
  await emit(HABITS_CHANGED);
}

/** A herd member and their habits; HabitHerd leaves out teammates' private habits. */
export type Teammate = { userId: string; name: string; image: string | null; habits: Habit[] };

export type Herd = { value: string; label: string };

/** `herds` are all the user's herds and `herd` the one shown, unless they chose only their own habits. */
export type Grid = { mine: Habit[]; teammates: Teammate[]; herds: Herd[]; herd: string | null };

/** `herd` value for "only my habits". */
export const NO_HERD = "none";

/** The herds the key's user is in, newest first, for the settings form. */
export async function fetchHerds(): Promise<Herd[]> {
  const { data } = await httpJson<{ data: { id: string; name: string }[] }>(`${API}/herds`, { headers: AUTH });
  return data.map((h) => ({ value: h.id, label: h.name }));
}

/** My habits, plus each teammate's in the chosen herd: the newest one if none is chosen or it's gone, as HabitHerd does. */
export async function fetchGrid(from: string, to: string, herd: string | undefined): Promise<Grid> {
  if (herd === NO_HERD) return { mine: await fetchHabits(from, to), teammates: [], herds: [], herd: null };
  const herds = await fetchHerds();
  const herdId = herds.find((h) => h.value === herd)?.value ?? herds[0]?.value;
  if (!herdId) return { mine: await fetchHabits(from, to), teammates: [], herds, herd: null };
  type Member = Teammate & { isCurrentUser: boolean };
  const url = `${API}/habits/grid?from=${from}&to=${to}&herdId=${encodeURIComponent(herdId)}`;
  const { data } = await httpJson<{ data: { members: Member[] } }>(url, { headers: AUTH, cacheSec: 0 });
  const me = data.members.find((m) => m.isCurrentUser);
  const teammates = data.members.filter((m) => !m.isCurrentUser).map(({ isCurrentUser: _, ...m }) => m);
  return { mine: me?.habits ?? [], teammates, herds, herd: herdId };
}
