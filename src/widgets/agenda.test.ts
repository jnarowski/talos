import { describe, expect, it } from "vitest";
import { agendaRange, durationLabel, freeLabel, freeMinutes, freeSlots, mergeAgenda, nowIndex } from "./agenda";
import type { CalEvent } from "./calendar";
import type { Task } from "./todoist";

const now = new Date(2026, 10, 3, 9, 0);

const event = (id: string, day: number, hour: number): CalEvent => ({
  id,
  title: id,
  start: new Date(2026, 10, day, hour).getTime(),
  end: new Date(2026, 10, day, hour + 1).getTime(),
  allDay: false,
  calendar: "Work",
  color: "",
  optional: false,
});

const task = (id: string, date?: string) => ({ id, content: id, priority: 1, due: date ? { date } : null }) as unknown as Task;

const shape = (days: ReturnType<typeof mergeAgenda>) =>
  days.map((d) => [d.label, d.items.map((i) => (i.kind === "event" ? i.event.id : i.task.id))]);

describe("mergeAgenda", () => {
  it("puts events and tasks on the same day together", () => {
    expect(shape(mergeAgenda([event("standup", 3, 10)], [task("plan", "2026-11-03")], now))).toEqual([["Today", ["plan", "standup"]]]);
  });

  it("puts untimed tasks first, then timed tasks among events by time", () => {
    const allDay = { ...event("holiday", 3, 0), allDay: true };
    const days = mergeAgenda(
      [event("noon", 3, 12), event("standup", 3, 10), allDay],
      [task("plan", "2026-11-03"), task("call", "2026-11-03T11:00:00")],
      now,
    );
    expect(shape(days)).toEqual([["Today", ["holiday", "plan", "standup", "call", "noon"]]]);
  });

  it("keeps days that have only events or only tasks, in date order", () => {
    const days = mergeAgenda([event("later", 5, 10)], [task("soon", "2026-11-04")], now);
    expect(shape(days)).toEqual([
      ["Tomorrow", ["soon"]],
      [days[1].label, ["later"]],
    ]);
  });

  it("puts Overdue first and No date last", () => {
    const days = mergeAgenda([event("standup", 3, 10)], [task("loose"), task("late", "2026-11-01")], now);
    expect(days.map((d) => d.label)).toEqual(["Overdue", "Today", "No date"]);
  });

  it("drops events that have ended", () => {
    expect(mergeAgenda([event("done", 3, 7)], [], now)).toEqual([]);
  });

  it("keeps requested empty days, as drop targets", () => {
    expect(mergeAgenda([], [], now, ["2026-11-04"]).map((d) => d.label)).toEqual(["Tomorrow"]);
  });
});

describe("nowIndex", () => {
  const items = mergeAgenda(
    [{ ...event("holiday", 3, 0), allDay: true }, event("standup", 3, 10), event("noon", 3, 12)],
    [task("plan", "2026-11-03")],
    now,
  )[0].items;

  it("goes before the next timed item, after all-day events and untimed tasks", () => {
    expect(nowIndex(items, now)).toBe(2);
    expect(nowIndex(items, new Date(2026, 10, 3, 11))).toBe(3);
  });

  it("goes after the last timed item once they've all started", () => {
    expect(nowIndex(items, new Date(2026, 10, 3, 12, 30))).toBe(4);
  });

  it("is absent on a day with nothing timed", () => {
    expect(nowIndex(mergeAgenda([], [task("plan", "2026-11-03")], now)[0].items, now)).toBe(-1);
  });
});

describe("freeMinutes", () => {
  const early = new Date(2026, 10, 3, 6);
  const day = "2026-11-03";

  it("is the whole window on an empty day", () => {
    expect(freeMinutes([], day, early)).toBe(360);
  });

  it("subtracts events, merging overlaps and clipping to the window", () => {
    const events = [event("a", 3, 10), { ...event("b", 3, 10), end: new Date(2026, 10, 3, 12).getTime() }, event("c", 3, 14), event("d", 3, 8)];
    expect(freeMinutes(events, day, early)).toBe(180); // 9-10 and 12-2
  });

  it("ignores all-day events", () => {
    expect(freeMinutes([{ ...event("holiday", 3, 10), allDay: true }], day, early)).toBe(360);
  });

  it("only counts what's left of today", () => {
    expect(freeMinutes([], day, new Date(2026, 10, 3, 13))).toBe(120);
  });

  it("is null once the window has passed", () => {
    expect(freeMinutes([], day, new Date(2026, 10, 3, 15))).toBeNull();
  });
});

describe("freeSlots", () => {
  const early = new Date(2026, 10, 3, 6);
  const at = (h: number) => new Date(2026, 10, 3, h).getTime();

  it("lists the gaps between events in the window", () => {
    const events = [event("a", 3, 10), event("b", 3, 11), event("c", 3, 14)];
    expect(freeSlots(events, "2026-11-03", early)).toEqual([
      { start: at(9), end: at(10) },
      { start: at(12), end: at(14) },
    ]);
  });

  it("starts from now on today", () => {
    expect(freeSlots([], "2026-11-03", new Date(2026, 10, 3, 13))).toEqual([{ start: at(13), end: at(15) }]);
  });
});

describe("durationLabel", () => {
  it("reads naturally", () => {
    expect(durationLabel(150)).toBe("2h 30m");
    expect(durationLabel(60)).toBe("1h");
    expect(durationLabel(25)).toBe("25m");
  });
});

describe("freeLabel", () => {
  it("reads naturally", () => {
    expect(freeLabel(135)).toBe("2h 15m free");
    expect(freeLabel(120)).toBe("2h free");
    expect(freeLabel(45)).toBe("45m free");
    expect(freeLabel(0)).toBe("No free time");
  });
});

describe("agendaRange", () => {
  it("maps a range to both sources and falls back to today", () => {
    expect(agendaRange("week")).toMatchObject({ days: 7, filter: "overdue | 7 days" });
    expect(agendaRange(undefined)).toMatchObject({ days: 1, filter: "today | overdue" });
  });
});
