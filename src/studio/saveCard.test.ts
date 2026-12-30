import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Task, TodoistComment } from "../widgets/todoist";
import { type Act, applyAct, isFinal, saveAct, undoAct } from "./saveCard";
import { FakeTodoist, MON, context, minutes, task } from "./testing";

let todoist: FakeTodoist;
vi.mock("../sdk/http", () => ({
  httpText: vi.fn(),
  httpJson: async (url: string, init?: { body?: string }) => {
    if (url.includes("ids=")) return { results: todoist.list().filter((t) => url.split("ids=")[1].split(",").includes(t.id)) };
    return todoist.sync(JSON.parse(new URLSearchParams(init!.body).get("commands")!));
  },
}));

const open = (tasks: Task[], comments: Record<string, TodoistComment[]> = {}) => {
  todoist = new FakeTodoist(tasks, comments);
  return context(todoist.list(), { comments }).data;
};
const comment = (content: string, extra: Partial<TodoistComment> = {}): TodoistComment => ({ id: content, content, posted_at: "2026-12-20T10:00:00Z", ...extra });
beforeEach(() => open([]));

/** Saves, checks the screen showed the same, takes it back and checks nothing is left of it. */
async function roundTrip(tasks: Task[], act: Act) {
  const data = open(tasks);
  const before = todoist.list();
  const shown = applyAct(data, act).filter((t) => tasks.some((x) => x.id === t.id));
  const { undo, made } = await saveAct(data, act);
  const after = todoist.list();
  const sent = todoist.types();
  await undoAct(undo);
  expect(todoist.list().sort((a, b) => a.id.localeCompare(b.id))).toEqual(before);
  return { shown, after, sent, made };
}

describe("saving a card", () => {
  it("writes only what's different, and takes it back", async () => {
    const act: Act = { kind: "change", id: "a", change: { place: { projectId: "work", sectionId: "admin" }, priority: 4, addLabels: ["quick"], minutes: 30, day: MON }, note: "Reviewed: x" };
    const { after, shown, sent } = await roundTrip([task("a", { project_id: "in", labels: ["home"], description: "" }), task("b")], act);
    expect(sent).toEqual(["item_move", "item_update", "note_add"]);
    expect(after[0]).toMatchObject({ project_id: "work", section_id: "admin", priority: 4, labels: ["home", "quick"], duration: minutes(30), due: { date: MON }, note_count: 1 });
    expect(after[0]).toEqual({ ...shown[0], note_count: 1 });
  });
  it("never stops a repeating task from repeating", async () => {
    const data = open([task("a", { due: { date: MON, is_recurring: true, string: "every day" } })]);
    await saveAct(data, { kind: "change", id: "a", change: { day: null, priority: 2 } });
    expect(todoist.sent.map((c) => c.args)).toEqual([{ id: "a", priority: 2 }]);
  });
  it("goes by what Todoist has now, not what the screen has", async () => {
    const data = open([task("a")]);
    todoist.tasks.set("a", task("a", { labels: ["new"], priority: 4 }));
    await saveAct(data, { kind: "change", id: "a", change: { addLabels: ["quick"], priority: 4 } });
    expect(todoist.sent.map((c) => c.args)).toEqual([{ id: "a", labels: ["new", "quick"] }]);
    todoist.tasks.clear();
    await expect(saveAct(data, { kind: "delete", id: "a" })).rejects.toThrow("no longer open");
  });
  it("leaves everything as it was when a part fails", async () => {
    const data = open([task("a", { project_id: "in" })]);
    const before = todoist.list();
    todoist.refuse = (c) => c.type === "note_add";
    await expect(saveAct(data, { kind: "change", id: "a", change: { priority: 4, place: { projectId: "work", sectionId: null } }, note: "x" })).rejects.toThrow("Nope");
    expect(todoist.list()).toMatchObject(before);
  });
});

