import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { goalHealth, type FeedGoal } from "./feed";

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

function buildWorkGoal(evidence: object[], todoist: object[], history: object[]): FeedGoal {
  const dir = mkdtempSync(join(tmpdir(), "talos-effort-"));
  dirs.push(dir);
  const focus = {
    quarter: { start_date: "2026-10-01", end_date: "2026-12-31" },
    goals: [{ id: "quality", title: "Quality", projects: [{ id: "a", label: "A" }] }],
  };
  const pulse = { date: "2026-11-20", goals: [{ goalId: "quality", projects: [{ projectId: "a", evidence }], todoist }] };
  const focusPath = join(dir, "focus.json");
  const pulsePath = join(dir, "pulse.json");
  const historyPath = join(dir, "history.jsonl");
  const outPath = join(dir, "feed.json");
  writeFileSync(focusPath, JSON.stringify(focus));
  writeFileSync(pulsePath, JSON.stringify(pulse));
  writeFileSync(historyPath, history.map((r) => JSON.stringify(r)).join("\n"));
  const run = spawnSync(process.execPath, ["scripts/build-feed.mjs", "--pulse", pulsePath, "--focus", focusPath, "--out", outPath, "--history", historyPath], { encoding: "utf8" });
  expect(run.status, run.stderr + run.stdout).toBe(0);
  return JSON.parse(readFileSync(outPath, "utf8")).goals[0];
}

