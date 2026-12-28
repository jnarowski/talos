import { describe, expect, it } from "vitest";
import type { Task } from "../widgets/todoist";
import { findRepeats, findTwins, keepApart, mergeAll, mergeBlock, mergeGains, mergePair, mergeTasks, pairKey, sameTitle } from "./merge";
import { cleanupGroups, tidyGroups, undoTidy } from "./tidy";
import { type PlanData, clearPlan, emptyDraft, hasPlanChanges, planTasks } from "./weekPlan";

const task = (id: string, content: string, extra: Partial<Task> = {}): Task => ({ id, content, priority: 1, due: null, labels: [], project_id: "work", ...extra });
const make = (...tasks: Task[]): PlanData => ({ tasks, projects: [{ id: "work", name: "Work" }, { id: "agent", name: "Agent" }], sections: [], comments: {}, events: [], goals: [] });
const repeats = (...tasks: Task[]) => {
  const data = make(...tasks);
  return [...findRepeats(data, planTasks(data, emptyDraft()))].map(([id, keep]) => [id, keep.id]);
};

it("knows the same title when it sees one", () => {
  expect(sameTitle("Book the dentist", "book dentist!")).toBe(true);
  expect(sameTitle("Send Tom the budget draft", "Send Tom the budget draft today")).toBe(true);
  expect(sameTitle("Prep 1:1 with Ben", "Prep 1:1 with Ana")).toBe(false);
  expect(sameTitle("Review the launch plan part 1 now", "Review the launch plan part 2 now")).toBe(false);
  expect(sameTitle("Call Tom", "Email Tom")).toBe(false);
});

describe("findRepeats", () => {
  it("keeps the real task over the suggestion, whichever comes first", () => {
    expect(repeats(task("s", "Book the dentist", { labels: ["suggested"], project_id: "agent" }), task("a", "Book dentist"))).toEqual([["s", "a"]]);
  });
  it("leaves out subtasks, repeating tasks and your agents' work", () => {
    const again = { due: { date: "2026-12-28", is_recurring: true } };
    expect(repeats(task("a", "Book dentist"), task("b", "Book dentist", { parent_id: "x" }), task("c", "Book dentist", again), task("d", "Book dentist", { project_id: "agent" }))).toEqual([]);
  });
});

describe("mergeTasks", () => {
  const pairOf = (data: PlanData) => {
    const [a, b] = planTasks(data, emptyDraft());
    return mergePair(data, b, a);
  };
  it("carries over what's missing, keeps what's there, and can be taken back", () => {
    const data = make(
      task("a", "Book dentist", { description: "Dr. Lee", labels: ["quick"] }),
      task("b", "Book the dentist", { description: "Before March", priority: 4, labels: ["home"], due: { date: "2027-01-05" }, deadline: { date: "2027-02-01" }, duration: { amount: 10, unit: "minute" } }),
    );
    const before = emptyDraft();
    const draft = mergeTasks(before, pairOf(data)!);
    expect(planTasks(data, draft)).toMatchObject([{ id: "a", minutes: 10, deadline: "2027-02-01", place: { day: "2027-01-05" }, task: { priority: 4, labels: ["quick", "home"], description: "Dr. Lee" } }]);
    expect(draft.merged.b.note?.text).toBe("Merged from “Book the dentist”\n\nBefore March");
    expect(hasPlanChanges(draft)).toBe(false);
    expect(clearPlan(draft, "2026-12-28")).toMatchObject({ places: draft.places, minutes: draft.minutes, edits: draft.edits, merged: draft.merged });
    expect(undoTidy(draft, "b")).toEqual(before);
  });
  it("makes notes a comment, and never says what's already there", () => {
    const note = (a: Partial<Task>, b: Partial<Task>, title = "Book the dentist") => {
      const data = make(task("a", "Book dentist", a), task("b", title, b));
      data.comments = { a: [{ id: "1", content: "Ask Pam first", posted_at: "" }] };
      const draft = mergeTasks(emptyDraft(), pairOf(data)!);
      return [draft.edits.a?.description, draft.merged.b.note?.text];
    };
    expect(note({ note_count: 1 }, {})).toEqual([undefined, undefined]);
    // An empty description takes the other one's.
    expect(note({ note_count: 1 }, { description: "Before March" })).toEqual(["Before March", undefined]);
    expect(note({ note_count: 1, description: "Before March, Dr. Lee" }, { description: "Before March" })).toEqual([undefined, undefined]);
    expect(note({ note_count: 1, description: "Dr. Lee" }, { description: "Ask Pam first" })).toEqual([undefined, undefined]);
    // A different title or a link is worth keeping.
    expect(note({ note_count: 1 }, {}, "Book [the dentist](https://example.com)")[1]).toBe("Merged from “Book [the dentist](https://example.com)”");
  });
  it("merges three into one, and takes back the later ones with an earlier one", () => {
    const data = make(task("a", "Book dentist", { labels: ["quick"], description: "Dr. Lee" }), task("b", "Book the dentist", { labels: ["home"], description: "Same" }), task("c", "Book a dentist", { priority: 4, description: "Same" }));
    const pairs = findTwins(data, planTasks(data, emptyDraft()), emptyDraft(), []).map((w) => mergePair(data, w.task, w.other)!);
    const draft = mergeAll(data, emptyDraft(), pairs);
    expect(planTasks(data, draft)).toMatchObject([{ id: "a", task: { labels: ["quick", "home"], priority: 4 } }]);
    // They said the same, so it's added once.
    expect(Object.values(draft.merged).filter((m) => m.note)).toHaveLength(1);
    expect(undoTidy(draft, "b")).toEqual(emptyDraft());
    expect(planTasks(data, undoTidy(draft, "c")).map((t) => t.id)).toEqual(["a", "c"]);
  });
  it("keeps the active one of the two, and never parks it", () => {
    const data = make(task("a", "Book dentist", { labels: ["Someday"] }), task("b", "Book the dentist", { labels: ["quick"] }));
    const pair = pairOf(data)!;
    expect(pair.keep.id).toBe("b");
    expect(mergeTasks(emptyDraft(), pair).edits).toEqual({});
    const other = { keep: pair.drop, drop: pair.keep };
    expect(mergeTasks(emptyDraft(), other).edits.a.labels).toEqual(["quick"]);
    expect(mergeGains(emptyDraft(), other)).toEqual(["label quick", "out of Someday"]);
  });
  it("won't lose subtasks or notes that aren't loaded", () => {
    expect(pairOf(make(task("a", "X y"), task("b", "X y"), task("c", "Sub", { parent_id: "b" })))).toMatchObject({ keep: { id: "b" }, drop: { id: "a" } });
    expect(pairOf(make(task("a", "X y"), task("b", "X y"), task("c", "Sub", { parent_id: "b" }), task("d", "Sub", { parent_id: "a" })))).toBeNull();
    expect(pairOf(make(task("a", "X y", { note_count: 1 }), task("b", "X y", { note_count: 1 })))).toBeNull();
    const file = make(task("a", "X y"), task("b", "X y", { note_count: 1 }), task("c", "Sub", { parent_id: "a" }));
    file.comments = { b: [{ id: "1", content: "Scan", posted_at: "", file_attachment: { file_name: "scan.pdf" } }] };
    expect(pairOf(file)).toBeNull();
  });
});

