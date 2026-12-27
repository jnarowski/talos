import { describe, expect, it } from "vitest";
import weekFixture from "../widgets/fixtures/week.json";
import type { Task } from "../widgets/todoist";
import type { WeekData } from "../widgets/week";
import { applyPatch, planContext, readPatches, showReply } from "./planClaude";
import { type PlanContext, emptyDraft, planTasks, setMinutes } from "./weekPlan";

const MON = "2026-12-28";
const task = (id: string, extra: Partial<Task> = {}): Task => ({ id, content: `Task ${id}`, priority: 1, due: null, labels: [], ...extra });
const event = { id: "e", title: "Standup", start: new Date(`${MON}T09:00`).getTime(), end: new Date(`${MON}T10:00`).getTime(), allDay: false, calendar: "Work", color: "", optional: false };
const ctx: PlanContext = {
  data: {
    tasks: [task("a", { duration: { amount: 60, unit: "minute" } }), task("b", { description: "Long story" }), task("s", { labels: ["suggested"] }), task("later", { labels: ["Someday"] })],
    projects: [], sections: [], events: [event], goals: [{ id: "ship", title: "Ship" }],
    comments: { b: [{ id: "c", content: "Finish before January", posted_at: "2026-12-20T00:00:00Z" }] },
  },
  hours: { start: 9, end: 15, includeWeekend: false },
  now: new Date("2026-12-26T10:00"),
};
const reply = (patch: unknown) => `Here you go.\n\n\`\`\`talos-plan-patch\n${JSON.stringify(patch)}\n\`\`\``;
const find = (draft: ReturnType<typeof emptyDraft>, id: string) => planTasks(ctx.data, draft).find((t) => t.id === id)!;

describe("applyPatch", () => {
  it("places tasks, falling back to a free slot when the time is taken", () => {
    const { draft, changed, skipped } = applyPatch(emptyDraft(), ctx, { tasks: [{ id: "b", day: MON, start: "09:30", minutes: 45, goal: "ship", why: "Due soon" }, { id: "a", day: "any" }] }, MON);
    expect([changed, skipped]).toEqual([2, []]);
    expect(find(draft, "b")).toMatchObject({ place: { day: MON, start: 600 }, minutes: 45, guessed: true, goalId: "ship", why: "Due soon" });
    expect(find(draft, "a").place).toEqual({ day: null, start: null, picked: true });
  });
  it("keeps your own times unless you agreed to a new one", () => {
    expect(find(applyPatch(emptyDraft(), ctx, { tasks: [{ id: "a", minutes: 30 }] }, MON).draft, "a").minutes).toBe(60);
    expect(find(applyPatch(setMinutes(emptyDraft(), ctx, "b", 20), ctx, { tasks: [{ id: "b", minutes: 30 }] }, MON).draft, "b").minutes).toBe(20);
    expect(find(applyPatch(emptyDraft(), ctx, { tasks: [{ id: "a", minutes: 30, agreed: true }] }, MON).draft, "a")).toMatchObject({ minutes: 30, guessed: false });
  });
  it("skips what it can't do and applies the rest", () => {
    const { draft, skipped } = applyPatch(emptyDraft(), ctx, { tasks: [{ id: "zzz", day: MON }, { id: "a", day: "2026-12-01" }, { id: "b", day: MON }] }, MON);
    expect(skipped).toEqual(["unknown task zzz", "Task a: not a day in this plan"]);
    expect(find(draft, "b").place.day).toBe(MON);
  });
  it("turns a planned suggestion into a new task, and puts a new task on any day unless it has one", () => {
    const { draft } = applyPatch(emptyDraft(), ctx, { tasks: [{ id: "s", day: MON }], newTasks: [{ title: "Call Sam", goal: "ship", minutes: 15 }] }, MON);
    expect(Object.values(draft.added)).toMatchObject([{ title: "Task s", suggestion: { id: "s" } }, { title: "Call Sam", goalId: "ship" }]);
    expect(planTasks(ctx.data, draft).find((t) => t.title === "Call Sam")!.place).toEqual({ day: null, start: null, picked: true });
  });
});

describe("replies", () => {
  it("shows the summary in place of the JSON", () => {
    const text = reply({ summary: "Moved one task." });
    expect(readPatches(text)).toHaveLength(1);
    expect(showReply(text, ["x"])).toBe("Here you go.\n\n> **Plan updated.** Moved one task.\n>\n> Skipped: x");
  });
  it("says so when the JSON is broken", () => {
    const text = "```talos-plan-patch\n{oops\n```";
    expect(readPatches(text)).toEqual([]);
    expect(showReply(text)).toContain("couldn’t be read");
  });
});

describe("planContext", () => {
  const week = { ...weekFixture, personal: { planningNote: "SECRET NOTE" } } as unknown as WeekData;
  const build = (personalHidden: boolean) => planContext(ctx, emptyDraft(), week, { monday: MON, includeWeekend: false, personalHidden, labels: ["quick"], waiting: [find(emptyDraft(), "b")], problems: ["The calendar didn't load"] });
  it("gives Claude open time, notes, agreed times and what's missing", () => {
    const text = build(true);
    expect(text).toContain(`Monday ${MON}: open 10:00-15:00`);
    expect(text).toContain("note 2026-12-20: Finish before January");
    expect(text).toContain("60m (agreed)");
    expect(text).toContain("The calendar didn't load");
    expect(text).not.toContain("Task later");
  });
  it("leaves out Personal Context when it's hidden", () => {
    expect(build(true)).not.toContain("SECRET NOTE");
    expect(build(false)).toContain("SECRET NOTE");
  });
});
