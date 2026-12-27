import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SyncCommand, Task } from "../widgets/todoist";
import { savePlan } from "./savePlan";
import { accept, resolve, setEdit } from "./tidy";
import { type PlanContext, type PlanDraft, addNew, emptyDraft, moveToNextWeek, planAnyDay, planOnDay, planTasks, setMinutes, unplan } from "./weekPlan";

const MON = "2026-12-28";
let server: Task[] = [];
let sent: SyncCommand[] = [];
let failId: string | null = null;
let badDate = false;

vi.mock("../sdk/http", () => ({
  httpText: vi.fn(),
  httpJson: async (url: string, init?: { body?: string }) => {
    if (url.includes("ids=")) return { results: server };
    const commands = JSON.parse(new URLSearchParams(init!.body).get("commands")!) as SyncCommand[];
    sent.push(...commands);
    return { sync_status: Object.fromEntries(commands.map((c) => [c.uuid, (c.args.id ?? c.temp_id) === failId || (badDate && (c.args.due as { string?: string } | null)?.string) ? { error: "Nope" } : "ok"])) };
  },
}));

const task = (id: string, extra: Partial<Task> = {}): Task => ({ id, content: `Task ${id}`, priority: 1, due: null, labels: [], project_id: "p", ...extra });
const context = (tasks: Task[]): PlanContext => {
  server = tasks;
  return {
    data: { tasks, projects: [{ id: "qf", name: "Quarterly Focus" }], sections: [{ id: "s1", project_id: "qf", name: "Ship" }], comments: {}, events: [], goals: [{ id: "ship", title: "Ship" }] },
    hours: { start: 9, end: 15, includeWeekend: false },
    now: new Date("2026-12-26T10:00"),
  };
};
const updates = () => sent.map((c) => c.args);

beforeEach(() => {
  sent = [];
  failId = null;
  badDate = false;
});

