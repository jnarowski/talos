import { describe, expect, it } from "vitest";
import type { Task } from "../widgets/todoist";
import { findRepeats, mergeBlock, mergeGains, mergePair, mergeTasks, sameTitle } from "./merge";
import { undoTidy } from "./tidy";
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
    expect(planTasks(data, draft)).toMatchObject([{ id: "a", minutes: 10, deadline: "2027-02-01", place: { day: "2027-01-05" }, task: { priority: 4, labels: ["quick", "home"], description: "Dr. Lee\n\nAlso: Book the dentist\n\nBefore March" } }]);
    expect(hasPlanChanges(draft)).toBe(false);
    expect(clearPlan(draft, "2026-12-28")).toMatchObject({ places: draft.places, minutes: draft.minutes, edits: draft.edits, merged: draft.merged });
    expect(undoTidy(draft, "b")).toEqual(before);
  });
  it("won't lose subtasks or notes that aren't loaded", () => {
    expect(pairOf(make(task("a", "X y"), task("b", "X y"), task("c", "Sub", { parent_id: "b" })))).toMatchObject({ keep: { id: "b" }, drop: { id: "a" } });
    expect(pairOf(make(task("a", "X y"), task("b", "X y"), task("c", "Sub", { parent_id: "b" }), task("d", "Sub", { parent_id: "a" })))).toBeNull();
    expect(pairOf(make(task("a", "X y", { note_count: 1 }), task("b", "X y", { note_count: 1 })))).toBeNull();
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
  expect(gains(task("a", "Book dentist"), task("b", "Book the dentist"))).toEqual(["title (as a note)"]);
  expect(gains(task("a", "X y"), task("b", "X y", { description: "Hm", priority: 4, labels: ["home"], due: { date: "2027-01-05" }, duration: { amount: 10, unit: "minute" } }))).toEqual(["description and notes", "date Jan 5", "priority P1", "label home", "estimate 10m"]);
});
