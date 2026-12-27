import { invoke } from "@tauri-apps/api/core";
import { dayLabel, isoDay } from "./todoist";

/** An event from macOS Calendar (EventKit), as returned by the `calendar_events` command. */
export type CalEvent = {
  id: string;
  title: string;
  /** Epoch ms. */
  start: number;
  end: number;
  allDay: boolean;
  calendar: string;
  /** "#rrggbb" or "". */
  color: string;
  location?: string | null;
  notes?: string | null;
  url?: string | null;
  /** You're an optional attendee, or RSVP'd Maybe. */
  optional: boolean;
  /** You said no. */
  declined?: boolean;
  /** Shown as free, so it doesn't take up time. */
  free?: boolean;
  /** Google's recurringEventId (or id for a one-off); unchanged when an occurrence is moved. */
  seriesId?: string | null;
};

/** A calendar from macOS Calendar; `source` is its account (e.g. "iCloud"). */
export type CalInfo = { id: string; title: string; source: string; color: string };

/** Event returned by `calendar_create_event`. */
export type CreatedCalEvent = {
  id: string;
  title: string;
  start: number;
  end: number;
  calendarId: string;
  calendar: string;
  notes?: string | null;
};

export const fetchCalendars = () => invoke<CalInfo[]>("calendar_list");

export const createCalendarEvent = (params: {
  title: string;
  startMs: number;
  endMs: number;
  calendarId?: string | null;
  notes?: string | null;
}) =>
  invoke<CreatedCalEvent>("calendar_create_event", {
    title: params.title,
    startMs: params.startMs,
    endMs: params.endMs,
    calendarId: params.calendarId ?? null,
    notes: params.notes ?? null,
  });

/** The calendars your Agenda widgets show, so the plan counts the same meetings. Null means all of them. */
export async function agendaCalendars(): Promise<string[] | null> {
  const stored = await invoke<{ json: string | null } | undefined>("get_state");
  const { widgets = {} } = JSON.parse(stored?.json ?? "{}") as { widgets?: Record<string, { type: string; config?: { calendars?: string[] } }> };
  const picked = Object.values(widgets).filter((w) => w.type === "agenda").map((w) => w.config?.calendars ?? []);
  return picked.length && picked.every((ids) => ids.length) ? [...new Set(picked.flat())] : null;
}

export const deleteCalendarEvent = (eventId: string) => invoke<void>("calendar_delete_event", { eventId });

/**
 * Events from the start of today through the end of `days` days, sorted by start.
 * `calendars`: ids to include; empty = all calendars.
 */
export function fetchEvents(days: number, calendars: string[], now = new Date()): Promise<CalEvent[]> {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
  return invoke<CalEvent[]>("calendar_events", {
    start: start.getTime(),
    end: end.getTime(),
    calendars: calendars.length ? calendars : null,
  });
}

export type DayGroup = { day: string; label: string; events: CalEvent[] };

/**
 * Group by start day, dropping events that have ended; ones that began before today (still ongoing) go under Today.
 * An event on several calendars (same title, start, end) is listed once, from the first calendar.
 * All-day events first within a day, then by start time (input order is kept otherwise).
 */
export function groupEvents(events: CalEvent[], now: Date): DayGroup[] {
  const today = isoDay(now);
  const groups = new Map<string, DayGroup>();
  const seen = new Set<string>();
  for (const e of events) {
    if (eventState(e, now) === "past") continue;
    const key = `${e.title}|${e.start}|${e.end}|${e.allDay}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const startDay = isoDay(new Date(e.start));
    const day = startDay < today ? today : startDay;
    if (!groups.has(day)) groups.set(day, { day, label: dayLabel(day, now), events: [] });
    groups.get(day)!.events.push(e);
  }
  return [...groups.values()]
    .sort((a, b) => (a.day < b.day ? -1 : 1))
    .map((g) => ({ ...g, events: g.events.sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start - b.start) }));
}

/** "past" once ended, "now" while running, else "". All-day events are never "past" on their day. */
export function eventState(e: CalEvent, now: Date): "past" | "now" | "" {
  const t = now.getTime();
  if (e.allDay) return "";
  if (e.end <= t) return "past";
  return e.start <= t ? "now" : "";
}

/** "9:30 AM – 10:00 AM", or "" for all-day events. */
export function timeRange(e: CalEvent): string {
  if (e.allDay) return "";
  const f = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return `${f(e.start)} – ${f(e.end)}`;
}

/** "9:30 AM", the time an event starts. */
export const startTime = (e: CalEvent) => new Date(e.start).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** "Now" or "In 25 min" when an event is under an hour away, otherwise "". */
export function startsIn(e: CalEvent, now: Date): string {
  const min = Math.ceil((e.start - now.getTime()) / 60_000);
  if (min <= 0) return "Now";
  return min < 60 ? `In ${min} min` : "";
}

const MEETING =
  /https:\/\/(?:[\w-]+\.)?zoom\.us\/(?:j|my|w)\/[^\s<>"')\]]+|https:\/\/meet\.google\.com\/[a-z0-9-]+|https:\/\/teams\.(?:microsoft\.com\/l\/meetup-join|live\.com\/meet)\/[^\s<>"')\]]+/i;

/** First Zoom / Google Meet / Teams link in the event's URL, location, or notes. */
export function meetingLink(e: CalEvent): string | null {
  for (const s of [e.url, e.location, e.notes]) {
    const m = s?.match(MEETING);
    if (m) return m[0];
  }
  return null;
}

/** Notes as plain text: some providers (e.g. Google) sync HTML descriptions. */
export const plainNotes = (notes: string) =>
  notes
    // Keep link targets: <a href="u">text</a> → "text (u)", or just "u" when the text is the URL.
    .replace(/<a\s[^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/gi, (_, href: string, text: string) =>
      text.trim() === href || !text.trim() ? href : `${text} (${href})`,
    )
    .replace(/<br\s*\/?>|<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/** Fantastical deep link to a day view. */
export const fantasticalDayUrl = (day: string) => `x-fantastical3://show/calendar/${day}`;
