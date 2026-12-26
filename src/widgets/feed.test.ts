import { describe, expect, it } from "vitest";
import feedFixture from "./fixtures/feed.json";
import { byProject, byWeek, goalHealth, shortDate, weekLabel, weekOf, headline, markRead, parseFeed, readSet, staleDays, unread, unreadCount, type FeedGoal } from "./feed";

const feed = parseFeed(JSON.stringify(feedFixture))!;
const now = new Date("2026-11-24T12:00:00");
const goal = (id: string) => feed.goals.find((g) => g.goalId === id)!;
const sentiment = goal("ship-a-reliable-product");

describe("parseFeed", () => {
  it("reads the fixture and rejects missing, malformed or other versions", () => {
    expect(feed.goals.length).toBe(4);
    expect(parseFeed(null)).toBeNull();
    expect(parseFeed("not json")).toBeNull();
    expect(parseFeed(JSON.stringify({ ...feedFixture, version: 2 }))).toBeNull();
  });
});

describe("readSet", () => {
  it("before any Mark read, counts items older than 3 days as read", () => {
    const read = readSet(feed, undefined, now);
    for (const a of feed.goals.flatMap((g) => g.activity)) expect(read.has(a.id), a.date).toBe(a.date < "2026-11-21");
  });

  it("uses the saved ids once there are any", () => {
    const id = sentiment.activity[0].id;
    expect([...readSet(feed, [id], now)]).toEqual([id]);
    expect(unread(sentiment, readSet(feed, [], now))).toHaveLength(sentiment.activity.length);
  });
});

describe("headline", () => {
  it("is the newest unread item, with how many more are unread", () => {
    const read = readSet(feed, undefined, now);
    const h = headline(sentiment, read)!;
    expect(h.item).toBe(sentiment.activity[0]);
    expect(h.more).toBe(unread(sentiment, read).length - 1);
  });

  it("is null when everything is read", () => {
    const all = feed.goals.flatMap((g) => g.activity.map((a) => a.id));
    expect(headline(sentiment, new Set(all))).toBeNull();
    expect(unreadCount(feed, new Set(all))).toBe(0);
  });
});

describe("byWeek", () => {
  it("groups by Monday-start week, newest week first, keeping feed order within a week", () => {
    const groups = byWeek(sentiment.activity);
    expect(groups[0].week).toBe(weekOf(sentiment.activity[0].date));
    for (let i = 1; i < groups.length; i++) expect(groups[i - 1].week > groups[i].week).toBe(true);
    for (const g of groups) for (const a of g.items) expect(weekOf(a.date)).toBe(g.week);
    expect(groups.flatMap((g) => g.items).length).toBe(sentiment.activity.length);
  });

  it("starts weeks on Monday", () => {
    expect(weekOf("2026-11-30")).toBe("2026-11-30");
    expect(weekOf("2026-11-29")).toBe("2026-11-23");
    expect(weekOf("2026-11-24")).toBe("2026-11-23");
  });
});

describe("byProject", () => {
  it("keeps each project's items together, ordered by first appearance", () => {
    const groups = byProject(sentiment.activity);
    expect(groups[0].projectId).toBe(sentiment.activity[0].projectId);
    expect(new Set(groups.map((g) => g.projectId)).size).toBe(groups.length);
    expect(groups.flatMap((g) => g.items).length).toBe(sentiment.activity.length);
  });
});

describe("markRead", () => {
  it("adds ids to the default read set on the first mark", () => {
    const today = sentiment.activity.filter((a) => a.date === "2026-11-24").map((a) => a.id);
    const saved = markRead(feed, undefined, today, now);
    const read = new Set(saved);
    for (const id of today) expect(read.has(id)).toBe(true);
    expect(read.size).toBe(readSet(feed, undefined, now).size + today.length);
  });

  it("prunes ids no longer in the feed", () => {
    const keep = sentiment.activity[0].id;
    expect(markRead(feed, ["gone-1", keep], [], now)).toEqual([keep]);
  });
});

describe("shortDate", () => {
  it("reads the date as local, not UTC", () => {
    expect(shortDate("2026-11-30")).toBe("Nov 30");
  });
});

describe("weekLabel", () => {
  it("names this week and last week, then the week's Monday", () => {
    expect(weekLabel("2026-11-23", now)).toBe("This week");
    expect(weekLabel("2026-11-16", now)).toBe("Last week");
    expect(weekLabel("2026-11-09", now)).toBe("Week of Nov 9");
  });
});

describe("staleDays", () => {
  const p = { projectId: "x", label: "X", url: null, health: "onTrack" as const, progress: null };
  it("flags a Linear update more than 14 days old", () => {
    expect(staleDays({ ...p, lastUpdate: "2026-11-03" }, now)).toBe(21);
    expect(staleDays({ ...p, lastUpdate: "2026-11-10" }, now)).toBeNull();
    expect(staleDays({ ...p, lastUpdate: null }, now)).toBeNull();
  });
});

describe("goalHealth", () => {
  const baseGoal = (overrides: Partial<FeedGoal> = {}): FeedGoal => ({
    goalId: "g1",
    title: "Goal",
    personal: false,
    progress: null,
    summary: "",
    projects: [{ projectId: "p1", label: "P1", url: null, health: "none", lastUpdate: null, progress: null, linear: [] }],
    activity: [{ id: "a1", date: "2026-11-22", type: "meeting", projectId: "p1", title: null, who: null, health: null, theme: false, text: "Talked", url: null }],
    ...overrides,
  });

  it("never infers health from AI-assigned status when no explicit owner health exists", () => {
    for (const status of ["moving", "slow", "stalled", "quiet", "paused"] as const) {
      expect(goalHealth(baseGoal({ status }), now)).toBeNull();
    }
  });

  it("withholds a quiet duration when a weekly total proves more recent work but lacks the exact date", () => {
    const goal = baseGoal({
      activity: [],
      projects: [{ ...baseGoal().projects[0], lastUpdate: "2026-11-01" }],
      effortByWeek: [{ week: "2026-11-23", count: 1, bySource: { todoist: 1 } }],
    });
    expect(goalHealth(goal, now)).toBeNull();
    expect(goalHealth({ ...goal, effortByWeek: [{ week: "2026-11-23", count: 0 }] }, now)?.label).toBe("Quiet 23d");
  });

  it("uses explicit owner health updates and calculates Quiet Nd strictly from dated evidence", () => {
    expect(
      goalHealth(
        baseGoal({ projects: [{ projectId: "p1", label: "P1", url: null, health: "onTrack", lastUpdate: "2026-11-23", progress: null, linear: [] }] }),
        now,
      ),
    ).toEqual({ tone: "ok", label: "On track" });

    expect(
      goalHealth(
        baseGoal({ projects: [{ projectId: "p1", label: "P1", url: null, health: "atRisk", lastUpdate: "2026-11-23", progress: null, linear: [] }] }),
        now,
      ),
    ).toEqual({ tone: "warn", label: "At risk" });

    expect(
      goalHealth(
        baseGoal({
          status: "moving",
          activity: [{ id: "old", date: "2026-11-01", type: "meeting", projectId: "p1", title: null, who: null, health: null, theme: false, text: "Old", url: null }],
        }),
        now,
      ),
    ).toEqual({ tone: "warn", label: "Quiet 23d" });

    // No owner health and no dated evidence -> omits unsupported health claims.
    expect(goalHealth(baseGoal({ status: "stalled", activity: [] }), now)).toBeNull();
  });
});
