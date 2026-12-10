import { describe, expect, it } from "vitest";
import type { TalosState } from "../layout/profiles";
import { type FocusRecord, addFocusSession, daySummary, formatClock, formatMinutes, isFinished, pauseSession, remainingMs, resumeSession, startSession, weekMinutes } from "./focus";

const MIN = 60_000;

describe("sessions", () => {
  it("counts down from the start", () => {
    const s = startSession(25, 1000);
    expect(remainingMs(s, 1000)).toBe(25 * MIN);
    expect(remainingMs(s, 1000 + 5 * MIN)).toBe(20 * MIN);
  });

  it("never goes below zero", () => {
    expect(remainingMs(startSession(1, 0), 5 * MIN)).toBe(0);
  });

  it("finishes at the end time", () => {
    const s = startSession(1, 0);
    expect(isFinished(s, MIN - 1)).toBe(false);
    expect(isFinished(s, MIN)).toBe(true);
  });

  it("holds the time while paused, however long", () => {
    const paused = pauseSession(startSession(25, 0), 5 * MIN);
    expect(remainingMs(paused, 500 * MIN)).toBe(20 * MIN);
    expect(isFinished(paused, 500 * MIN)).toBe(false);
  });

  it("picks up where it paused", () => {
    const resumed = resumeSession(pauseSession(startSession(25, 0), 5 * MIN), 100 * MIN);
    expect(remainingMs(resumed, 100 * MIN)).toBe(20 * MIN);
    expect(isFinished(resumed, 120 * MIN)).toBe(true);
  });

  it("keeps the original duration across a pause", () => {
    expect(resumeSession(pauseSession(startSession(25, 0), MIN), 2 * MIN).durationMs).toBe(25 * MIN);
  });
});

describe("formatClock", () => {
  it("shows minutes and seconds", () => {
    expect(formatClock(25 * MIN)).toBe("25:00");
    expect(formatClock(61_000)).toBe("01:01");
    expect(formatClock(90 * MIN)).toBe("90:00");
  });

  it("rounds partial seconds up", () => {
    expect(formatClock(100)).toBe("00:01");
    expect(formatClock(0)).toBe("00:00");
  });
});

describe("session records", () => {
  const record = (id: string, date: string, minutes: number): FocusRecord => ({ id, date, startedAt: 0, completedAt: minutes * MIN, durationMs: minutes * MIN });
  const state: TalosState = { version: 3, widgets: {}, profiles: {} };

  it("gives each session its own id and start time", () => {
    const [a, b] = [startSession(25, 1000), startSession(25, 1000)];
    expect(a.id).not.toBe(b.id);
    expect(a.startedAt).toBe(1000);
  });

  it("adds records in order", () => {
    const next = addFocusSession(addFocusSession(state, record("a", "2026-11-05", 25)), record("b", "2026-11-05", 45));
    expect(next.focusSessions?.map((s) => s.id)).toEqual(["a", "b"]);
  });

  it("doesn't count a session twice", () => {
    const once = addFocusSession(state, record("a", "2026-11-05", 25));
    expect(addFocusSession(once, record("a", "2026-11-05", 25))).toBe(once);
  });

  it("summarizes one day", () => {
    const records = [record("a", "2026-11-05", 25), record("b", "2026-11-05", 45), record("c", "2026-11-04", 60)];
    expect(daySummary(records, "2026-11-05")).toBe("2 sessions · 70m today");
    expect(daySummary(records.slice(0, 1), "2026-11-05")).toBe("1 session · 25m today");
    expect(daySummary(records, "2026-11-06")).toBe("No sessions yet today");
  });

  it("totals minutes for Monday to Sunday", () => {
    const records = [record("a", "2026-11-02", 25), record("b", "2026-11-05", 45), record("c", "2026-11-05", 15), record("d", "2026-11-01", 60)];
    const week = weekMinutes(records, new Date(2026, 10, 5));
    expect(week.map((d) => d.date)[0]).toBe("2026-11-02");
    expect(week.map((d) => d.minutes)).toEqual([25, 0, 0, 60, 0, 0, 0]);
  });
});

describe("formatMinutes", () => {
  it("reads as hours and minutes", () => {
    expect(formatMinutes(0)).toBe("0m");
    expect(formatMinutes(25)).toBe("25m");
    expect(formatMinutes(60)).toBe("1h");
    expect(formatMinutes(75)).toBe("1h 15m");
  });
});
