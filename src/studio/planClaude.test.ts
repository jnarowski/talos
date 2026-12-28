import { describe, expect, it } from "vitest";
import weekFixture from "../widgets/fixtures/week.json";
import type { QuarterlyFocus } from "../widgets/quarterlyFocus";
import type { WeekData } from "../widgets/week";
import { type ContextOptions, planContext, readAnswer, withSuccess } from "./planClaude";
import { type Selection, findTargets } from "./queue";
import { reviewNote, trackBatch } from "./review";
import { MON, OLD, TODAY, TUE, WED, context, event, minutes, task } from "./testing";
import { planTasks } from "./weekPlan";

const LABELS = ["quick", "deep work"];
const ctx = context(
  [
    task("in", { project_id: "in", description: "Long story" }),
    task("late", { due: { date: "2026-12-10" }, added_at: OLD, priority: 4, note_count: 2 }),
    task("goal", { project_id: "qf", section_id: "ship", duration: minutes(60) }),
    task("link", { content: "Read [the brief](https://example.com)" }),
    task("later", { labels: ["Someday"] }),
    task("bot", { project_id: "agent" }),
  ],
  {
    events: [event("Standup", MON, "09:00", "10:00"), event("Holiday", TUE, "00:00", "23:59", { allDay: true })],
    comments: { late: [{ id: "1", content: "Finish before January", posted_at: "2026-12-20T00:00:00Z" }, { id: "2", content: reviewNote("left as it is."), posted_at: "2026-12-21T00:00:00Z" }] },
  },
);
const tasks = planTasks(ctx.data);

describe("readAnswer", () => {
  const answer = (value: unknown, past: string[] = []) => readAnswer(`\`\`\`talos-plan-patch\n${JSON.stringify(value)}\n\`\`\``, ctx, tasks, MON, LABELS, past);
  const read = (proposals: unknown) => answer({ proposals })?.proposals ?? null;
  it("turns ids into places and P1 into Todoist's 4", () => {
    expect(read([{ id: "in", place: "admin", priority: 1, minutes: 45, labels: ["Quick"], title: "Tell it", day: MON, deadline: "2027-03-01", why: "Due soon." }, { id: "late", day: null, remove: "done" }, { id: "goal" }])).toEqual({
      in: { place: { projectId: "work", sectionId: "admin" }, priority: 4, minutes: 45, labels: ["quick"], title: "Tell it", day: MON, deadline: "2027-03-01", why: "Due soon." },
      late: { day: null, remove: "done" },
      goal: {},
    });
  });
  it("drops what can't be done, and keeps the rest", () => {
    const bad = [
      { id: "zzz", day: MON },
      { id: "bot", day: MON },
      { id: "in", place: "agent", priority: 7, minutes: 900, labels: ["made up"], title: " ", day: "soon", remove: "burn", duplicateOf: "in", why: "" },
      { id: "late", place: "in", day: "2026-12-25", deadline: "2026-12-25", minutes: 30 },
      { id: "goal", day: TUE, deadline: "2027-13-01" },
      { id: "link", title: "Read it", day: "2027-01-20" },
      null,
    ];
    expect(read(bad)).toEqual({ in: {}, late: { minutes: 30 }, goal: {}, link: {} });
    expect(read([{ id: "goal", day: WED, duplicateOf: "in" }])).toEqual({ goal: { day: WED, duplicateOf: "in" } });
  });
  it("reads up to three new tasks for your goals, and files them there", () => {
    const ideas = [
      { goal: "ship", title: "Ask Ana to test it", minutes: 15, day: MON, place: "nowhere", why: "Nobody has." },
      { goal: "ship", title: "Write the notes", place: "admin", priority: 2, day: TUE, remove: "done" },
      { goal: "made up", title: "Learn Rust" },
      { goal: "ship", title: "task GOAL" },
      { goal: "ship", title: "Hire a band" },
      { goal: "ship", title: "ask Ana to test it!" },
      null,
      { goal: "ship", title: "Pick a date" },
      { goal: "ship", title: "One too many" },
    ];
    const found = answer({ proposals: [], ideas }, ["Hire a band"])!.ideas;
    expect(found.map(({ id: _, ...idea }) => idea)).toEqual([
      { goalId: "ship", title: "Ask Ana to test it", minutes: 15, day: MON, place: { projectId: "qf", sectionId: "ship" }, why: "Nobody has." },
      { goalId: "ship", title: "Write the notes", place: { projectId: "work", sectionId: "admin" }, priority: 3 },
      { goalId: "ship", title: "Pick a date", place: { projectId: "qf", sectionId: "ship" } },
    ]);
    expect(new Set(found.map((i) => i.id)).size).toBe(3);
    expect(answer({ proposals: [] })!.ideas).toEqual([]);
  });
  it("is nothing when there's no readable answer", () => {
    expect(readAnswer("I can't.", ctx, tasks, MON, LABELS, [])).toBeNull();
    expect(readAnswer("```talos-plan-patch\n{oops\n```", ctx, tasks, MON, LABELS, [])).toBeNull();
    expect(read({})).toBeNull();
  });
});

