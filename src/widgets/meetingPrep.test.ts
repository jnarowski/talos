import { describe, expect, it } from "vitest";
import type { CalEvent } from "./calendar";
import { findPrep, linkKind, parsePrep } from "./meetingPrep";
import { isoDay } from "./todoist";

const now = new Date(2026, 10, 13, 8, 0);
const at = (h: number, m = 0) => new Date(2026, 10, 13, h, m);
const event = (title: string, start: Date): CalEvent => ({
  id: title, title, start: start.getTime(), end: start.getTime() + 1_800_000, allDay: false, calendar: "Work", color: "", optional: false,
});
const meeting = (title: string, start: Date) => ({ title, start: start.toISOString(), sections: [{ heading: "Know", items: ["x"] }], links: [] });
const file = (meetings: object[], date = isoDay(now)) => parsePrep(JSON.stringify({ date, briefNote: "life/briefs/daily-brief", meetings }));

describe("parsePrep", () => {
  it("keeps valid meetings and drops malformed ones, empty sections and bad links", () => {
    const f = parsePrep(
      JSON.stringify({
        date: "2026-11-13",
        meetings: [
          { title: "A", start: "2026-11-13T09:00:00-07:00", sections: [{ heading: "Know", items: ["a", 3] }, { heading: "Ask", items: [] }], links: [{ label: "Doc" }, { label: "Notes", url: "https://n" }] },
          { title: "No start" },
          { title: "Bad start", start: "soon" },
        ],
      }),
    );
    expect(f.meetings).toHaveLength(1);
    expect(f.meetings[0].sections).toEqual([{ heading: "Know", items: ["a"] }]);
    expect(f.meetings[0].links).toEqual([{ label: "Notes", url: "https://n" }]);
  });

  it("rejects a file without date or meetings", () => {
    expect(() => parsePrep("{}")).toThrow();
  });
});

describe("findPrep", () => {
  it("matches on start minute and title, ignoring case and punctuation", () => {
    const f = file([meeting("Chris / Alex 1:1", at(14)), meeting("Board", at(14))]);
    expect(findPrep(f, event("chris alex 11", at(14)), now)?.title).toBe("Chris / Alex 1:1");
    expect(findPrep(f, event("chris alex 11", at(14)), now)?.briefNote).toBe("life/briefs/daily-brief");
  });

  it("falls back to the only meeting at that start when the title changed", () => {
    const f = file([meeting("Old title", at(10))]);
    expect(findPrep(f, event("Renamed", at(10)), now)?.title).toBe("Old title");
  });

  it("returns null when several meetings start then and none matches by title", () => {
    const f = file([meeting("A", at(10)), meeting("B", at(10))]);
    expect(findPrep(f, event("C", at(10)), now)).toBeNull();
  });

  it("matches a moved meeting by series id", () => {
    const f = file([{ ...meeting("Weekly AI Sync", at(9, 45)), seriesId: "abc" }, meeting("Other", at(10, 15))]);
    expect(findPrep(f, { ...event("Weekly AI Sync", at(10, 15)), seriesId: "abc" }, now)?.title).toBe("Weekly AI Sync");
  });

  it("uses the start to pick between two of a series' meetings on one day", () => {
    const f = file([{ ...meeting("Standup", at(9)), seriesId: "s" }, { ...meeting("Standup PM", at(15)), seriesId: "s" }]);
    expect(findPrep(f, { ...event("Standup", at(15)), seriesId: "s" }, now)?.title).toBe("Standup PM");
  });

  it("returns null for a stale file, another day's event, or a different time", () => {
    expect(findPrep(file([meeting("A", at(10))], "2026-11-12"), event("A", at(10)), now)).toBeNull();
    expect(findPrep(file([meeting("A", at(10))]), event("A", new Date(2026, 10, 14, 10)), now)).toBeNull();
    expect(findPrep(file([meeting("A", at(10))]), event("A", at(10, 30)), now)).toBeNull();
    expect(findPrep(null, event("A", at(10)), now)).toBeNull();
  });
});

describe("linkKind", () => {
  it("names the source from the link's host, with a generic fallback", () => {
    expect(linkKind("https://linear.app/acme/project/x")).toBe("linear");
    expect(linkKind("https://acme.slite.com/app/docs/abc")).toBe("slite");
    expect(linkKind("https://notes.granola.ai/d/abc")).toBe("granola");
    expect(linkKind("https://mail.google.com/mail/?authuser=x#all/thread-f:1")).toBe("gmail");
    expect(linkKind("https://docs.google.com/document/d/abc")).toBe("gdoc");
    expect(linkKind("https://github.com/org/repo/pull/1")).toBe("github");
    expect(linkKind("https://example.com/page")).toBe("link");
    expect(linkKind("not a url")).toBe("link");
  });
});