describe("savePlan", () => {
  it("writes the day, time, estimate and label, keeping other labels", async () => {
    const ctx = context([task("a", { labels: ["quick"] })]);
    const draft = setMinutes(planOnDay(emptyDraft(), ctx, "a", MON), ctx, "a", 45);
    const result = await savePlan(ctx.data, draft, MON);
    expect(updates()).toEqual([{ id: "a", due: { date: `${MON}T09:00:00` }, labels: ["quick", "this-week"], duration: { amount: 45, unit: "minute" } }]);
    expect(result).toMatchObject({ saved: 1, failed: [], draft: { places: {}, minutes: {} } });
  });

  it("saves only the estimate for a task you haven't planned", async () => {
    const ctx = context([task("a", { due: { date: "2027-01-20" } })]);
    await savePlan(ctx.data, setMinutes(emptyDraft(), ctx, "a", 90), MON);
    expect(updates()).toEqual([{ id: "a", duration: { amount: 90, unit: "minute" } }]);
  });

  it("keeps a real due date as the deadline when planned earlier or taken out", async () => {
    const ctx = context([task("early", { due: { date: "2026-12-31" } }), task("out", { due: { date: "2026-12-30" } }), task("has", { due: { date: "2026-12-31" }, deadline: { date: "2027-01-02" } })]);
    let draft = planOnDay(emptyDraft(), ctx, "early", MON);
    draft = planOnDay(draft, ctx, "has", MON);
    draft = unplan(draft, "out", ctx.data.tasks[1], MON);
    await savePlan(ctx.data, draft, MON);
    expect(updates().filter((a) => a.deadline)).toEqual([{ id: "early", deadline: { date: "2026-12-31" } }, { id: "out", deadline: { date: "2026-12-30" } }]);
    expect(updates().find((a) => a.id === "out" && "due" in a)).toEqual({ id: "out", due: null });
  });

  it("moves one occurrence of a recurring task, without the label", async () => {
    const ctx = context([task("a", { due: { date: "2026-12-29T08:00:00", is_recurring: true, string: "every tue 8am" } })]);
    await savePlan(ctx.data, planOnDay(emptyDraft(), ctx, "a", MON, 600), MON);
    expect(updates()).toEqual([{ id: "a", due: { date: `${MON}T10:00:00`, is_recurring: true, string: "every tue 8am" } }]);
  });

  it("saves any day as the label alone, and next week as next Monday", async () => {
    const ctx = context([task("any"), task("next", { labels: ["this-week"], due: { date: MON } })]);
    await savePlan(ctx.data, moveToNextWeek(planAnyDay(emptyDraft(), "any"), "next", MON), MON);
    expect(updates()).toEqual([{ id: "any", labels: ["this-week"] }, { id: "next", due: { date: "2027-01-04" }, labels: [] }]);
  });

  it("creates new tasks under their goal, and closes an accepted suggestion", async () => {
    const suggestion = task("s", { content: "Call Sam", labels: ["suggested"] });
    const ctx = context([suggestion]);
    const added = addNew(emptyDraft(), { title: "Call Sam", goalId: "ship", suggestion }, 15);
    await savePlan(ctx.data, planOnDay(added.draft, ctx, added.id, MON), MON);
    expect(sent[0]).toMatchObject({ type: "item_add", uuid: added.id, args: { content: "Call Sam", project_id: "qf", section_id: "s1", labels: ["this-week"], duration: { amount: 15, unit: "minute" } } });
    expect(sent.slice(1).map((c) => [c.type, c.args])).toEqual([["item_update", { id: "s", labels: ["approved"] }], ["item_close", { id: "s" }]]);
  });

  it("keeps what failed for another try, with the same id for a new task", async () => {
    const ctx = context([task("a"), task("b")]);
    const added = addNew(emptyDraft(), { title: "New", goalId: null });
    const draft = planOnDay(planOnDay(added.draft, ctx, "a", MON), ctx, "b", MON);
    failId = "a";
    const first = await savePlan(ctx.data, draft, MON);
    expect(first.failed).toEqual(["Not saved, still in your plan: Task a: Nope"]);
    expect(Object.keys(first.draft.places)).toEqual(["a"]);
    failId = added.id;
    const second = await savePlan(ctx.data, draft, MON);
    expect(Object.keys(second.draft.added)).toEqual([added.id]);
    sent = [];
    failId = null;
    await savePlan(ctx.data, second.draft, MON);
    expect(sent.map((c) => c.uuid)).toEqual([added.id]);
  });

  it("skips a task finished in Todoist meanwhile", async () => {
    const ctx = context([task("a")]);
    const draft: PlanDraft = planOnDay(emptyDraft(), ctx, "a", MON);
    server = [];
    await savePlan(ctx.data, draft, MON);
    expect(sent).toEqual([]);
  });

  it("moves, renames and relabels, then completes, dismisses and deletes", async () => {
    const ctx = context([task("a", { labels: ["quick", "goal:ship"] }), task("b"), task("s", { labels: ["suggested"] }), task("x")]);
    let draft = setEdit(emptyDraft(), "a", { title: "Clearer", projectId: "qf", sectionId: "s1", priority: 3, labels: ["deep work"] });
    for (const [id, outcome] of [["b", "done"], ["s", "dismissed"], ["x", "deleted"]] as const) draft = resolve(draft, id, outcome);
    const result = await savePlan(ctx.data, draft, MON);
    expect(sent.map((c) => [c.type, c.args])).toEqual([
      ["item_move", { id: "a", section_id: "s1" }],
      ["item_update", { id: "a", content: "Clearer", priority: 3, labels: ["goal:ship", "deep work"] }],
      ["item_close", { id: "b" }],
      ["item_update", { id: "s", labels: ["dismissed"] }],
      ["item_close", { id: "s" }],
      ["item_delete", { id: "x" }],
    ]);
    expect(result).toMatchObject({ saved: 4, draft: { edits: {}, outcomes: {} } });
  });

  it("keeps an edit and a deletion that failed", async () => {
    const ctx = context([task("a"), task("x")]);
    failId = "x";
    expect((await savePlan(ctx.data, resolve(emptyDraft(), "x", "deleted"), MON)).draft.outcomes).toEqual({ x: "deleted" });
    failId = "a";
    expect((await savePlan(ctx.data, setEdit(emptyDraft(), "a", { priority: 4 }), MON)).draft.edits).toEqual({ a: { priority: 4 } });
  });

  it("files an accepted suggestion with its due date, or without one Todoist can't read", async () => {
    const description = "Tom asked.\n\nDue: start of next sprint\nFrom Sync";
    const ctx = context([task("s", { labels: ["suggested", "quick"], priority: 3, description })]);
    const draft = accept(setEdit(emptyDraft(), "s", { projectId: "qf" }), ctx.data, planTasks(ctx.data, emptyDraft())[0], MON);
    badDate = true;
    const result = await savePlan(ctx.data, draft, MON);
    expect(sent[0]).toMatchObject({ type: "item_add", args: { project_id: "qf", priority: 3, labels: ["quick"], due: { string: "start of next sprint" }, description: "Tom asked.\n\nFrom Sync" } });
    expect(sent[1].args).toMatchObject({ content: "Task s", description });
    expect(sent[1].args).not.toHaveProperty("due");
    expect(sent.slice(2).map((c) => c.type)).toEqual(["item_update", "item_close"]);
    expect(result).toMatchObject({ saved: 1, failed: [], draft: { added: {} } });
  });

  it("doesn't turn a date that already passed into a deadline", async () => {
    const ctx = context([task("a", { due: { date: "2026-11-20" } })]);
    await savePlan(ctx.data, planAnyDay(emptyDraft(), "a"), MON);
    expect(updates()).toEqual([{ id: "a", due: null, labels: ["this-week"] }]);
  });
});