describe("planContext", () => {
  const week = { ...weekFixture, personal: { planningNote: "SECRET NOTE" } } as unknown as WeekData;
  const selection: Selection = { monday: MON, proposals: {}, reviews: { reviewed: {}, parked: {}, ignored: [], apart: [], ideas: [], batch: null }, settled: new Set(), asked: new Set() };
  const first = findTargets(ctx, tasks, selection);
  const targets = findTargets(ctx, tasks, { ...selection, reviews: trackBatch(selection.reviews, { monday: MON, today: TODAY, ...first, pairs: [], settledPairs: [] }) });
  const build = (extra: Partial<ContextOptions> = {}) =>
    planContext(ctx, tasks, week, { monday: MON, personalHidden: true, labels: LABELS, targets, asked: new Set(["in", "late", "goal"]), focus: null, rejected: [], wantsIdeas: false, pastIdeas: [], calendarError: null, ...extra });
  it("says what to propose for, with what's known about it", () => {
    const text = build();
    expect(text).toContain(`Monday ${MON}: open 10:00-15:00`);
    expect(text).toContain(`Tuesday ${TUE}: closed`);
    expect(text).toMatch(/## Propose: inbox\n- \[in\] Task in · .*\n {2}description: Long story/);
    expect(text).toMatch(/## Propose: tidy up\n- \[late\] Task late · Work · due 2026-12-10 \(16 days late\) · added 2026-06-01 · p1\n {2}note 2026-12-20: Finish before January\n {2}note 2026-12-21: Reviewed: left as it is\.\n {2}problem: late for over a week, needs an estimate and a deadline/);
    expect(text).toMatch(/## Propose: this week.*\n- \[goal\] Task goal · goal ship · Quarterly Focus \/ Ship · 60m/);
    expect(text).toContain("## Other open tasks\n- [link]");
    expect(text).toContain("- [admin] Work / Admin");
    expect(text).not.toMatch(/Task later|Task bot|\[agent\]|\[in\] Inbox/);
  });
  it("says what's missing and what you turned down", () => {
    const text = build({ calendarError: "no access", rejected: ["Task x"] });
    expect(text).toContain("open time is unknown: no access");
    expect(text).toContain(`Monday ${MON}: open time unknown`);
    expect(text).toContain("don't propose it again\n- Task x");
  });
  it("passes on what last week's recap said to practice, and only that week", () => {
    const recapped = { ...week, period: { ...week.period, start: "2026-12-21" }, plan: { ...week.plan, practice: "" }, recap: { ...week.recap, practice: "Stop at five" } } as WeekData;
    const ask = (monday: string) => planContext(ctx, tasks, recapped, { monday, personalHidden: true, labels: [], targets, asked: new Set(), focus: null, rejected: [], wantsIdeas: false, pastIdeas: [], calendarError: null });
    expect(ask(MON)).toContain("Practice: Stop at five");
    expect(ask("2027-01-04")).not.toContain("Practice:");
  });
  it("asks for new tasks only when wanted, with what you know about already", () => {
    expect(build()).not.toContain("Suggest new tasks");
    const text = build({ wantsIdeas: true, pastIdeas: ["Hire a band"] });
    expect(text).toMatch(/## Suggest new tasks[^]*Task later[^]*don't suggest them again\n- Hire a band/);
    expect(text).not.toMatch(/already known[^]*Task goal/);
  });
  it("leaves out Personal Context when it's hidden", () => {
    expect(build()).not.toContain("SECRET NOTE");
    expect(build({ personalHidden: false })).toContain("SECRET NOTE");
  });
  it("tells Claude what a goal means", () => {
    const focus = {
      quarter: { name: "Q4", start_date: "2026-10-01", end_date: "2026-12-20" },
      goals: [{ id: "ship", title: "Ship", projects: [{ label: "Beta", success: "20 people use it" }], success: [{ text: "Launch", done: false }, { text: "Hire", done: true }] }],
    } as unknown as QuarterlyFocus;
    const goals = withSuccess(ctx.data.goals, focus);
    expect(goals[0].success).toEqual(["Launch", "Beta: 20 people use it"]);
    const text = planContext({ ...ctx, data: { ...ctx.data, goals } }, tasks, week, { monday: MON, personalHidden: true, labels: [], targets, asked: new Set(), focus, rejected: [], wantsIdeas: false, pastIdeas: [], calendarError: null });
    expect(text).toContain("success: Launch");
    expect(text).toContain("a quarter that ended on 2026-12-20");
  });
});
