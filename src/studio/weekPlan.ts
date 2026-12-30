import { PROPOSAL, SUGGESTED, hasLabel, sameLabel } from "../widgets/agentLabels";
import type { CalEvent } from "../widgets/calendar";
import { type Task, type TodoistComment, type TodoistProject, type TodoistSection, isoDay } from "../widgets/todoist";
import type { WorkHours } from "../widgets/week";
import { addDaysIso } from "./recapUtils";

/**
 * What the Plan screen knows about your week. Todoist holds the plan: a task due in a week is planned for
 * that week, and its duration is the estimate. A deadline is when it has to be done, and plans nothing.
 */

/** What a task takes up in a day until it has an estimate. */
export const DEFAULT_MINUTES = 30;
/** Shorter gaps between meetings don't count as open time. */
const MIN_GAP = 15;

/** `success` is what done looks like, from the quarter's plan. */
export type Goal = { id: string; title: string; success?: string[] };

/** Everything the screen reads. */
export type PlanData = {
  tasks: Task[];
  projects: TodoistProject[];
  sections: TodoistSection[];
  /** By task id, oldest first. */
  comments: Record<string, TodoistComment[]>;
  events: CalEvent[];
  goals: Goal[];
};

export type PlanContext = { data: PlanData; hours: Required<WorkHours>; now: Date };

/** A Todoist task with everything the screen shows about it. */
export type PlanTask = {
  id: string;
  title: string;
  task: Task;
  project: string | null;
  section: string | null;
  /** The task it's a subtask of. */
  parent: string | null;
  goalId: string | null;
  /** The day it's due, and at what minute when it has a time. */
  day: string | null;
  start: number | null;
  deadline: string | null;
  minutes: number | null;
  comments: TodoistComment[];
  suggested: boolean;
  /** Work for your agents, on the Agent board. */
  agent: boolean;
};

/** Todoist content as plain text: links become their label, bold loses its asterisks. */
export const plainTitle = (content: string): string =>
  content
    .replace(/\[([^\]]*)\]\((?:\\.|[^()\\]|\([^()]*\))*\)/g, "$1")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .trim() || content;

const PARKED = /^(?:(?:maybe )?someday|not doing|later|waiting|delegated)\b/i;
const SOMEDAY = /^(?:maybe )?someday\b/i;
const placeNames = (t: PlanTask) => [...(t.task.labels ?? []), t.section, t.project].map((name) => name?.trim() ?? "");

/** Put aside in Todoist, so left alone unless it has a deadline. */
export const isParked = (t: PlanTask) => !t.deadline && placeNames(t).some((name) => PARKED.test(name));
/** Parked for no particular time, unlike what's waiting or delegated. */
export const isSomeday = (t: PlanTask) => isParked(t) && placeNames(t).some((name) => SOMEDAY.test(name));
export const isSomedayLabel = (label: string) => SOMEDAY.test(label.trim());
export const isRecurring = (t: PlanTask) => t.task.due?.is_recurring === true;

/** Labels the screen shows another way, or that agents use. */
const isHiddenLabel = (l: string) => sameLabel(l, SUGGESTED) || sameLabel(l, PROPOSAL) || l.startsWith("goal:");
export const shownLabels = (t: Task) => (t.labels ?? []).filter((l) => !isHiddenLabel(l));

export const sameName = (a: string | null | undefined, b: string) => a?.trim().toLowerCase() === b.trim().toLowerCase();

export const inboxId = (data: PlanData) => data.projects.find((p) => p.inbox_project)?.id;

/** The goal a task belongs to in Todoist: by label, by Quarterly Focus section, or by project. */
function goalOf(t: Task, section: string | null, project: string | null, goals: Goal[]): string | null {
  const goal =
    goals.find((g) => t.labels?.includes(`goal:${g.id}`) || t.labels?.includes(g.id)) ??
    goals.find((g) => sameName(section, g.title)) ??
    goals.find((g) => sameName(project, g.title));
  return goal?.id ?? null;
}

/** Quarterly goals: the sections of the Quarterly Focus project, or the week file's when there are none. */
export function planGoals(projects: TodoistProject[], sections: TodoistSection[], known: Goal[]): Goal[] {
  const focus = projects.find((p) => sameName(p.name, "Quarterly Focus"));
  const goals = sections
    .filter((s) => s.project_id === focus?.id && !PARKED.test(s.name.trim()))
    .map((s) => ({
      id: known.find((g) => sameName(g.title, s.name))?.id ?? s.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
      title: s.name.trim(),
    }));
  return goals.length ? goals : known.map(({ id, title }) => ({ id, title }));
}

/** When a task is due: its day, and the minute when it has a time. */
export function dueAt(t: Task): { day: string | null; start: number | null } {
  if (!t.due) return { day: null, start: null };
  if (t.due.date.length <= 10) return { day: t.due.date, start: null };
  const at = new Date(t.due.date);
  return { day: isoDay(at), start: at.getHours() * 60 + at.getMinutes() };
}

