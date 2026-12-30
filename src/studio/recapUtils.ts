import { OUTCOME_LABELS, PROPOSAL, hasLabel } from "../widgets/agentLabels";
import type { Task } from "../widgets/todoist";
import type { WeekCoachWeek, WeekData, WeekEffortAction, WeekGoalEffort, WeekPersonalNoteItem, WeekProtectedWeek } from "../widgets/week";

const DAY_MS = 24 * 60 * 60 * 1000;

function parseIsoUtcMs(isoDate: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

export function addDaysIso(isoDate: string, deltaDays: number): string {
  const ms = parseIsoUtcMs(isoDate);
  if (ms === null) return isoDate;
  return new Date(ms + deltaDays * DAY_MS).toISOString().slice(0, 10);
}

const WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
export const inWords = (n: number) => WORDS[n] ?? String(n);
const capital = (s: string) => s[0].toUpperCase() + s.slice(1);

// --- The quarter ---

/** The Monday of an ISO week: "2026-W41" -> "2026-10-05". */
export function mondayOfWeek(week: string): string {
  const [year, n] = week.split("-W").map(Number);
  // January 4 is always in week 1.
  const jan4 = new Date(Date.UTC(year, 0, 4));
  return addDaysIso(`${year}-01-04`, (n - 1) * 7 - ((jan4.getUTCDay() + 6) % 7));
}

/** The month a week's Friday falls in: "Oct". */
export const monthOf = (monday: string) => new Date(`${addDaysIso(monday, 4)}T12:00`).toLocaleDateString("en-US", { month: "short" });

export const dayOf = (iso: string) => new Date(`${iso}T12:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });

/** The Mondays of the quarter `monday` is in. A week belongs to the quarter its Friday is in. */
export function quarterWeeks(monday: string): string[] {
  const quarterOf = (m: string) => {
    const [year, month] = addDaysIso(m, 4).split("-").map(Number);
    return year * 4 + Math.floor((month - 1) / 3);
  };
  const quarter = quarterOf(monday);
  let first = monday;
  while (quarterOf(addDaysIso(first, -7)) === quarter) first = addDaysIso(first, -7);
  const weeks: string[] = [];
  for (let w = first; quarterOf(w) === quarter; w = addDaysIso(w, 7)) weeks.push(w);
  return weeks;
}

export type GoalRow = {
  id: string;
  title: string;
  /** Things done per week of the quarter. Null for the weeks still to come. */
  counts: (number | null)[];
  actions: WeekEffortAction[];
  /** What this week did for it, or how long nothing has. */
  line: string;
  state: "moved" | "quiet" | "paused";
  /** What earlier weeks did for it, newest first. */
  earlier: { week: string; summary: string }[];
};

function goalRow(goal: WeekGoalEffort, week: WeekData, weeks: string[]): GoalRow {
  const { start } = week.period;
  const byWeek = new Map(goal.weeks.map((w) => [w.week, w]));
  const counts = weeks.map((w) => (w > start ? null : (byWeek.get(w)?.total ?? 0)));
  const now = byWeek.get(start);
  const actions = now?.actions ?? [];
  const earlier = goal.weeks
    .flatMap((w) => (w.week < start && w.summary?.trim() ? [{ week: w.week, summary: w.summary.trim() }] : []))
    .sort((a, b) => b.week.localeCompare(a.week));
  const row = { id: goal.id, title: goal.title, counts, actions, earlier };
  const total = now?.total ?? 0;
  if (total) {
    const moved = week.recap?.moved.find((m) => m.goalId === goal.id);
    const more = total - 1;
    const first = actions[0] && `${actions[0].title}${more ? `, and ${more} more` : ""}`;
    return { ...row, line: now?.summary?.trim() || moved?.detail || moved?.title || first || `${total} done`, state: "moved" };
  }
  if (goal.health === "paused") return { ...row, line: "Paused", state: "paused" };
  const past = counts.filter((c) => c !== null);
  const quiet = [...past, 0].reverse().findIndex((c) => c > 0) - 1;
  const line = quiet < 0 ? "Nothing yet this quarter" : quiet === 1 ? "Nothing this week" : `Nothing for ${inWords(quiet)} weeks`;
  return { ...row, line, state: "quiet" };
}

export const goalRows = (week: WeekData, weeks: string[]) => (week.goals ?? week.effortByWeek ?? []).map((g) => goalRow(g, week, weeks));

export function goalsHeadline(rows: GoalRow[]): string {
  const active = rows.filter((r) => r.state !== "paused");
  const moved = active.filter((r) => r.state === "moved").length;
  if (!active.length) return "Your goals are paused";
  if (!moved) return "Your goals had a quiet week";
  if (active.length === 1) return "Your goal moved";
  if (moved === active.length) return moved === 2 ? "Both of your goals moved" : `All ${inWords(moved)} of your goals moved`;
  return `${capital(inWords(moved))} of your ${inWords(active.length)} goals moved`;
}

/** Todoist content as plain text: links become their label, bold loses its asterisks. */
export const plainTitle = (content: string): string =>
  content
    .replace(/\[([^\]]*)\]\((?:\\.|[^()\\]|\([^()]*\))*\)/g, "$1")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .trim() || content;

/** Closed without being work you did: suggestions you approved or dismissed, your agents' own tasks, and delegated items. One that still says `Suggested` (without `Delegated`) you'd already done. */
const NOT_DONE_LABELS = [OUTCOME_LABELS.approved, OUTCOME_LABELS.dismissed, PROPOSAL, "Delegated"];

/** Completed tasks that aren't already listed under a goal. */
export function doneOutsideGoals(completed: Task[], rows: GoalRow[]): Task[] {
  const listed = rows.flatMap((r) => r.actions);
  const ids = new Set(listed.flatMap((a) => /[?&]id=([^&]+)/.exec(a.url ?? "")?.[1] ?? []));
  const titles = new Set(listed.map((a) => a.title.trim().toLowerCase()));
  return completed.filter(
    (t) => !ids.has(t.id) && !titles.has(t.content.trim().toLowerCase()) && !/^\*\s/.test(t.content) && !NOT_DONE_LABELS.some((l) => hasLabel(t, l)),
  );
}

// --- Journal ---

export const journalNotes = (week: WeekData): string[] =>
  [...(week.personal?.shifts ?? []), ...(week.personal?.themeMoments ?? [])]
    .map((n: WeekPersonalNoteItem) => (typeof n === "string" ? n : n.text).trim())
    .filter(Boolean);

export const protectedMinutes = (w: WeekProtectedWeek) => w.morning + w.evening + w.sunday;

/** 45 -> "45 min", 120 -> "2 h", 585 -> "9 h 45 min". */
export function formatMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

// --- Coaches ---

const COMPARE_WEEKS = 4;
const MIN_CHANCES = 25;
const CLEAR_CHANGE = 0.25;

export type MeasureStats = {
  weeks: number;
  rate: number;
  /** The rate over the weeks before those, or null when there aren't enough. */
  before: number | null;
  /** Null when either side has too few chances to compare. */
  change: "up" | "down" | "none" | null;
};

/**
 * One measure over its last four scored weeks against the four before. Single weeks are mostly
 * chance, so a change needs 25 chances on both sides and a 25 point gap.
 */
export function measureStats(history: WeekCoachWeek[], label: string): MeasureStats | null {
  const scored = history.flatMap((h) => h.measures.filter((m) => m.label === label && m.chances > 0));
  if (scored.length === 0) return null;
  const add = (weeks: typeof scored) => ({
    hits: weeks.reduce((sum, m) => sum + m.hits, 0),
    chances: weeks.reduce((sum, m) => sum + m.chances, 0),
  });
  const recentWeeks = scored.slice(-COMPARE_WEEKS);
  const recent = add(recentWeeks);
  const rate = recent.hits / recent.chances;
  if (scored.length < COMPARE_WEEKS * 2) return { weeks: recentWeeks.length, rate, before: null, change: null };
  const earlier = add(scored.slice(-COMPARE_WEEKS * 2, -COMPARE_WEEKS));
  const before = earlier.hits / earlier.chances;
  const enough = recent.chances >= MIN_CHANCES && earlier.chances >= MIN_CHANCES;
  const gap = rate - before;
  const change = !enough ? null : gap >= CLEAR_CHANGE ? "up" : gap <= -CLEAR_CHANGE ? "down" : "none";
  return { weeks: recentWeeks.length, rate, before, change };
}

export const formatPercent = (rate: number): string => `${Math.round(rate * 100)}%`;
