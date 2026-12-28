import { describe, expect, it } from "vitest";
import type { Task } from "../widgets/todoist";
import { findPairs, mergeBlock, mergeChange, mergePair, pairKey, sameTitle } from "./merge";
import type { Proposal } from "./queue";
import { MON, context, minutes, task as base } from "./testing";
import { type PlanData, planTasks } from "./weekPlan";

const task = (id: string, content: string, extra: Partial<Task> = {}) => base(id, { content, ...extra });
const make = (...tasks: Task[]) => context(tasks).data;
const pairs = (data: PlanData, proposals: Record<string, Proposal> = {}, apart: string[] = []) => findPairs(data, planTasks(data), proposals, apart).map((p) => [p.keep.id, p.drop.id]);
const pairOf = (data: PlanData) => {
  const [a, b] = planTasks(data);
  return mergePair(data, b, a);
};

it("knows the same title when it sees one", () => {
  expect(sameTitle("Book the dentist", "book dentist!")).toBe(true);
  expect(sameTitle("Send Tom the budget draft", "Send Tom the budget draft today")).toBe(true);
  expect(sameTitle("Prep 1:1 with Ben", "Prep 1:1 with Ana")).toBe(false);
  expect(sameTitle("Review the launch plan part 1 now", "Review the launch plan part 2 now")).toBe(false);
  expect(sameTitle("Call Tom", "Email Tom")).toBe(false);
});

describe("findPairs", () => {
  it("keeps the real task over the suggestion, whichever comes first", () => {
    expect(pairs(make(task("s", "Book the dentist", { labels: ["suggested"], project_id: "agent" }), task("a", "Book dentist")))).toEqual([["a", "s"]]);
  });
  it("leaves out subtasks, repeating tasks and your agents' work", () => {
    const again = { due: { date: MON, is_recurring: true } };
    expect(pairs(make(task("a", "Book dentist"), task("b", "Book dentist", { parent_id: "x" }), task("c", "Book dentist", again), task("d", "Book dentist", { project_id: "agent" })))).toEqual([]);
  });
  it("has each task in one pair, the same titles first, then what Claude noticed", () => {
    const data = make(task("a", "Book dentist"), task("b", "Book the dentist"), task("c", "Teeth"));
    const claude = { c: { duplicateOf: "a" } };
    expect(pairs(data, claude)).toEqual([["a", "b"]]);
    // Once those two aren't the same, the other pair comes up. And never again one you kept apart.
    expect(pairs(data, claude, [pairKey("b", "a")])).toEqual([["a", "c"]]);
    expect(pairs(data, claude, [pairKey("a", "b"), pairKey("a", "c")])).toEqual([]);
  });
});

describe("mergeChange", () => {
  it("carries over what's missing and keeps what's there", () => {
    const data = make(
      task("a", "Book dentist", { description: "Dr. Lee", labels: ["quick"] }),
      task("b", "Book the dentist", { description: "Before March", priority: 4, labels: ["home"], due: { date: "2027-01-05" }, deadline: { date: "2027-02-01" }, duration: minutes(10) }),
    );
    expect(mergeChange(pairOf(data)!)).toEqual({
      change: { addLabels: ["home"], priority: 4, deadline: "2027-02-01", day: "2027-01-05", minutes: 10 },
      note: "Merged from “Book the dentist”\n\nBefore March",
      gains: ["+ home", "+ 10m", "+ Jan 5", "+ deadline Feb 1", "+ P1", "+ its notes, as a comment"],
    });
  });
  it("makes notes a comment, and never says what's already there", () => {
    const merged = (a: Partial<Task>, b: Partial<Task>, title = "Book the dentist") => {
      const data = make(task("a", "Book dentist", a), task("b", title, b));
      data.comments = { a: [{ id: "1", content: "Ask Pam first", posted_at: "" }] };
      const { change, note } = mergeChange(pairOf(data)!);
      return [change.description, note];
    };
    expect(merged({ note_count: 1 }, {})).toEqual([undefined, null]);
    // An empty description takes the other one's.
    expect(merged({ note_count: 1 }, { description: "Before March" })).toEqual(["Before March", null]);
    expect(merged({ note_count: 1, description: "Before March, Dr. Lee" }, { description: "Before March" })).toEqual([undefined, null]);
    expect(merged({ note_count: 1, description: "Dr. Lee" }, { description: "Ask Pam first" })).toEqual([undefined, null]);
    // A different title or a link is worth keeping.
    expect(merged({ note_count: 1 }, {}, "Book [the dentist](https://example.com)")[1]).toBe("Merged from “Book [the dentist](https://example.com)”");
  });
  it("keeps the active one of the two, and never parks it", () => {
    const pair = pairOf(make(task("a", "Book dentist", { labels: ["Someday"] }), task("b", "Book the dentist", { labels: ["quick"] })))!;
    expect(pair.keep.id).toBe("b");
    expect(mergeChange(pair).change).toEqual({});
    expect(mergeChange({ keep: pair.drop, drop: pair.keep })).toMatchObject({ change: { addLabels: ["quick"], dropLabels: ["Someday"] }, gains: ["+ quick", "out of Someday"] });
  });
});

describe("what can't be merged", () => {
  it("won't lose subtasks, files or notes that aren't loaded", () => {
    const sub = (id: string, parent_id: string) => task(id, "Sub", { parent_id });
    expect(pairOf(make(task("a", "X y"), task("b", "X y"), sub("c", "b")))).toMatchObject({ keep: { id: "b" }, drop: { id: "a" } });
    expect(pairOf(make(task("a", "X y"), task("b", "X y"), sub("c", "b"), sub("d", "a")))).toBeNull();
    expect(pairOf(make(task("a", "X y", { note_count: 1 }), task("b", "X y", { note_count: 1 })))).toBeNull();
    const file = make(task("a", "X y"), task("b", "X y", { note_count: 1 }), sub("c", "a"));
    file.comments = { b: [{ id: "1", content: "Scan", posted_at: "", file_attachment: { file_name: "scan.pdf" } }] };
    expect(pairOf(file)).toBeNull();
  });
  it("says why", () => {
    const block = (...tasks: Task[]) => {
      const data = make(...tasks);
      const [keep, drop] = planTasks(data);
      return mergeBlock(data, { keep, drop });
    };
    expect(block(task("a", "X y"), task("b", "X y"))).toBeNull();
    expect(block(task("a", "X y"), task("b", "X y"), task("c", "Sub", { parent_id: "b" }))).toContain("has subtasks");
    expect(block(task("a", "X y"), task("b", "X y", { due: { date: MON, is_recurring: true } }))).toContain("repeats");
    expect(block(task("a", "X y", { labels: ["suggested"] }), task("b", "X y"))).toContain("suggestion");
  });
});