/** Every task that can be on the screen. */
export function planTasks(data: PlanData): PlanTask[] {
  const projects = new Map(data.projects.map((p) => [p.id, p.name]));
  const sections = new Map(data.sections.map((s) => [s.id, s.name]));
  const titles = new Map(data.tasks.map((t) => [t.id, plainTitle(t.content)]));
  return data.tasks.flatMap((task) => {
    // "* text" is a note in Todoist, not a task you can finish.
    if (/^\*\s/.test(task.content)) return [];
    const project = (task.project_id && projects.get(task.project_id)) || null;
    const section = (task.section_id && sections.get(task.section_id)) || null;
    const board = sameName(project, "Agent");
    // On the Agent board, only Review holds suggestions for you. The rest are your agents' ideas for their own work.
    const suggested = hasLabel(task, SUGGESTED) && (!board || !section || sameName(section, "Review"));
    const agent = board && !suggested;
    // An agent's proposal waits on the agent board, wherever it's filed.
    if (!agent && hasLabel(task, PROPOSAL)) return [];
    return [{
      id: task.id,
      title: plainTitle(task.content),
      task,
      project,
      section,
      parent: (task.parent_id && titles.get(task.parent_id)) || null,
      goalId: goalOf(task, section, project, data.goals),
      ...dueAt(task),
      deadline: task.deadline?.date.slice(0, 10) ?? null,
      minutes: task.duration?.unit === "minute" ? task.duration.amount : null,
      comments: data.comments[task.id] ?? [],
      suggested,
      agent,
    }];
  });
}

/** Everything Todoist deletes along with a task. */
export function subtasksOf(data: PlanData, id: string): number {
  return data.tasks.filter((t) => t.parent_id === id).reduce((sum, t) => sum + 1 + subtasksOf(data, t.id), 0);
}

// --- Weeks ---

const weekdayOf = (iso: string) => new Date(`${iso}T12:00`).getDay();
export const isWeekend = (iso: string) => [0, 6].includes(weekdayOf(iso));

/** The week to plan: this one until Thursday, and the next one from Friday on. */
export function weekToPlan(todayIso: string): string {
  const day = weekdayOf(todayIso);
  const monday = addDaysIso(todayIso, -((day + 6) % 7));
  return day === 5 || isWeekend(todayIso) ? addDaysIso(monday, 7) : monday;
}

/** Monday to Friday, plus any weekend day that's in your work week or already has something planned. */
export function weekDays(monday: string, includeWeekend: boolean, tasks: PlanTask[]): string[] {
  const days = Array.from({ length: 7 }, (_, i) => addDaysIso(monday, i));
  return days.filter((d, i) => i < 5 || includeWeekend || tasks.some((t) => t.day === d));
}

export const inWeek = (day: string | null, monday: string) => day !== null && day >= monday && day < addDaysIso(monday, 7);

// --- One day ---

const CLOSED = /\bclosed\b|^(?:(?:company|public|bank|federal) )?holiday$|^(?:pto|ooo|out of office|vacation|day off|time off)\b/i;

type Span = { start: number; end: number };
type OpenDay = {
  closed: boolean;
  meetings: (Span & { title: string; optional: boolean })[];
  /** Open time around the meetings, within work hours. None on a closed or past day. */
  gaps: Span[];
  openMinutes: number;
};

/** A day's meetings, and the open time they leave. */
export function openDay(day: string, events: CalEvent[], hours: Required<WorkHours>, now: Date): OpenDay {
  const dayStart = new Date(`${day}T00:00`).getTime();
  const dayEnd = new Date(`${addDaysIso(day, 1)}T00:00`).getTime();
  const minuteOf = (ms: number) => Math.round((ms - dayStart) / 60_000);
  const today = events.filter((e) => !e.declined && e.start < dayEnd && (e.end > dayStart || e.start >= dayStart));
  const closed = today.some((e) => e.allDay && CLOSED.test(e.title.trim()));
  const seen = new Set<string>();
  const meetings = today
    // Todoist's own calendar sync mirrors timed tasks, which are already here as tasks.
    .filter((e) => !e.allDay && e.calendar.trim().toLowerCase() !== "todoist")
    // The same meeting on two calendars is one meeting.
    .filter((e) => {
      const key = `${e.title}|${e.start}|${e.end}`;
      return !seen.has(key) && seen.add(key);
    })
    .map((e) => ({ title: e.title, optional: e.optional || e.free === true, start: Math.max(0, minuteOf(e.start)), end: Math.min(24 * 60, minuteOf(e.end)) }))
    .sort((a, b) => a.start - b.start);

  const todayIso = isoDay(now);
  const gaps: Span[] = [];
  if (!closed && day >= todayIso) {
    const to = hours.end * 60;
    let from = hours.start * 60;
    if (day === todayIso) from = Math.max(from, Math.ceil((now.getHours() * 60 + now.getMinutes()) / 15) * 15);
    for (const m of [...meetings.filter((x) => !x.optional), { start: to, end: to }]) {
      const end = Math.min(m.start, to);
      if (end - from >= MIN_GAP) gaps.push({ start: from, end });
      from = Math.max(from, m.end);
    }
  }
  return { closed, meetings, gaps, openMinutes: gaps.reduce((sum, g) => sum + g.end - g.start, 0) };
}

// --- Words ---

/** "45m", "1h", "1h 30m". */
export function duration(minutes: number): string {
  const [h, m] = [Math.floor(minutes / 60), minutes % 60];
  return !h ? `${m}m` : m ? `${h}h ${m}m` : `${h}h`;
}

/** "9:00", on a 12-hour clock. */
export const clock = (minute: number) => `${((Math.floor(minute / 60) + 11) % 12) + 1}:${String(minute % 60).padStart(2, "0")}`;

export const weekday = (iso: string) => new Date(`${iso}T12:00`).toLocaleDateString("en-US", { weekday: "short" });

export const shortDay = (iso: string) => new Date(`${iso}T12:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });

/** "Wed" in the week you're planning, and "Jan 14" outside it. */
export const dayName = (iso: string, monday: string) => (inWeek(iso, monday) ? weekday(iso) : shortDay(iso));

export const weekLabel = (monday: string) => `${shortDay(monday)} – ${shortDay(addDaysIso(monday, 4))}`;
