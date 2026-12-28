// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import type { Task } from "../widgets/todoist";
import { type Reviews, backlog, longParked, markReviewed, pickWeek, readReviews, trackParked, unplannedP1, weekSummary, writeReviews } from "./review";
import { applyIdeas, bringBack, cleanupGroups, markTidied, parkAll, resolve, setEdit, tidyGroups } from "./tidy";
import { type PlanData, type PlanDraft, changedTasks, emptyDraft, planByFriday, planTasks } from "./weekPlan";

const MON = "2026-12-28";
const TODAY = MON;
const OLD = "2026-06-01T10:00:00Z";
const task = (id: string, extra: Partial<Task> = {}): Task => ({ id, content: `Task ${id}`, priority: 1, due: null, labels: [], project_id: "work", added_at: OLD, ...extra });
const make = (...tasks: Task[]): PlanData => ({
  tasks,
  projects: [{ id: "inbox", name: "Inbox", inbox_project: true }, { id: "work", name: "Work" }, { id: "agent", name: "Agent" }],
  sections: [{ id: "ideas", project_id: "work", name: "Ideas" }, { id: "some", project_id: "work", name: "Maybe Someday" }],
  comments: {}, events: [], goals: [{ id: "ship", title: "Ship" }],
});
const fresh: Reviews = { reviewed: {}, parked: {}, ignored: [], apart: [], week: null };
const all = (data: PlanData, draft: PlanDraft = emptyDraft()) => planTasks(data, draft);
const ids = (tasks: { id: string }[]) => tasks.map((t) => t.id);

describe("backlog", () => {
  const data = make(
    task("old"), task("older", { added_at: "2025-06-01T10:00:00Z" }), task("new", { added_at: "2026-12-10T10:00:00Z" }), task("undated-add", { added_at: undefined }),
    task("in", { project_id: "inbox" }), task("sub", { parent_id: "old" }), task("agent", { project_id: "agent" }), task("s", { labels: ["suggested"] }),
    task("parked", { labels: ["Someday"] }), task("due", { due: { date: "2027-01-04" } }), task("late", { due: { date: "2026-08-01" }, added_at: "2026-07-01T10:00:00Z" }),
    task("deadline", { deadline: { date: "2027-02-01" } }), task("repeats", { due: { date: "2026-08-01", is_recurring: true } }), task("idea", { section_id: "ideas" }),
  );
  it("is what's been filed a while with nothing coming up, the longest unseen first", () => {
    expect(ids(backlog(all(data), data, fresh, TODAY))).toEqual(["older", "old", "idea", "late"]);
  });
  it("leaves out lists you ignore, and what you kept in the last 90 days", () => {
    const reviews = { ...fresh, ignored: ["ideas"], reviewed: { old: "2026-12-01", older: "2026-09-01" } };
    expect(ids(backlog(all(data), data, reviews, TODAY))).toEqual(["late", "older"]);
    expect(backlog(all(data), data, { ...fresh, ignored: ["work"] }, TODAY)).toEqual([]);
  });
});

describe("Someday", () => {
  const data = make(task("a", { labels: ["Someday"] }), task("b", { section_id: "some", added_at: "2026-12-01T10:00:00Z" }), task("waiting", { labels: ["Waiting"] }), task("c"));
  it("counts from when a task was added on the first look, and from today after that", () => {
    const first = trackParked({ ...fresh, parked: null }, all(data), TODAY);
    expect(first.parked).toEqual({ a: "2026-06-01", b: "2026-12-01" });
    expect(ids(longParked(all(data), first, TODAY))).toEqual(["a"]);
    const parked = make(...data.tasks.slice(1, 3), task("c", { labels: ["Someday"] }));
    const later = trackParked(first, all(parked), TODAY);
    expect(later.parked).toEqual({ b: "2026-12-01", c: TODAY });
    expect(trackParked(later, all(parked), "2027-01-10")).toBe(later);
  });
  it("waits another 90 days once you keep it", () => {
    const reviews = { ...fresh, parked: { a: "2026-06-01" }, reviewed: { a: TODAY } };
    expect(longParked(all(data), reviews, "2027-03-01").map((t) => t.id)).not.toContain("a");
    expect(ids(longParked(all(data), reviews, "2027-03-29"))).toContain("a");
  });
  it("comes back without its label or section", () => {
    const [a, b] = all(data);
    const back = bringBack(bringBack(emptyDraft(), a), b);
    expect(all(data, back).slice(0, 2)).toMatchObject([{ task: { labels: [] } }, { section: null, project: "Work" }]);
  });
  it("parks a list without taking Claude's other ideas", () => {
    const list = make(task("a", { labels: ["quick"] }), task("late", { due: { date: "2026-08-01" } }));
    const { draft } = applyIdeas(emptyDraft(), list, all(list), [{ id: "a", title: "Better", priority: 2, minutes: 30, remove: "someday" }], []);
    const next = parkAll(draft, all(list, draft), ["someday"]);
    expect(all(list, next)).toMatchObject([{ title: "Task a", minutes: null, task: { priority: 1, labels: ["quick", "someday"] } }, { place: { day: null } }]);
    expect(changedTasks(list, next, MON)).toHaveLength(2);
  });
});

