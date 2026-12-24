import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Ajv2020 from "ajv/dist/2020";
import { describe, expect, it } from "vitest";
import focusSchema from "../../contracts/quarterly-focus.schema.json";
import pulseSchema from "../../contracts/pulse.schema.json";
import feedSchema from "../../contracts/feed.schema.json";
import prepSchema from "../../contracts/meeting-prep.schema.json";
import weekSchema from "../../contracts/week.schema.json";
import prepFixture from "./fixtures/meeting-prep.json";
import { parsePrep } from "./meetingPrep";
import feedFixture from "./fixtures/feed.json";
import { parseFeed } from "./feed";
import focusFixture from "./fixtures/quarterly-focus.json";
import pulseFixture from "./fixtures/pulse.json";
import { parseFocus, parsePulse } from "./quarterlyFocus";
import weekFixture from "./fixtures/week.json";
import { DEFAULT_WORK_HOURS, parseWeek, weeklyPractice } from "./week";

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

  it("week fixture matches week.schema.json and parseWeek accepts it", () => {
    const validate = ajv.compile(weekSchema);
    expect(validate(weekFixture), JSON.stringify(validate.errors)).toBe(true);
    const parsed = parseWeek(JSON.stringify(weekFixture));
    expect(parsed).not.toBeNull();
    expect(parsed?.period.start).toBe(weekFixture.period.start);
    expect(parsed?.plan?.status).toBe("confirmed");
    expect(parsed?.recap?.days).toHaveLength(5);
    expect(weeklyPractice(parsed)).toBe(weekFixture.plan.practice);
    expect(DEFAULT_WORK_HOURS).toEqual({ start: 9, end: 15, includeWeekend: false });
  });

  it("week.schema.json validates a minimal generic config without personal, coaches, or feeds", () => {
    const validate = ajv.compile(weekSchema);
    const { personal: _p, coaches: _c, feeds: _f, ...generic } = weekFixture;
    expect(validate(generic), JSON.stringify(validate.errors)).toBe(true);
    const parsed = parseWeek(JSON.stringify(generic));
    expect(parsed).not.toBeNull();
    expect(parsed?.personal).toBeUndefined();
    expect(parsed?.coaches).toBeUndefined();
    expect(parsed?.feeds).toBeUndefined();
  });

  it("week.schema.json rejects malformed week data", () => {
    const validate = ajv.compile(weekSchema);
    expect(validate({ ...weekFixture, plan: { ...weekFixture.plan, status: "shipped" } })).toBe(false);
    expect(validate({ ...weekFixture, recap: { ...weekFixture.recap, days: weekFixture.recap.days.slice(0, 2) } })).toBe(false);
    expect(validate({ ...weekFixture, coaches: [{ ...weekFixture.coaches[0], trend: "sideways" }] })).toBe(false);
    expect(validate({ ...weekFixture, workHours: { start: 25, end: 15 } })).toBe(false);
    expect(parseWeek("{not json")).toBeNull();
    expect(parseWeek(JSON.stringify({ version: 2 }))).toBeNull();
  });

  it("validate-data.mjs week accepts valid fixture and rejects malformed JSON", () => {
    const out = execFileSync("node", ["scripts/validate-data.mjs", "week", "--file", "src/widgets/fixtures/week.json"], {
      encoding: "utf8",
    });
    expect(out.trim()).toBe("ok");

    const dir = mkdtempSync(join(tmpdir(), "talos-week-validate-"));
    try {
      const badPath = join(dir, "bad-week.json");
      writeFileSync(badPath, JSON.stringify({ ...weekFixture, workHours: { start: 16, end: 9 } }));
      expect(() =>
        execFileSync("node", ["scripts/validate-data.mjs", "week", "--file", badPath], { encoding: "utf8", stdio: "pipe" }),
      ).toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