describe("scripts/build-feed.mjs", () => {
  it("counts a recent Todoist completion toward work goal health even outside visible activity", () => {
    const meeting = { date: "2026-10-28", source: "granola", text: "Kickoff", url: null };
    const task = { date: "2026-11-19", text: "Finished review", url: null };
    const current = buildWorkGoal([meeting], [task], []);
    const historical = buildWorkGoal([meeting], [], [{ ...task, source: "todoist", goalId: "quality", kind: "evidence" }]);
    for (const goal of [current, historical]) {
      expect(goal.activity.map((a) => a.type)).toEqual(["meeting"]);
      expect(goal.effortByWeek?.find((w) => w.week === "2026-11-16")?.bySource).toEqual({ todoist: 1 });
      expect(goalHealth(goal, new Date("2026-11-20T12:00:00"))).toBeNull();
      expect(goalHealth(goal, new Date("2026-12-05T12:00:00"))?.label).toBe("Quiet 16d");
    }
  });

  it("keeps weekly counts unchanged when replaying a legacy Obsidian record", () => {
    const note = { date: "2026-11-19", source: "vault", text: "Review", url: "obsidian://open?vault=Notes&file=Projects%2FPlan" };
    // The old ID was derived from vault + obsidian://open + date, without the query.
    const history = [{ ...note, kind: "evidence", goalId: "quality", projectId: "a", id: "c1c372ecb748" }];
    const before = buildWorkGoal([], [], history);
    const replay = buildWorkGoal([{ ...note, url: "obsidian://open?file=Projects%2FPlan&vault=Notes" }], [], history);
    expect(before.effortByWeek).toContainEqual({ week: "2026-11-16", count: 1, bySource: { vault: 1 } });
    expect(replay.effortByWeek).toEqual(before.effortByWeek);
  });

  it("scopes evidence seen per goal, namespaces cross-goal duplicate IDs, and passes through additive fields", () => {
    const dir = mkdtempSync(join(tmpdir(), "talos-build-feed-"));
    dirs.push(dir);
    const focusPath = join(dir, "quarterly-focus.json");
    const pulsePath = join(dir, "pulse.json");
    const outPath = join(dir, "feed.json");
    const historyPath = join(dir, "history.jsonl");

    const focus = {
      version: 1,
      generated_at: "2026-11-20T08:00:00Z",
      source: "plan/quarter.md",
      theme: { title: "One Thing Well", note: "year.md" },
      quarter: { name: "Q4 2026", start_date: "2026-10-01", end_date: "2026-12-31" },
      goals: [
        {
          id: "goal-alpha",
          title: "Goal Alpha",
          personal: false,
          projects: [
            { id: "proj-a1", label: "Proj A1", target: null, owner: "Sam", linear: [], linear_links: [], slack: [], docs: [], slite: [], success: "Done" },
            { id: "proj-a2", label: "Proj A2", target: null, owner: "Alex", linear: [], linear_links: [], slack: [], docs: [], slite: [], success: "Done" },
          ],
          success: [
            { text: "M1", done: true },
            { text: "M2", done: false },
          ],
        },
        {
          id: "goal-beta",
          title: "Goal Beta",
          personal: false,
          projects: [
            { id: "proj-b1", label: "Proj B1", target: null, owner: "Priya", linear: [], linear_links: [], slack: [], docs: [], slite: [], success: "Done" },
          ],
          success: [{ text: "B1", done: false }],
        },
      ],
    };

    const sharedMeeting = {
      date: "2026-11-19",
      source: "granola",
      title: "Cross-team sync",
      who: "Alex",
      health: null,
      text: "Aligned both goals on rollout date.",
      url: "https://docs.example.com/sync-1",
    };

    const pulse = {
      version: 1,
      date: "2026-11-20",
      generatedAt: "2026-11-20T09:00:00Z",
      quarterElapsed: 55,
      sourceIssues: ["Slack rate limited"],
      attention: [{ kind: "slow", goalId: "goal-beta", projectId: "proj-b1", text: "Slipped a week", url: null }],
      attentionOverflow: 0,
      goals: [
        {
          goalId: "goal-alpha",
          personal: false,
          verdict: "Moving well.",
          status: "moving",
          progress: null,
          successMet: { done: 1, total: 2 },
          milestones: { done: 1, total: 2 },
          counts: { moving: 2, slow: 0, stalled: 0, quiet: 0 },
          todoist: [],
          projects: [
            {
              projectId: "proj-a1",
              status: "moving",
              stallReason: null,
              summary: "On track.",
              steer: { date: "2026-11-18", text: "Keep scope tight." },
              linear: [{ slug: "a1", name: "A1", url: "https://linear.app/acme/project/a1", state: "In Progress", health: "onTrack", lead: "Sam", startDate: "2026-10-01", targetDate: "2026-12-15", lastUpdate: "2026-11-19", issues: { done: 4, total: 10 }, update: "Good." }],
              lastUpdate: { date: "2026-11-19", health: "onTrack", url: "https://linear.app/acme/project/a1" },
              progress: 40,
              progressBasis: "linear",
              progressReason: null,
              owner: null,
              targetDateDrift: 7,
              url: "https://linear.app/acme/project/a1",
              evidence: [sharedMeeting],
            },
            {
              projectId: "proj-a2",
              status: "moving",
              stallReason: null,
              summary: "Also moving.",
              steer: null,
              linear: [],
              lastUpdate: null,
              progress: null,
              progressBasis: null,
              progressReason: null,
              owner: null,
              url: null,
              // Duplicate within the SAME goal should still dedupe once.
              evidence: [sharedMeeting],
            },
          ],
        },
        {
          goalId: "goal-beta",
          personal: false,
          verdict: "Needs attention.",
          status: "slow",
          progress: null,
          successMet: { done: 0, total: 1 },
          milestones: { done: 0, total: 1 },
          counts: { moving: 0, slow: 1, stalled: 0, quiet: 0 },
          todoist: [],
          projects: [
            {
              projectId: "proj-b1",
              status: "slow",
              stallReason: null,
              summary: "Behind.",
              steer: null,
              linear: [],
              lastUpdate: null,
              progress: null,
              progressBasis: null,
              progressReason: null,
              owner: "Jordan",
              url: null,
              // Same meeting in a DIFFERENT goal must be preserved with namespaced ID!
              evidence: [sharedMeeting],
            },
          ],
        },
      ],
    };

    writeFileSync(focusPath, JSON.stringify(focus));
    writeFileSync(pulsePath, JSON.stringify(pulse));
    writeFileSync(
      historyPath,
      `${JSON.stringify({ kind: "evidence", id: "h1", date: "2026-10-08", goalId: "goal-alpha", projectId: "proj-a1", source: "linear", text: "Kickoff", url: null, theme: false })}\n`,
    );

    const run = spawnSync(process.execPath, ["scripts/build-feed.mjs", "--pulse", pulsePath, "--focus", focusPath, "--out", outPath, "--history", historyPath], {
      encoding: "utf8",
    });
    expect(run.status, run.stderr + run.stdout).toBe(0);

    const feed = JSON.parse(readFileSync(outPath, "utf8"));
    expect(feed.quarterElapsed).toBe(55);
    expect(feed.sourceIssues).toEqual(["Slack rate limited"]);
    expect(feed.attention).toHaveLength(1);

    const [alpha, beta] = feed.goals;
    // Within goal-alpha, the duplicate across proj-a1 & proj-a2 collapsed to 1 item.
    expect(alpha.activity).toHaveLength(1);
    // In goal-beta, the shared meeting is preserved and namespaced `<goal-slug>-<id>`.
    expect(beta.activity).toHaveLength(1);
    expect(beta.activity[0].id).toBe(`goal-beta-${alpha.activity[0].id}`);
    expect(alpha.activity[0].id).not.toBe(beta.activity[0].id);

    // Additive per-goal and per-project fields pass through.
    expect(alpha.milestones).toEqual({ done: 1, total: 2 });
    expect(alpha.effortByWeek?.length).toBeGreaterThan(0);
    expect(alpha.projects[0].steer).toEqual({ date: "2026-11-18", text: "Keep scope tight." });
    expect(alpha.projects[0].owner).toBe("Sam");
    expect(alpha.projects[0].targetDateDrift).toBe(7);
    expect(alpha.projects[0].issues).toEqual({ done: 4, total: 10 });
    expect(beta.projects[0].owner).toBe("Jordan");
  });

  it("suppresses legacy steps/unverified percentages and keeps distinct Obsidian notes separate", () => {
    const dir = mkdtempSync(join(tmpdir(), "talos-build-feed-obs-"));
    dirs.push(dir);
    const focusPath = join(dir, "quarterly-focus.json");
    const pulsePath = join(dir, "pulse.json");
    const outPath = join(dir, "feed.json");
    const historyPath = join(dir, "history.jsonl");

    const focus = {
      version: 1,
      generated_at: "2026-11-20T08:00:00Z",
      source: "plan/quarter.md",
      theme: { title: "One Thing Well", note: "year.md" },
      quarter: { name: "Q4 2026", start_date: "2026-10-01", end_date: "2026-12-31" },
      goals: [
        {
          id: "work-goal",
          title: "Work Goal",
          personal: false,
          projects: [
            { id: "legacy-steps", label: "Legacy Steps", target: null, owner: "Sam", linear: [], linear_links: [], slack: [], docs: [], slite: [], success: "Done" },
            { id: "fake-linear", label: "Fake Linear", target: null, owner: "Alex", linear: [], linear_links: [], slack: [], docs: [], slite: [], success: "Done" },
          ],
          success: [{ text: "M1", done: false }],
        },
        {
          id: "personal-goal",
          title: "Personal Goal",
          personal: true,
          projects: [
            { id: "journal-proj", label: "Journal", target: null, owner: null, linear: [], linear_links: [], slack: [], docs: [], slite: [], success: null },
          ],
          success: [],
        },
      ],
    };

    const pulse = {
      version: 1,
      date: "2026-11-20",
      generatedAt: "2026-11-20T09:00:00Z",
      quarterElapsed: 55,
      sourceIssues: [],
      attention: [],
      attentionOverflow: 0,
      goals: [
        {
          goalId: "work-goal",
          personal: false,
          verdict: "Steady.",
          status: "moving",
          progress: 57, // legacy estimated average must be stripped
          successMet: { done: 0, total: 1 },
          counts: { moving: 2, slow: 0, stalled: 0, quiet: 0 },
          todoist: [],
          projects: [
            {
              projectId: "legacy-steps",
              status: "moving",
              stallReason: null,
              summary: "Legacy.",
              steer: null,
              linear: [],
              lastUpdate: null,
              progress: 25,
              progressBasis: "steps",
              progressReason: "AI guess",
              owner: null,
              url: null,
              evidence: [],
            },
            {
              projectId: "fake-linear",
              status: "moving",
              stallReason: null,
              summary: "Unverified linear.",
              steer: null,
              linear: [],
              lastUpdate: null,
              progress: 89,
              progressBasis: "linear",
              progressReason: "no issues",
              owner: null,
              url: null,
              evidence: [],
            },
          ],
        },
        {
          goalId: "personal-goal",
          personal: true,
          verdict: null,
          status: null,
          progress: null,
          successMet: null,
          counts: null,
          todoist: [],
          projects: [
            {
              projectId: "journal-proj",
              status: null,
              stallReason: null,
              summary: "Two notes.",
              steer: null,
              linear: [],
              lastUpdate: null,
              progress: null,
              progressBasis: null,
              progressReason: null,
              owner: null,
              url: null,
              evidence: [
                { date: "2026-11-19", source: "vault", text: "First note", url: "obsidian://open?vault=Notes&file=Daily%2F2026-11-19" },
                { date: "2026-11-19", source: "vault", text: "Second note", url: "obsidian://open?vault=Notes&file=Projects%2FPlan" },
              ],
            },
          ],
        },
      ],
    };

    writeFileSync(focusPath, JSON.stringify(focus));
    writeFileSync(pulsePath, JSON.stringify(pulse));
    writeFileSync(historyPath, "");

    const run = spawnSync(process.execPath, ["scripts/build-feed.mjs", "--pulse", pulsePath, "--focus", focusPath, "--out", outPath, "--history", historyPath], {
      encoding: "utf8",
    });
    expect(run.status, run.stderr + run.stdout).toBe(0);

    const feed = JSON.parse(readFileSync(outPath, "utf8"));
    const [work, personal] = feed.goals;
    expect(work.progress).toBeNull();
    expect(work.projects[0].progress).toBeNull();
    expect(work.projects[1].progress).toBeNull();

    // Two distinct Obsidian notes on the same date produce 2 distinct activity items and count as 2 actions.
    expect(personal.activity).toHaveLength(2);
    expect(personal.activity[0].id).not.toBe(personal.activity[1].id);
    const nov16Week = personal.effortByWeek?.find((w: { week: string }) => w.week === "2026-11-16");
    expect(nov16Week?.count).toBe(2);
  });
});
