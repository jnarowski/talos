import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SyncCommand, Task } from "../widgets/todoist";
import { savePlan } from "./savePlan";
import { mergePair, mergeTasks } from "./merge";
import { addNote, noteGone } from "./notes";
import { accept, resolve, setEdit } from "./tidy";
import { type PlanContext, type PlanDraft, addNew, emptyDraft, moveToNextWeek, planByFriday, planOnDay, planTasks, setMinutes, unplan } from "./weekPlan";

const MON = "2026-12-28";
let server: Task[] = [];
let sent: SyncCommand[] = [];
let failId: string | null = null;
let badDate = false;
let failAdds = false;
let failNotes = false;

vi.mock("../sdk/http", () => ({
  httpText: vi.fn(),
  httpJson: async (url: string, init?: { body?: string }) => {
    if (url.includes("ids=")) return { results: server };
    const commands = JSON.parse(new URLSearchParams(init!.body).get("commands")!) as SyncCommand[];
    sent.push(...commands);
    return { sync_status: Object.fromEntries(commands.map((c) => [c.uuid, (failAdds && c.type === "item_add") || (failNotes && c.type === "note_add") || (c.args.id ?? c.temp_id) === failId || (badDate && (c.args.due as { string?: string } | null)?.string) ? { error: "Nope" } : "ok"])) };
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
  failAdds = false;
  failNotes = false;
});

describe("merging and moving", () => {
  const merged = (tasks: Task[]) => {
    const ctx = context(tasks);
    const [a, b] = planTasks(ctx.data, emptyDraft());
    return { ctx, draft: mergeTasks(emptyDraft(), mergePair(ctx.data, b, a)!) };
  };
  const twins = () => [task("a", { description: "Mine" }), task("b", { description: "Ask Tom", due: { date: "2027-01-05" }, labels: ["quick"] })];

  it("deletes a merged task only after the other one has everything", async () => {
    const { ctx, draft } = merged(twins());
    const result = await savePlan(ctx.data, draft, MON);
    expect(sent.map((c) => [c.type, c.args])).toEqual([
      ["item_update", { id: "a", labels: ["quick"], due: { date: "2027-01-05" } }],
      ["note_add", { item_id: "a", content: "Merged from “Task b”\n\nAsk Tom" }],
      ["item_delete", { id: "b" }],
    ]);
    expect(result).toMatchObject({ saved: 2, failed: [], draft: { merged: {}, outcomes: {}, edits: {} } });
  });

  it("keeps the merged task until its notes are saved, and doesn't add them twice", async () => {
    const { ctx, draft } = merged(twins());
    failNotes = true;
    const result = await savePlan(ctx.data, draft, MON);
    expect(sent.map((c) => c.type)).toEqual(["item_update", "note_add"]);
    expect(result.failed[0]).toContain("Task b: its notes didn’t save");
    expect(result.draft).toMatchObject({ merged: draft.merged, outcomes: draft.outcomes, edits: {} });
    failNotes = false;
    const { uuid } = sent[1];
    sent = [];
    await savePlan(ctx.data, result.draft, MON);
    expect(sent.map((c) => c.type)).toEqual(["note_add", "item_delete"]);
    expect(sent[0].uuid).toBe(uuid);
  });

  it("adds every note to the task they all ended up in", async () => {
    const ctx = context([task("a", { description: "Mine" }), task("b", { description: "Ask Tom" }), task("c", { description: "Room 4" })]);
    const pair = (draft: PlanDraft, keep: string, drop: string) => {
      const all = planTasks(ctx.data, draft);
      return { keep: all.find((t) => t.id === keep)!, drop: all.find((t) => t.id === drop)! };
    };
    const once = mergeTasks(emptyDraft(), pair(emptyDraft(), "b", "c"));
    await savePlan(ctx.data, mergeTasks(once, pair(once, "a", "b")), MON);
    expect(sent.filter((c) => c.type === "note_add").map((c) => [c.args.item_id, c.args.content])).toEqual([["a", "Merged from “Task b”\n\nAsk Tom"], ["a", "Merged from “Task c”\n\nRoom 4"]]);
    expect(sent.slice(-2).map((c) => c.type)).toEqual(["item_delete", "item_delete"]);
  });

  it("deletes nothing when the other one didn't save or is gone", async () => {
    const { ctx, draft } = merged(twins());
    failId = "a";
    const result = await savePlan(ctx.data, draft, MON);
    expect(sent.map((c) => c.type)).toEqual(["item_update"]);
    expect(result.draft).toMatchObject({ merged: draft.merged, outcomes: draft.outcomes, edits: draft.edits });
    failId = null;
    sent = [];
    server = [ctx.data.tasks[1]];
    expect((await savePlan(ctx.data, draft, MON)).failed[0]).toContain("Task b");
    expect(sent).toEqual([]);
  });

  const family = (extra: Partial<Task> = {}) => {
    const ctx = context([task("a", { priority: 3, description: "Notes", due: { date: "2027-01-05" }, deadline: { date: "2027-01-09" }, ...extra })]);
    ctx.data.projects.push({ id: "agent", name: "Agent", workspace_id: "w" });
    return { ctx, draft: setEdit(emptyDraft(), "a", { projectId: "agent", sectionId: "ready" }) };
  };
  it("copies a task to another workspace, then deletes the original", async () => {
    const { ctx, draft } = family();
    const result = await savePlan(ctx.data, draft, MON);
    expect(sent.map((c) => [c.type, c.args])).toEqual([
      ["item_add", { content: "Task a", description: "Notes", priority: 3, labels: [], project_id: "agent", section_id: "ready", due: { date: "2027-01-05" }, deadline: { date: "2027-01-09" } }],
      ["item_delete", { id: "a" }],
    ]);
    expect(result).toMatchObject({ saved: 1, failed: [], draft: { edits: {} } });
  });
  it("takes a task's comments along to another workspace", async () => {
    const { ctx, draft } = family({ note_count: 1 });
    ctx.data.comments = { a: [{ id: "c1", content: "Ask Tom", posted_at: "" }] };
    await savePlan(ctx.data, addNote(draft, "a", "Reviewed: kept."), MON);
    expect(sent.map((c) => c.args.content ?? c.type)).toEqual(["Task a", "Ask Tom", "Reviewed: kept.", "item_delete"]);
    expect(sent[1].args.item_id).toBe(sent[0].temp_id);
  });
  it("keeps the original when the copy fails, or has notes that can't go along", async () => {
    const { ctx, draft } = family();
    failAdds = true;
    expect((await savePlan(ctx.data, draft, MON)).draft.edits).toEqual(draft.edits);
    expect(sent.map((c) => c.type)).toEqual(["item_add"]);
    failAdds = false;
    sent = [];
    const noted = family({ note_count: 1 });
    expect((await savePlan(noted.ctx.data, noted.draft, MON)).failed[0]).toContain("notes");
    expect(sent).toEqual([]);
  });
});

describe("savePlan", () => {
  it("says why a task was dismissed before it's closed, and closes nothing when that fails", async () => {
    const ctx = context([task("s", { labels: ["suggested"] }), task("k")]);
    let draft = resolve(emptyDraft(), "s", "dismissed");
    draft = { ...draft, ideas: { s: { remove: "dismiss", why: "Too late" } } };
    draft = addNote(noteGone(draft, planTasks(ctx.data, emptyDraft())[0], "dismissed"), "k", "Reviewed: kept.");
    failNotes = true;
    const failed = await savePlan(ctx.data, draft, MON);
    expect(sent.map((c) => c.type)).toEqual(["note_add", "note_add"]);
    expect(failed.draft).toMatchObject({ outcomes: draft.outcomes, notes: draft.notes });
    failNotes = false;
    sent = [];
    const result = await savePlan(ctx.data, failed.draft, MON);
    expect(sent.map((c) => c.args.content ?? c.type)).toEqual(["Reviewed: kept.", "Dismissed. Claude’s reason: Too late", "item_update", "item_close"]);
    expect(result).toMatchObject({ saved: 2, failed: [], draft: { outcomes: {}, notes: {} } });
  });
  it("writes the day, time, and estimate, and leaves labels alone", async () => {
    const ctx = context([task("a", { labels: ["quick"] })]);
    const draft = setMinutes(planOnDay(emptyDraft(), ctx, "a", MON), ctx, "a", 45);
    const result = await savePlan(ctx.data, draft, MON);
    expect(updates()).toEqual([{ id: "a", due: { date: `${MON}T09:00:00` }, duration: { amount: 45, unit: "minute" } }]);
    expect(result).toMatchObject({ saved: 1, failed: [], draft: { places: {}, minutes: {} } });
  });

  it("saves only the estimate for a task you haven't planned", async () => {
    const ctx = context([task("a", { due: { date: "2027-01-20" } })]);
    await savePlan(ctx.data, setMinutes(emptyDraft(), ctx, "a", 90), MON);
    expect(updates()).toEqual([{ id: "a", duration: { amount: 90, unit: "minute" } }]);
  });

  it("never touches a deadline, and takes the date off a task that's taken out", async () => {
    const ctx = context([task("early", { due: { date: "2026-12-31" }, deadline: { date: "2027-01-02" } }), task("out", { due: { date: "2026-12-30" } })]);
    await savePlan(ctx.data, unplan(planOnDay(emptyDraft(), ctx, "early", MON), "out", ctx.data.tasks[1], MON), MON);
    expect(updates()).toEqual([{ id: "early", due: { date: `${MON}T09:00:00` } }, { id: "out", due: null }]);
  });

  it("moves one occurrence of a recurring task", async () => {
    const ctx = context([task("a", { due: { date: "2026-12-29T08:00:00", is_recurring: true, string: "every tue 8am" } })]);
    await savePlan(ctx.data, planOnDay(emptyDraft(), ctx, "a", MON, 600), MON);
    expect(updates()).toEqual([{ id: "a", due: { date: `${MON}T10:00:00`, is_recurring: true, string: "every tue 8am" } }]);
  });

  it("saves by Friday as that Friday, and next week as next Monday", async () => {
    const ctx = context([task("friday"), task("next", { due: { date: MON } })]);
    await savePlan(ctx.data, moveToNextWeek(planByFriday(emptyDraft(), "friday", MON), "next", MON), MON);
    expect(updates()).toEqual([{ id: "friday", due: { date: "2027-01-01" } }, { id: "next", due: { date: "2027-01-04" } }]);
  });

  it("creates new tasks under their goal, and closes an accepted suggestion", async () => {
    const suggestion = task("s", { content: "Call Sam", labels: ["suggested"] });
    const ctx = context([suggestion]);
    const added = addNew(emptyDraft(), { title: "Call Sam", goalId: "ship", suggestion }, 15);
    await savePlan(ctx.data, planOnDay(added.draft, ctx, added.id, MON), MON);
    expect(sent[0]).toMatchObject({ type: "item_add", uuid: added.id, args: { content: "Call Sam", project_id: "qf", section_id: "s1", labels: [], duration: { amount: 15, unit: "minute" } } });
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
});
