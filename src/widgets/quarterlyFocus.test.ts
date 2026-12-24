import { describe, expect, it } from "vitest";
import pulseFixture from "./fixtures/pulse.json";
import { parseFocus, parsePulse } from "./quarterlyFocus";

const quarter = { name: "Q4 2026", start_date: "2026-10-01", end_date: "2026-12-31" };

describe("parseFocus", () => {
  it("reads a valid file with optional yearGoals", () => {
    const text = JSON.stringify({
      source: "/v/q.md",
      theme: { title: "T", note: "n" },
      quarter,
      goals: [],
      yearGoals: [{ id: "ship-beta", title: "Ship the beta", success: "200 WAU", done: false }],
    });
    const focus = parseFocus(text);
    expect(focus.theme.title).toBe("T");
    expect(focus.yearGoals).toHaveLength(1);
    expect(focus.yearGoals?.[0].title).toBe("Ship the beta");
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
    expect(parsePulse(JSON.stringify(pulseFixture))).not.toBeNull();
  });
});
