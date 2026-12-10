import { type CalEvent, groupEvents } from "./calendar";
import { type Group, type Task, VIEWS, dueTime, groupTasks, withEmptyDays } from "./todoist";

/** How far ahead the agenda looks, in both sources. "This week" is the next 7 days, like the Todoist view. */
export const RANGES: Record<string, { label: string; days: number; filter: string }> = {
  today: { label: "Today", days: 1, filter: VIEWS.today.filter },
  week: { label: "This week", days: 7, filter: VIEWS.week.filter },
};

export const agendaRange = (value: unknown) => RANGES[String(value)] ?? RANGES.today;

/** Which kinds of item the agenda lists. */
export const SHOW: Record<string, string> = { all: "All", events: "Events", tasks: "Tasks" };

export type AgendaItem = { kind: "event"; event: CalEvent } | { kind: "task"; task: Task };

export type AgendaDay = Group & { items: AgendaItem[] };

/** When an item happens (epoch ms), or null for all-day events and untimed tasks. */
function timeOf(i: AgendaItem): number | null {
  if (i.kind === "event") return i.event.allDay ? null : i.event.start;
  return dueTime(i.task) ? new Date(i.task.due!.date).getTime() : null;
}

/** All-day events, then untimed tasks in their existing order so meetings can't bury them, then events and timed tasks by time. */
function dayItems(events: CalEvent[], tasks: Task[]): AgendaItem[] {
  const asEvent = (event: CalEvent): AgendaItem => ({ kind: "event", event });
  const asTask = (task: Task): AgendaItem => ({ kind: "task", task });
  const timed = [...events.filter((e) => !e.allDay).map(asEvent), ...tasks.filter(dueTime).map(asTask)];
  return [
    ...events.filter((e) => e.allDay).map(asEvent),
    ...tasks.filter((t) => !dueTime(t)).map(asTask),
    ...timed.sort((a, b) => timeOf(a)! - timeOf(b)!),
  ];
}

/** Events and tasks by day: Overdue, then dates, then No date. `emptyDays` are kept even with nothing on them. */
export function mergeAgenda(events: CalEvent[], tasks: Task[], now: Date, emptyDays: string[] = []): AgendaDay[] {
  const eventsByDay = new Map(groupEvents(events, now).map((g) => [g.day, g]));
  const groups = withEmptyDays(groupTasks(tasks, now), emptyDays, now);
  const days = groups.map((g) => ({ ...g, items: dayItems(eventsByDay.get(g.key)?.events ?? [], g.tasks) }));
  const taskDays = new Set(groups.map((g) => g.key));
  for (const g of eventsByDay.values()) {
    if (!taskDays.has(g.day)) days.push({ key: g.day, label: g.label, overdue: false, tasks: [], items: dayItems(g.events, []) });
  }
  return days.sort((a, b) => (a.key < b.key ? -1 : 1));
}

/** Where the "now" line goes in a day's items: before the next timed item, or after the last. -1 if none are timed. */
export function nowIndex(items: AgendaItem[], now: Date): number {
  const times = items.map(timeOf);
  const timed = items.flatMap((_, i) => (times[i] === null ? [] : [i]));
  if (!timed.length) return -1;
  return timed.find((i) => times[i]! > now.getTime()) ?? timed[timed.length - 1] + 1;
}

/** The part of the day that free time is measured over. */
const FREE_FROM = "09:00";
const FREE_TO = "15:00";

export type Slot = { start: number; end: number };

/** The gaps between events left in `day`'s 9-3 window, or null once it has passed. All-day events don't count as busy. */
export function freeSlots(events: CalEvent[], day: string, now: Date): Slot[] | null {
  const end = new Date(`${day}T${FREE_TO}`).getTime();
  const start = Math.max(new Date(`${day}T${FREE_FROM}`).getTime(), now.getTime());
  if (start >= end) return null;

  const busy = events.filter((e) => !e.allDay && e.end > start && e.start < end).sort((a, b) => a.start - b.start);
  const slots: Slot[] = [];
  let cursor = start;
  for (const e of busy) {
    if (e.start > cursor) slots.push({ start: cursor, end: e.start });
    cursor = Math.max(cursor, e.end);
  }
  if (end > cursor) slots.push({ start: cursor, end });
  return slots;
}

export const slotMinutes = (s: Slot) => Math.round((s.end - s.start) / 60_000);

/** Minutes left without events in `day`'s 9-3 window, or null once it has passed. */
export function freeMinutes(events: CalEvent[], day: string, now: Date): number | null {
  const slots = freeSlots(events, day, now);
  return slots && slots.reduce((sum, s) => sum + slotMinutes(s), 0);
}

/** "2h 15m", "45m", or "0m". */
export function durationLabel(minutes: number) {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h && `${h}h`, (m || !h) && `${m}m`].filter(Boolean).join(" ");
}

/** "2h 15m free", "45m free", or "No free time". */
export function freeLabel(minutes: number) {
  return minutes === 0 ? "No free time" : `${durationLabel(minutes)} free`;
}
