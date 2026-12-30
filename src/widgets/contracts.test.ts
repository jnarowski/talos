import { execFileSync, spawnSync } from "node:child_process";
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
import knowledgeSchema from "../../contracts/knowledge.schema.json";
import knowledgeFixture from "./fixtures/knowledge.json";
import { parseKnowledgeFeed } from "./knowledge";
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

  it("week.schema.json and parseWeek agree on what Recap adds", () => {
    const validate = ajv.compile(weekSchema);
    const [goal] = weekFixture.goals;
    const withRecap = (recap: object) => ({
      ...weekFixture,
      recap: { ...weekFixture.recap, ...recap },
      personal: { insight: { title: "Runs help", detail: "On 9 of 12 run days." } },
    });
    const suggestion = { title: "Read", goalId: goal.id, minutes: 30 };
    const cases: [object, boolean][] = [
      [withRecap({ patterns: [{ title: "Mornings", detail: "4 of 5." }], suggestion }), true],
      [withRecap({ suggestion: null }), true],
      [withRecap({ patterns: [{ detail: "4 of 5." }] }), false],
      [withRecap({ suggestion: { ...suggestion, minutes: 0 } }), false],
    ];
    for (const [data, ok] of cases) {
      expect(validate(data), JSON.stringify(data)).toBe(ok);
      expect(parseWeek(JSON.stringify(data)) !== null).toBe(ok);
    }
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

  it("week.schema.json allows 5 or 7 recap days when includeWeekend is true, and valid leap dates", () => {
    const validate = ajv.compile(weekSchema);
    const withWeekend5 = {
      ...weekFixture,
      workHours: { start: 9, end: 15, includeWeekend: true },
    };
    expect(validate(withWeekend5), JSON.stringify(validate.errors)).toBe(true);
    expect(parseWeek(JSON.stringify(withWeekend5))).not.toBeNull();

    const withWeekend7 = {
      ...weekFixture,
      period: { start: "2024-02-26", end: "2024-03-03", label: "Feb 26 – Mar 3, 2024", week: "2024-W09" },
      updatedAt: "2024-02-29T16:45:00-07:00",
      workHours: { start: 9, end: 15, includeWeekend: true },
      recap: {
        ...weekFixture.recap,
        days: [
          ...weekFixture.recap.days.slice(0, 3),
          { date: "2024-02-29", weekday: "Thu", summary: "Leap day sprint wrap-up." },
          weekFixture.recap.days[4],
          { date: "2024-03-02", weekday: "Sat", summary: "Morning run and errands." },
          { date: "2024-03-03", weekday: "Sun", summary: "Rest and light prep." },
        ],
      },
    };
    expect(validate(withWeekend7), JSON.stringify(validate.errors)).toBe(true);
    expect(parseWeek(JSON.stringify(withWeekend7))).not.toBeNull();
  });

  it.each([
    { label: "omitted", confirmedAt: undefined, valid: true },
    { label: "null", confirmedAt: null, valid: true },
    { label: "empty", confirmedAt: "", valid: false },
    { label: "invalid", confirmedAt: "not-a-timestamp", valid: false },
    { label: "valid", confirmedAt: "2026-11-16T15:40:00Z", valid: true },
  ])("validate-data.mjs week and parseWeek agree on $label plan.confirmedAt", ({ confirmedAt, valid }) => {
    const serialized = JSON.stringify({ ...weekFixture, plan: { ...weekFixture.plan, confirmedAt } });
    expect(parseWeek(serialized) !== null).toBe(valid);

    const dir = mkdtempSync(join(tmpdir(), "talos-week-validate-"));
    try {
      const file = join(dir, "week.json");
      writeFileSync(file, serialized);
      const result = spawnSync("node", ["scripts/validate-data.mjs", "week", "--file", file], { encoding: "utf8" });
      expect(result.status, result.stderr).toBe(valid ? 0 : 1);
      expect(result.stdout.trim()).toBe(valid ? "ok" : "week: /plan/confirmedAt is not a datetime");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("validate-data.mjs week and parseWeek reject the same malformed weekly records", () => {
    const okOut = execFileSync("node", ["scripts/validate-data.mjs", "week", "--file", "src/widgets/fixtures/week.json"], {
      encoding: "utf8",
    });
    expect(okOut.trim()).toBe("ok");

    const { capacity: _cap, ...planWithoutCapacity } = weekFixture.plan;
    const { meeting: _mtg, ...incompleteBySource } = weekFixture.goals[0].weeks[0].bySource;
    const { lede: _lede, ...recapWithoutLede } = weekFixture.recap;

    const invalidCases: Array<[string, unknown]> = [
      ["missing plan.capacity", { ...weekFixture, plan: planWithoutCapacity }],
      ["negative protectedTime minutes", { ...weekFixture, protectedTime: { title: "T", weeks: [{ week: "2026-W47", morning: -1, evening: 0, sunday: 0 }] } }],
      ["empty protectedTime.weeks", { ...weekFixture, protectedTime: { title: "T", weeks: [] } }],
      ["null plan.capacity", { ...weekFixture, plan: { ...weekFixture.plan, capacity: null } }],
      [
        "incomplete bySource counters (missing meeting)",
        {
          ...weekFixture,
          goals: [
            {
              ...weekFixture.goals[0],
              weeks: [{ ...weekFixture.goals[0].weeks[0], bySource: incompleteBySource }],
            },
          ],
        },
      ],
      [
        "7 recap days when includeWeekend is false",
        {
          ...weekFixture,
          workHours: { start: 9, end: 15, includeWeekend: false },
          recap: {
            ...weekFixture.recap,
            days: [
              ...weekFixture.recap.days,
              { date: "2026-11-21", weekday: "Sat", summary: "Sat" },
              { date: "2026-11-22", weekday: "Sun", summary: "Sun" },
            ],
          },
        },
      ],
      [
        "7 recap days when workHours is omitted",
        {
          ...weekFixture,
          workHours: undefined,
          recap: {
            ...weekFixture.recap,
            days: [
              ...weekFixture.recap.days,
              { date: "2026-11-21", weekday: "Sat", summary: "Sat" },
              { date: "2026-11-22", weekday: "Sun", summary: "Sun" },
            ],
          },
        },
      ],
      [
        "6 recap days when includeWeekend is true",
        {
          ...weekFixture,
          workHours: { start: 9, end: 15, includeWeekend: true },
          recap: {
            ...weekFixture.recap,
            days: [...weekFixture.recap.days, { date: "2026-11-21", weekday: "Sat", summary: "Sat" }],
          },
        },
      ],
      ["empty recap object missing required fields", { ...weekFixture, recap: {} }],
      ["recap missing lede", { ...weekFixture, recap: recapWithoutLede }],
      ["numeric plan.practice", { ...weekFixture, plan: { ...weekFixture.plan, practice: 42 } }],
      ["numeric recap.practice", { ...weekFixture, recap: { ...weekFixture.recap, practice: 99 } }],
      ["invalid plan.status", { ...weekFixture, plan: { ...weekFixture.plan, status: "shipped" } }],
      ["invalid coach trend", { ...weekFixture, coaches: [{ ...weekFixture.coaches[0], trend: "sideways" }] }],
      ["coach hits > chances", { ...weekFixture, coaches: [{ ...weekFixture.coaches[0], hits: 6, chances: 5 }] }],
      ["coach level over 10", { ...weekFixture, coaches: [{ ...weekFixture.coaches[0], level: { score: 11 } }] }],
      ["coach history with an impossible score", { ...weekFixture, coaches: [{ ...weekFixture.coaches[0], history: [{ week: "2026-W47", measures: [{ label: "x", hits: 3, chances: 2 }] }] }] }],
      ["numeric goal summary", { ...weekFixture, goals: [{ ...weekFixture.goals[0], weeks: [{ ...weekFixture.goals[0].weeks[0], summary: 3 }] }] }],
      ["workHours start >= end", { ...weekFixture, workHours: { start: 16, end: 9 } }],
      ["impossible calendar date 2026-02-30 in period.start", { ...weekFixture, period: { ...weekFixture.period, start: "2026-02-30" } }],
      [
        "impossible calendar date 2026-04-31 in recap.days",
        {
          ...weekFixture,
          recap: {
            ...weekFixture.recap,
            days: [{ ...weekFixture.recap.days[0], date: "2026-04-31" }, ...weekFixture.recap.days.slice(1)],
          },
        },
      ],
      ["impossible non-leap date 2025-02-29 in updatedAt", { ...weekFixture, updatedAt: "2025-02-29T10:00:00Z" }],
      ["empty feed item date", { ...weekFixture, feeds: [{ ...weekFixture.feeds[0], items: [{ title: "Event", date: "" }] }] }],
      ["empty personal shift date", { ...weekFixture, personal: { ...weekFixture.personal, shifts: [{ text: "Shift", date: "" }] } }],
      [
        "focus block end <= start",
        {
          ...weekFixture,
          plan: {
            ...weekFixture.plan,
            focusBlocks: [{ ...weekFixture.plan.focusBlocks[0], start: "11:00", end: "10:00" }],
          },
        },
      ],
    ];

    const dir = mkdtempSync(join(tmpdir(), "talos-week-validate-"));
    try {
      for (const [idx, [label, payload]] of invalidCases.entries()) {
        const serialized = JSON.stringify(payload);
        expect(parseWeek(serialized), `parseWeek should reject: ${label}`).toBeNull();
        const badPath = join(dir, `bad-${idx}.json`);
        writeFileSync(badPath, serialized);
        expect(
          () => execFileSync("node", ["scripts/validate-data.mjs", "week", "--file", badPath], { encoding: "utf8", stdio: "pipe" }),
          `validate-data.mjs should reject: ${label}`,
        ).toThrow();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }

    expect(parseWeek("{not json")).toBeNull();
    expect(parseWeek(JSON.stringify({ version: 2 }))).toBeNull();
  });

  it("knowledge fixture matches knowledge.schema.json and parseKnowledgeFeed agrees with validate-data.mjs", () => {
    const validate = ajv.compile(knowledgeSchema);
    expect(validate(knowledgeFixture), JSON.stringify(validate.errors)).toBe(true);
    const parsed = parseKnowledgeFeed(JSON.stringify(knowledgeFixture));
    expect(parsed).not.toBeNull();
    expect(parsed?.snippets).toHaveLength(knowledgeFixture.snippets.length);

    const okOut = execFileSync("node", ["scripts/validate-data.mjs", "knowledge", "--file", "src/widgets/fixtures/knowledge.json"], {
      encoding: "utf8",
    });
    expect(okOut.trim()).toBe("ok");

    const invalidCases: Array<[string, unknown]> = [
      ["bad version", { ...knowledgeFixture, version: 2 }],
      ["duplicate snippet id", { ...knowledgeFixture, snippets: [knowledgeFixture.snippets[0], knowledgeFixture.snippets[0]] }],
      ["empty snippet body", { ...knowledgeFixture, snippets: [{ id: "empty", body: "" }] }],
      ["invalid updatedAt", { ...knowledgeFixture, updatedAt: "not-a-timestamp" }],
    ];

    const dir = mkdtempSync(join(tmpdir(), "talos-knowledge-validate-"));
    try {
      for (const [idx, [label, payload]] of invalidCases.entries()) {
        const serialized = JSON.stringify(payload);
        expect(parseKnowledgeFeed(serialized), `parseKnowledgeFeed should reject: ${label}`).toBeNull();
        const badPath = join(dir, `bad-${idx}.json`);
        writeFileSync(badPath, serialized);
        expect(
          () => execFileSync("node", ["scripts/validate-data.mjs", "knowledge", "--file", badPath], { encoding: "utf8", stdio: "pipe" }),
          `validate-data.mjs should reject: ${label}`,
        ).toThrow();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