it("says why two tasks can't merge", () => {
  const block = (...tasks: Task[]) => {
    const data = make(...tasks);
    const [keep, drop] = planTasks(data, emptyDraft());
    return mergeBlock(data, { keep, drop });
  };
  expect(block(task("a", "X y"), task("b", "X y"))).toBeNull();
  expect(block(task("a", "X y"), task("b", "X y"), task("c", "Sub", { parent_id: "b" }))).toContain("has subtasks");
  expect(block(task("a", "X y"), task("b", "X y", { due: { date: "2026-12-28", is_recurring: true } }))).toContain("repeats");
  expect(block(task("a", "X y", { labels: ["suggested"] }), task("b", "X y"))).toContain("suggestion");
});

it("says what the task you keep gets", () => {
  const gains = (a: Task, b: Task) => {
    const [keep, drop] = planTasks(make(a, b), emptyDraft());
    return mergeGains(emptyDraft(), { keep, drop });
  };
  expect(gains(task("a", "X y"), task("b", "X y"))).toEqual([]);
  expect(gains(task("a", "Book dentist"), task("b", "Book the dentist"))).toEqual([]);
  expect(gains(task("a", "Call the dentist"), task("b", "Teeth"))).toEqual(["title, as a comment"]);
  expect(gains(task("a", "X y", { description: "Mine" }), task("b", "X y", { description: "Hm" }))).toEqual(["notes, as a comment"]);
  expect(gains(task("a", "X y"), task("b", "X y", { description: "Hm", priority: 4, labels: ["home"], due: { date: "2027-01-05" }, duration: { amount: 10, unit: "minute" } }))).toEqual(["description", "date Jan 5", "priority P1", "label home", "estimate 10m"]);
});

describe("findTwins", () => {
  const data = make(task("a", "Book dentist"), task("b", "Book the dentist", { labels: ["Someday"] }), task("c", "Teeth", { due: { date: "2026-10-01" } }));
  const claude = { ...emptyDraft(), ideas: { c: { duplicateId: "a", duplicate: "Book dentist", ask: "Same?", projectId: "work" }, a: { duplicateId: "c" } } };
  const find = (apart: string[], draft = claude) => findTwins(data, planTasks(data, draft), draft, apart);
  it("lists every pair once, wherever the tasks are, the same titles first", () => {
    expect(find([]).map((w) => [w.task.id, w.other.id, w.same])).toEqual([["b", "a", true], ["a", "c", false]]);
  });
  it("leaves out pairs you kept, and forgets what Claude asked about them", () => {
    expect(find([pairKey("b", "a"), pairKey("a", "c")])).toEqual([]);
    expect(keepApart(claude, [pairKey("a", "c")]).ideas).toEqual({ a: {}, c: { projectId: "work" } });
    expect(keepApart(claude, [pairKey("a", "b")])).toBe(claude);
  });
  it("puts both tasks in Duplicates and nowhere else until you decide", () => {
    const groups = (apart: string[]) => tidyGroups(planTasks(data, claude), data, claude, "2026-12-28", "work", find(apart)).map((g) => [g.id, g.tasks.map((t) => t.id)]);
    expect(groups([])).toEqual([["duplicate", ["b", "a"]]]);
    expect(groups([pairKey("a", "c")])).toEqual([["duplicate", ["b"]], ["attention", ["c"]]]);
  });
  it("shows a project's pairs while you clean it up", () => {
    const tasks = planTasks(data, claude);
    expect(cleanupGroups([tasks[2]], data, claude, "work", find([])).map((g) => [g.id, g.tasks.map((t) => t.id)])).toEqual([["duplicate", ["a"]]]);
    expect(cleanupGroups([tasks[2]], data, claude, "agent", find([]))).toEqual([]);
  });
});
