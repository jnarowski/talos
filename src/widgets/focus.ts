import type { TalosState } from "../layout/profiles";
import { dayKey, viewDays } from "./habitherd";

/** A session in progress: counting down to `endsAt`, or paused with `remainingMs` left. */
export type Session = { id: string; startedAt: number; durationMs: number; endsAt: number | null; remainingMs: number };

/** A completed session, one row per session. Times are epoch ms; `date` is the local day it ended. */
export type FocusRecord = { id: string; date: string; startedAt: number; completedAt: number; durationMs: number };

export const PRESET_MINUTES = [15, 25, 45, 60];
export const DEFAULT_MESSAGE = "Stay focused. It'll be there when you're done.";

export const startSession = (minutes: number, now: number): Session => {
  const durationMs = minutes * 60_000;
  return { id: crypto.randomUUID(), startedAt: now, durationMs, endsAt: now + durationMs, remainingMs: durationMs };
};

export const remainingMs = (s: Session, now: number) => (s.endsAt === null ? s.remainingMs : Math.max(0, s.endsAt - now));

export const pauseSession = (s: Session, now: number): Session => ({ ...s, endsAt: null, remainingMs: remainingMs(s, now) });

export const resumeSession = (s: Session, now: number): Session => ({ ...s, endsAt: now + s.remainingMs });

export const isFinished = (s: Session, now: number) => s.endsAt !== null && now >= s.endsAt;

/** Rounded up, so the clock reads 25:00 at the start and only hits 00:00 at the end. */
export function formatClock(ms: number): string {
  const seconds = Math.ceil(ms / 1000);
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

/** Add a session once: a transaction can re-run, and a finished session can be recorded again after a restart. */
export function addFocusSession(state: TalosState, record: FocusRecord): TalosState {
  const sessions = state.focusSessions ?? [];
  return sessions.some((s) => s.id === record.id) ? state : { ...state, focusSessions: [...sessions, record] };
}

const minutesOn = (records: FocusRecord[], date: string) => {
  const day = records.filter((r) => r.date === date);
  return { sessions: day.length, minutes: Math.round(day.reduce((ms, r) => ms + r.durationMs, 0) / 60_000) };
};

/** "25m", "1h", "1h 15m". */
export function formatMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
}

export function daySummary(records: FocusRecord[], date: string): string {
  const { sessions, minutes } = minutesOn(records, date);
  if (!sessions) return "No sessions yet today";
  return `${sessions} session${sessions === 1 ? "" : "s"} · ${minutes}m today`;
}

/** Minutes focused on each day of this week, Monday to Sunday. */
export function weekMinutes(records: FocusRecord[], now: Date) {
  return viewDays("week", now).map((day) => ({
    date: dayKey(day),
    label: day.toLocaleDateString(undefined, { weekday: "short" }),
    letter: day.toLocaleDateString(undefined, { weekday: "narrow" }),
    minutes: minutesOn(records, dayKey(day)).minutes,
  }));
}
