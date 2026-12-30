import { describe, expect, it } from "vitest";
import { eventState, groupEvents, meetingLink, plainNotes, startsIn, type CalEvent } from "./calendar";

const at = (d: string) => new Date(d).getTime();
const ev = (id: string, start: string, end: string, allDay = false): CalEvent => ({
  id,
  title: id,
  start: at(start),
  end: at(end),
  allDay,
  calendar: "Work",
  color: "",
  optional: false,
});

const now = new Date("2026-11-03T12:00");

describe("groupEvents", () => {
  it("groups by day, drops ended events, puts ongoing multi-day events under Today, all-day first", () => {
    const groups = groupEvents(
      [
        ev("standup", "2026-11-03T09:00", "2026-11-03T09:15"),
        ev("review", "2026-11-03T13:00", "2026-11-03T14:00"),
        ev("trip", "2026-11-01T00:00", "2026-11-05T23:59", true),
        ev("lunch", "2026-11-04T12:00", "2026-11-04T13:00"),
      ],
      now,
    );
    expect(groups.map((g) => [g.label, g.events.map((e) => e.id)])).toEqual([
      ["Today", ["trip", "review"]],
      ["Tomorrow", ["lunch"]],
    ]);
  });

  it("shows an event once when it is on two calendars", () => {
    const work = ev("auction", "2026-11-03T00:00", "2026-11-04T00:00", true);
    const home = { ...work, id: "auction-home", calendar: "Home", color: "#f80" };
    const other = { ...work, id: "other", title: "Other" };
    const groups = groupEvents([work, home, other], now);
    expect(groups[0].events.map((e) => e.id)).toEqual(["auction", "other"]);
  });

  it("keeps ended events in chronological order when includePast is true", () => {
    const groups = groupEvents(
      [
        ev("review", "2026-11-03T13:00", "2026-11-03T14:00"),
        ev("standup", "2026-11-03T09:00", "2026-11-03T09:15"),
        ev("trip", "2026-11-01T00:00", "2026-11-05T23:59", true),
      ],
      now,
      true,
    );
    expect(groups.map((g) => [g.label, g.events.map((e) => e.id)])).toEqual([
      ["Today", ["trip", "standup", "review"]],
    ]);
  });
});

describe("eventState", () => {
  it("marks past, current and upcoming timed events", () => {
    expect(eventState(ev("a", "2026-11-03T09:00", "2026-11-03T10:00"), now)).toBe("past");
    expect(eventState(ev("b", "2026-11-03T11:30", "2026-11-03T12:30"), now)).toBe("now");
    expect(eventState(ev("c", "2026-11-03T15:00", "2026-11-03T16:00"), now)).toBe("");
    expect(eventState(ev("d", "2026-11-03T00:00", "2026-11-03T23:59", true), now)).toBe("");
  });
});

describe("meetingLink", () => {
  const base = ev("m", "2026-11-03T15:00", "2026-11-03T16:00");
  it("finds Zoom, Meet and Teams links in url, location or notes", () => {
    expect(meetingLink({ ...base, location: "https://acme.zoom.us/j/123?pwd=abc" })).toBe(
      "https://acme.zoom.us/j/123?pwd=abc",
    );
    expect(meetingLink({ ...base, notes: "Join: https://meet.google.com/abc-defg-hij\nor dial in" })).toBe(
      "https://meet.google.com/abc-defg-hij",
    );
    expect(
      meetingLink({ ...base, notes: '<a href="https://teams.microsoft.com/l/meetup-join/19%3a/0?ctx=1">Join</a>' }),
    ).toBe("https://teams.microsoft.com/l/meetup-join/19%3a/0?ctx=1");
  });
  it("ignores other links", () => {
    expect(meetingLink({ ...base, url: "https://example.com", location: "Room 4" })).toBeNull();
  });
});

describe("plainNotes", () => {
  it("strips HTML from synced descriptions", () => {
    expect(plainNotes("Agenda<br>1. Plan&nbsp;Q4<p>Notes</p>")).toBe("Agenda\n1. Plan Q4Notes");
  });
  it("keeps link targets from anchors", () => {
    expect(plainNotes('<a href="https://x.com/doc">Spec</a> and <a href="https://y.com">https://y.com</a>')).toBe(
      "Spec (https://x.com/doc) and https://y.com",
    );
  });
});

describe("startsIn", () => {
  const now = new Date(2026, 10, 3, 9, 0);
  const at = (min: number) => ({ start: now.getTime() + min * 60_000 }) as CalEvent;

  it("counts down inside the hour", () => {
    expect(startsIn(at(25), now)).toBe("In 25 min");
    expect(startsIn(at(59), now)).toBe("In 59 min");
  });

  it("says Now once started", () => {
    expect(startsIn(at(0), now)).toBe("Now");
    expect(startsIn(at(-10), now)).toBe("Now");
  });

  it("is empty an hour or more out", () => {
    expect(startsIn(at(60), now)).toBe("");
  });
});