it("picks P1s nothing is planned for, goals first, but not someone else's", () => {
  const p1 = (id: string, extra: Partial<Task> = {}) => task(id, { priority: 4, ...extra });
  const data = make(p1("rug"), p1("goal", { labels: ["goal:ship"] }), p1("ben", { labels: ["People - Ben"] }), p1("later", { labels: ["Someday"] }), p1("set", { due: { date: "2026-12-30" } }), p1("dl", { deadline: { date: "2026-12-30" } }), task("p4"));
  expect(ids(unplannedP1(all(data), fresh, TODAY))).toEqual(["goal", "rug"]);
});

describe("the week's picks", () => {
  const many = (prefix: string, n: number) => all(make(...Array.from({ length: n }, (_, i) => task(`${prefix}${i}`))));
  it("stops at 15, leaves room for what Claude flags, and doesn't refill as you finish", () => {
    const none = { urgent: [], backlog: [], someday: [], p1: [] };
    const first = pickWeek(fresh, MON, { ...none, urgent: many("u", 2), backlog: many("b", 40), p1: many("p", 9), someday: many("s", 9) });
    expect([first.week!.decide.length, first.week!.p1.length, first.week!.someday.length]).toEqual([10, 3, 5]);
    // Everything was decided, and more is waiting.
    expect(pickWeek(first, MON, { ...none, backlog: many("x", 40), p1: many("y", 9) })).toBe(first);
    const flagged = pickWeek(first, MON, { ...none, urgent: many("f", 30) });
    expect(flagged.week!.decide).toHaveLength(15);
    expect(flagged.week!.decide.slice(0, 10)).toEqual(first.week!.decide);
    expect(pickWeek(flagged, "2027-01-04", { ...none, backlog: many("x", 1) }).week!.decide).toEqual(["x0"]);
  });
  it("sums up once all of it is decided", () => {
    const data = make(task("a"), task("b"), task("c"), task("d"));
    const week = { monday: MON, decide: ["a", "b", "c", "d"], someday: [], p1: [] };
    const tasks = all(data);
    let draft = parkAll(emptyDraft(), [tasks[0]], []);
    draft = markTidied(planByFriday(draft, "b", MON), "b");
    draft = resolve(draft, "c", "deleted");
    expect(weekSummary(week, all(data, draft), draft, TODAY)).toBeNull();
    draft = markTidied(draft, "d");
    expect(weekSummary(week, all(data, draft), draft, TODAY)).toBe("4 decided: 1 to Someday, 1 this week, 1 kept, 1 done or removed");
  });
});

describe("remembering", () => {
  beforeEach(() => localStorage.clear());
  it("keeps reviews apart from the week, and forgets what you undo", () => {
    expect(readReviews()).toEqual({ reviewed: {}, parked: null, ignored: [], apart: [], week: null });
    const kept = markReviewed(fresh, ["a", "b"], [], TODAY);
    writeReviews(kept);
    expect(readReviews()).toEqual(kept);
    expect(markReviewed(kept, ["a"], [], TODAY)).toBe(kept);
    expect(markReviewed(kept, [], ["a", "zzz"], TODAY).reviewed).toEqual({ b: TODAY });
    localStorage.setItem("talos-tidy-reviews", "{oops");
    expect(readReviews().reviewed).toEqual({});
  });
});

it("shows only this week's picks to decide, and needs you for dates that can't be right", () => {
  const data = make(task("pick"), task("other"), task("late", { due: { date: "2026-08-01" } }), task("after", { due: { date: "2027-02-10" }, deadline: { date: "2027-02-01" } }));
  const groups = (decide: string[]) => tidyGroups(all(data), data, emptyDraft(), TODAY, null, [], { slots: [], decide, someday: [] }).map((g) => [g.id, ids(g.tasks)]);
  expect(groups(["pick"])).toEqual([["attention", ["pick"]]]);
  expect(groups(["pick", "after"])).toEqual([["attention", ["after", "pick"]]]);
  expect(tidyGroups(all(data), data, emptyDraft(), TODAY).flatMap((g) => ids(g.tasks))).toEqual(["late", "after"]);
});

it("cleans up one project by section", () => {
  const data = make(task("a"), task("i", { section_id: "ideas" }), task("in", { project_id: "inbox" }));
  const groups = (draft: PlanDraft) => cleanupGroups(all(data, draft), data, draft, "work").map((g) => [g.id, g.title, ids(g.tasks)]);
  expect(groups(emptyDraft())).toEqual([["list:work", "Work", ["a"]], ["list:ideas", "Ideas", ["i"]]]);
  expect(groups(markTidied(setEdit(emptyDraft(), "a", { priority: 2 }), "a"))).toEqual([["list:ideas", "Ideas", ["i"]]]);
});
