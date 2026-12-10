import { describe, expect, it } from "vitest";
import focusFixture from "./fixtures/quarterly-focus.json";
import pulseFixture from "./fixtures/pulse.json";
import {
  goalAttention,
  goalProgress,
  lastActivity,
  daysSince,
  parseFocus,
  parsePulse,
  pulseAgeDays,
  pulseGoal,
  pulseProject,
  quarterProgress,
  shortDate,
  type QuarterlyFocus,
} from "./quarterlyFocus";

const quarter = { name: "Q4 2026", start_date: "2026-10-01", end_date: "2026-12-31" };
const focus = focusFixture as unknown as QuarterlyFocus;
const pulse = parsePulse(JSON.stringify(pulseFixture))!;

describe("parseFocus", () => {
  it("reads a valid file", () => {
    const text = JSON.stringify({ source: "/v/q.md", theme: { title: "T", note: "n" }, quarter, goals: [] });
    expect(parseFocus(text).theme.title).toBe("T");
  });

  it("rejects a file without the expected shape", () => {
    expect(() => parseFocus("{}")).toThrow("missing");
    expect(() => parseFocus("not json")).toThrow();
  });
});

describe("parsePulse", () => {
  it("returns null when missing, malformed or another version", () => {
    expect(parsePulse(null)).toBeNull();
    expect(parsePulse("not json")).toBeNull();
    expect(parsePulse(JSON.stringify({ ...pulseFixture, version: 2 }))).toBeNull();
    expect(parsePulse(JSON.stringify({ version: 1, generatedAt: "x" }))).toBeNull();
  });
});

describe("joining the pulse to the focus file", () => {
  const goal = focus.goals[0];

  it("finds a goal's and a project's status by id", () => {
    const pg = pulseGoal(pulse, goal.id)!;
    expect(pg.goalId).toBe(goal.id);
    expect(pulseProject(pg, goal.projects[0].id)?.projectId).toBe(goal.projects[0].id);
    expect(pulseProject(pg, "no-such-project")).toBeNull();
  });

  it("uses the pulse's goal progress, and has none without a pulse", () => {
    expect(goalProgress(pulse, goal)).toBe(pulseGoal(pulse, goal.id)!.progress);
    expect(goalProgress(null, goal)).toBeNull();
  });

  it("counts only attention items for the goal's own projects", () => {
    const ids = new Set(goal.projects.map((p) => p.id));
    expect(goalAttention(pulse, goal).every((a) => ids.has(a.projectId!))).toBe(true);
    expect(goalAttention(null, goal)).toEqual([]);
  });
});

describe("lastActivity", () => {
  const base = { projectId: "x", status: null, summary: "s", progress: null, owner: null, url: null };
  it("takes the newest date across evidence, your note and Linear updates", () => {
    const p = {
      ...base,
      steer: { date: "2026-11-20", text: "t" },
      lastUpdate: { date: "2026-11-18", health: null, url: null },
      linear: [{ lastUpdate: "2026-11-26" }, { lastUpdate: null }] as never,
      evidence: [{ date: "2026-11-25", source: "slack" as const, text: "t", url: null }],
    };
    expect(lastActivity(p)).toBe("2026-11-26");
  });
  it("is null with nothing dated", () => {
    expect(lastActivity({ ...base, steer: null, lastUpdate: null })).toBeNull();
  });
});

describe("daysSince", () => {
  it("counts local calendar days", () => {
    expect(daysSince("2026-11-30", new Date(2026, 10, 30, 23, 0))).toBe(0);
    expect(daysSince("2026-11-25", new Date(2026, 10, 30, 1, 0))).toBe(5);
  });
});

describe("pulseAgeDays", () => {
  it("counts calendar days since the pulse ran", () => {
    const p = { ...pulse, generatedAt: "2026-11-20T06:40:00-07:00" };
    expect(pulseAgeDays(p, new Date(2026, 10, 20, 22, 0))).toBe(0);
    expect(pulseAgeDays(p, new Date(2026, 10, 21, 0, 5))).toBe(1);
    expect(pulseAgeDays(p, new Date(2026, 10, 23, 9, 0))).toBe(3);
  });
});

describe("quarterProgress", () => {
  it("measures mid-quarter progress from the dates", () => {
    expect(quarterProgress(quarter, new Date(2026, 10, 3, 18, 59))).toEqual({ percent: 36, daysLeft: 58 });
  });

  it("treats the dates as local days", () => {
    expect(quarterProgress(quarter, new Date(2026, 9, 1, 0, 0))).toEqual({ percent: 0, daysLeft: 91 });
    expect(quarterProgress(quarter, new Date(2026, 11, 31, 23, 59)).daysLeft).toBe(0);
  });

  it("clamps outside the quarter", () => {
    expect(quarterProgress(quarter, new Date(2026, 8, 1))).toEqual({ percent: 0, daysLeft: 121 });
    expect(quarterProgress(quarter, new Date(2027, 1, 1))).toEqual({ percent: 100, daysLeft: 0 });
  });
});

describe("shortDate", () => {
  it("drops the year within the current year and shows it otherwise", () => {
    const now = new Date(2026, 10, 20);
    expect(shortDate("2026-11-16", now)).toBe("Nov 16");
    expect(shortDate("2027-11-08", now)).toBe("Nov 8, 2027");
  });
});