describe("a suggestion", () => {
  const suggestion = task("s", { project_id: "agent", labels: ["Suggested", "quick"], description: "Ask first\n\nDue: friday\nFrom [Sync](https://example.com)" });
  it("becomes a real task and closes as approved", async () => {
    const { after, sent, made } = await roundTrip([suggestion], { kind: "accept", id: "s", change: { place: { projectId: "work", sectionId: "admin" }, minutes: 15, day: MON } });
    expect(sent).toEqual(["item_add", "item_update", "item_close"]);
    expect(after).toMatchObject([{ id: made, content: "Task s", section_id: "admin", labels: ["quick"], due: { date: MON }, duration: minutes(15) }]);
  });
  it("goes where it says it belongs, and to the Inbox when that place doesn't exist", async () => {
    const at = (where: string) => ({ ...suggestion, description: `Ask first\n\nWhere: ${where}\nFrom [Sync](https://example.com)` });
    let data = open([at("Work / Admin")]);
    const act: Act = { kind: "accept", id: "s", change: {} };
    expect(applyAct(data, act)).toMatchObject([{ project_id: "work", section_id: "admin" }]);
    await saveAct(data, act);
    expect(todoist.list()).toMatchObject([{ section_id: "admin", description: "Ask first\n\nFrom [Sync](https://example.com)" }]);
    data = open([at("Nowhere")]);
    await saveAct(data, act);
    expect(todoist.list()[0].description).toContain("Where: Nowhere");
  });
  it("keeps a due phrase, also when Todoist can't read it", async () => {
    const act: Act = { kind: "accept", id: "s", change: {} };
    let data = open([suggestion]);
    await saveAct(data, act);
    expect(todoist.list()).toMatchObject([{ due: { string: "friday" }, description: "Ask first\n\nFrom [Sync](https://example.com)" }]);
    data = open([suggestion]);
    todoist.refuse = (c) => Boolean((c.args.due as { string?: string })?.string);
    await saveAct(data, act);
    expect(todoist.list()).toMatchObject([{ due: null, description: suggestion.description }]);
  });
  it("isn't added when it can't be closed, nor twice when you try again", async () => {
    const data = open([suggestion]);
    const act: Act = { kind: "accept", id: "s", change: { day: MON } };
    todoist.refuse = (c) => c.type === "item_close";
    await expect(saveAct(data, act)).rejects.toThrow("Nope");
    expect(todoist.list()).toMatchObject([{ id: "s", labels: ["Suggested", "quick"] }]);
    todoist.refuse = () => false;
    await saveAct(data, act);
    expect(todoist.list().map((t) => t.content)).toEqual(["Task s"]);
  });
  it("closes with how it ended", async () => {
    const data = open([suggestion]);
    const { undo } = await saveAct(data, { kind: "close", id: "s", outcome: "done", note: "Already done." });
    expect(todoist.sent.map((c) => c.args.labels ?? c.args.content ?? c.type)).toEqual(["Already done.", "item_close"]);
    await undoAct(undo);
    expect(todoist.list()).toMatchObject([{ id: "s", labels: ["Suggested", "quick"], note_count: 0 }]);
  });
});

it("adds an idea as a real task, and takes it back", async () => {
  const act: Act = { kind: "add", id: "idea-1", change: { title: "Ask Ana", place: { projectId: "work", sectionId: "admin" }, minutes: 15, day: MON } };
  const { after, sent, made } = await roundTrip([task("a")], act);
  expect(sent).toEqual(["item_add"]);
  expect(after[1]).toMatchObject({ id: made, content: "Ask Ana", section_id: "admin", duration: minutes(15), due: { date: MON } });
  const data = open([task("a")]);
  expect(applyAct(data, act)[1]).toMatchObject({ id: "idea-1", content: "Ask Ana", project_id: "work" });
  expect(isFinal(data, act)).toBe(false);
});

describe("what can't be undone", () => {
  const team = { projectId: "team", sectionId: null };
  it("is deleting, merging and moving to another workspace", () => {
    const data = open([task("a"), task("t", { project_id: "team" })]);
    const move = (id: string): Act => ({ kind: "change", id, change: { place: team } });
    expect([{ kind: "delete", id: "a" } as Act, { kind: "merge", id: "a", into: "t", change: {}, note: null } as Act, move("a"), move("t"), { kind: "change", id: "a", change: { day: MON } } as Act].map((a) => isFinal(data, a))).toEqual([true, true, true, false, false]);
  });
  it("deletes a merged task only after the other one has everything", async () => {
    const act: Act = { kind: "merge", id: "b", into: "a", change: { addLabels: ["quick"] }, note: "Merged from “Task b”" };
    let data = open([task("a"), task("b")]);
    expect(applyAct(data, act)).toMatchObject([{ id: "a", labels: ["quick"] }]);
    await saveAct(data, act);
    expect(todoist.types()).toEqual(["item_update", "note_add", "item_delete"]);
    for (const refused of ["note_add", "item_delete"]) {
      data = open([task("a"), task("b")]);
      todoist.refuse = (c) => c.type === refused;
      await expect(saveAct(data, act)).rejects.toThrow("Nope");
      expect(todoist.list()).toMatchObject([{ id: "a", labels: [], note_count: 0 }, { id: "b" }]);
    }
    // A note you haven't seen would be lost.
    data = open([task("a"), task("b")]);
    todoist.comments.b = [comment("New")];
    await expect(saveAct(data, act)).rejects.toThrow("it changed in Todoist");
    expect(todoist.sent).toEqual([]);
  });
  it("copies a task to another workspace with its notes, and won't leave any behind", async () => {
    const act: Act = { kind: "change", id: "a", change: { place: team, priority: 3 } };
    let data = open([task("a")], { a: [comment("Ask Tom")] });
    const { made } = await saveAct(data, act);
    expect(todoist.list()).toMatchObject([{ id: made, project_id: "team", priority: 3, note_count: 1 }]);
    data = open([task("a")], { a: [comment("Scan", { file_attachment: { file_name: "scan.pdf" } })] });
    await expect(saveAct(data, act)).rejects.toThrow("Move it in Todoist");
    expect(todoist.sent).toEqual([]);
  });
});
