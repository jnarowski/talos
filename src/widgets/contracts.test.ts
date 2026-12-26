import Ajv2020 from "ajv/dist/2020";
import { describe, expect, it } from "vitest";
import focusSchema from "../../contracts/quarterly-focus.schema.json";
import pulseSchema from "../../contracts/pulse.schema.json";
import feedSchema from "../../contracts/feed.schema.json";
import prepSchema from "../../contracts/meeting-prep.schema.json";
import prepFixture from "./fixtures/meeting-prep.json";
import { parsePrep } from "./meetingPrep";
import feedFixture from "./fixtures/feed.json";
import { parseFeed } from "./feed";
import focusFixture from "./fixtures/quarterly-focus.json";
import pulseFixture from "./fixtures/pulse.json";
import { parseFocus, parsePulse } from "./quarterlyFocus";

// The fixtures are synthetic (feed.json is scripts/build-feed.mjs's output shape for the other two).
// If a schema changes, update them to match.
const ajv = new Ajv2020({ allErrors: true, strict: false, validateFormats: false });

describe("data contracts", () => {
  it("quarterly-focus fixture matches its schema", () => {
    const validate = ajv.compile(focusSchema);
    expect(validate(focusFixture), JSON.stringify(validate.errors)).toBe(true);
  });

  it("pulse fixture matches its schema", () => {
    const validate = ajv.compile(pulseSchema);
    expect(validate(pulseFixture), JSON.stringify(validate.errors)).toBe(true);
  });

  it("feed fixture matches its schema", () => {
    const validate = ajv.compile(feedSchema);
    expect(validate(feedFixture), JSON.stringify(validate.errors)).toBe(true);
  });

  it("meeting-prep fixture matches its schema", () => {
    const validate = ajv.compile(prepSchema);
    expect(validate(prepFixture), JSON.stringify(validate.errors)).toBe(true);
    expect(parsePrep(JSON.stringify(prepFixture)).meetings).toHaveLength(prepFixture.meetings.length);
  });

  it("every feed id exists in the focus fixture, and activity ids are unique", () => {
    const goals = new Map(focusFixture.goals.map((g) => [g.id, new Set(g.projects.map((p) => p.id))]));
    const ids = new Set<string>();
    for (const g of feedFixture.goals) {
      expect(goals.has(g.goalId), g.goalId).toBe(true);
      for (const p of g.projects) expect(goals.get(g.goalId)!.has(p.projectId), p.projectId).toBe(true);
      for (const a of g.activity) {
        expect(ids.has(a.id), a.id).toBe(false);
        ids.add(a.id);
      }
    }
  });

  it("the widget's parsers accept the fixtures", () => {
    expect(parseFocus(JSON.stringify(focusFixture)).goals.length).toBeGreaterThan(0);
    expect(parsePulse(JSON.stringify(pulseFixture))).not.toBeNull();
    expect(parseFeed(JSON.stringify(feedFixture))).not.toBeNull();
  });

  it("every pulse id exists in the focus fixture", () => {
    const goals = new Map(focusFixture.goals.map((g) => [g.id, new Set(g.projects.map((p) => p.id))]));
    for (const g of pulseFixture.goals) {
      expect(goals.has(g.goalId), g.goalId).toBe(true);
      for (const p of g.projects) expect(goals.get(g.goalId)!.has(p.projectId), p.projectId).toBe(true);
    }
  });

  it("schemas accept the new additive fields on quarterly-focus and feed", () => {
    const validateFocus = ajv.compile(focusSchema);
    const focusWithYearGoals = {
      ...focusFixture,
      yearGoals: [{ id: "ship-beta", title: "Ship the beta", success: "200 WAU", done: false }],
    };
    expect(validateFocus(focusWithYearGoals), JSON.stringify(validateFocus.errors)).toBe(true);

    const validateFeed = ajv.compile(feedSchema);
    const feedWithAdditive = {
      ...feedFixture,
      quarterElapsed: 54,
      sourceIssues: ["Slack skipped"],
      attention: [{ kind: "slow", goalId: feedFixture.goals[0].goalId, projectId: null, text: "Behind", url: null }],
      goals: feedFixture.goals.map((g, idx) =>
        idx === 0
          ? {
              ...g,
              status: "moving",
              milestones: { done: 2, total: 4 },
              lastEffortDate: "2026-10-09",
              effortByWeek: [
                { week: "2026-10-05", count: 3, bySource: { linear: 2, todoist: 1 } },
                { week: "2026-10-12", count: 0 },
              ],
              projects: g.projects.map((p, pidx) =>
                pidx === 0 ? { ...p, steer: { date: "2026-11-20", text: "Hold scope" }, owner: "Alex", targetDateDrift: 7, issues: { done: 5, total: 10 } } : p,
              ),
            }
          : g,
      ),
    };
    expect(validateFeed(feedWithAdditive), JSON.stringify(validateFeed.errors)).toBe(true);
  });
});
