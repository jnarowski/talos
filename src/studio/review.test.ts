// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import type { Task } from "../widgets/todoist";
import { type Messy, type Reviews, isLingering, isOwn, isSettled, loadMore, readReviewed, readReviews, reviewNote, trackBatch, trackParked, writeReviews } from "./review";
import { MON, OLD, TODAY, context, task as base } from "./testing";
import { type PlanTask, planTasks } from "./weekPlan";

const task = (id: string, extra: Partial<Task> = {}) => base(id, { added_at: OLD, ...extra });
const fresh: Reviews = { reviewed: {}, parked: {}, ignored: [], apart: [], ideas: [], batch: null };
const all = (...tasks: Task[]) => planTasks(context(tasks).data);
const lingers = (tasks: PlanTask[], reviews = fresh, today = TODAY) => tasks.filter((t) => isOwn(t) && isLingering(t, "in", reviews, today)).map((t) => t.id);

describe("lingering", () => {
  const tasks = all(
    task("old"), task("older", { added_at: "2025-06-01T10:00:00Z" }), task("new", { added_at: "2026-12-10T10:00:00Z" }), task("no-date-added", { added_at: undefined }),
    task("inbox", { project_id: "in" }), task("sub", { parent_id: "old" }), task("agent", { project_id: "agent" }), task("s", { labels: ["Suggested"] }),
    task("parked", { labels: ["Someday"] }), task("waiting", { labels: ["Waiting"] }), task("due", { due: { date: "2027-01-04" } }), task("late", { due: { date: "2026-08-01" }, added_at: "2026-07-01T10:00:00Z" }),
    task("deadline", { deadline: { date: "2027-02-01" } }), task("repeats", { due: { date: "2026-08-01", is_recurring: true } }), task("admin", { section_id: "admin" }),
  );
  it("is what was filed a while ago with nothing coming up", () => {
    expect(lingers(tasks)).toEqual(["old", "older", "late", "admin"]);
  });
  it("leaves out what you decided on in the last 90 days", () => {
    expect(lingers(tasks, { ...fresh, reviewed: { old: "2026-12-01", older: "2026-09-01" } })).toEqual(["older", "late", "admin"]);
  });
  it("comes back for Someday after 90 days there", () => {
    const reviews = { ...fresh, parked: { parked: "2026-09-20" } };
    expect(lingers(tasks, reviews)).toContain("parked");
    expect(lingers(tasks, reviews, "2026-12-01")).not.toContain("parked");
  });
});

it("counts Someday from when a task was added on the first look, and from today after that", () => {
  const first = trackParked({ ...fresh, parked: null }, all(task("a", { labels: ["Someday"] }), task("c")), TODAY);
  expect(first.parked).toEqual({ a: "2026-06-01" });
  const later = all(task("a", { labels: ["Someday"] }), task("c", { labels: ["Someday"] }));
  const next = trackParked(first, later, TODAY);
  expect(next.parked).toEqual({ a: "2026-06-01", c: TODAY });
  expect(trackParked(next, later, "2027-01-10")).toBe(next);
});

it("rests what you kept, until 90 days have passed or a date of its own has", () => {
  const [plain, late] = all(task("a"), task("b", { due: { date: "2026-12-10" } }));
  const reviews = { ...fresh, reviewed: { a: "2026-12-01", b: "2026-12-01" } };
  expect([isSettled(plain, reviews, TODAY), isSettled(plain, reviews, "2027-03-02"), isSettled(late, reviews, TODAY)]).toEqual([true, false, false]);
});

describe("the week's tasks to tidy up", () => {
  const messy = all(...Array.from({ length: 23 }, (_, i) => task(`t${i}`))).map((t): Messy => ({ task: t, kind: "old", problem: "old" }));
  const track = (reviews: Reviews, left: Messy[], { monday = MON, pairs = [] as string[], settledPairs = [] as string[] } = {}) =>
    trackBatch(reviews, { monday, today: TODAY, messy: left, pickable: left.filter((m) => !(m.task.id in (reviews.batch?.picked ?? {}))), pairs, settledPairs });
  const first = track(fresh, messy);
  const picked = (reviews: Reviews) => Object.keys(reviews.batch!.picked);

  it("are ten, picked once, with the score kept as they go", () => {
    expect(picked(first)).toEqual(messy.slice(0, 10).map((m) => m.task.id));
    expect(first.batch).toMatchObject({ goal: 10, cleared: 0, count: 23, before: null, streak: 0 });
    expect(track(first, messy)).toBe(first);
    const next = track(first, messy.slice(2));
    expect(next.batch).toMatchObject({ picked: first.batch!.picked, cleared: 2, count: 21 });
    // Undone, so it counts again.
    expect(track(next, messy).batch!.cleared).toBe(0);
  });
  it("grow by ten when you load more, for the same goal", () => {
    const more = loadMore(first, messy.slice(10));
    expect(picked(more)).toHaveLength(20);
    expect(picked(loadMore(more, messy.slice(20)))).toHaveLength(23);
    expect(track(more, messy.slice(12)).batch).toMatchObject({ goal: 10, cleared: 12 });
    expect(loadMore(fresh, messy)).toBe(fresh);
  });
  it("count one you rewrote in Todoist, and let it rest", () => {
    const rewritten = messy.map((m) => (m.task.id === "t0" ? { ...m, task: { ...m.task, title: "Call Ana about the garage" } } : m));
    expect(track(first, rewritten)).toMatchObject({ batch: { cleared: 1 }, reviewed: { t0: TODAY } });
    // A new title doesn't add what's missing.
    expect(track(first, rewritten.map((m) => ({ ...m, kind: "gap" as const }))).batch!.cleared).toBe(0);
  });
  it("count duplicates once you decide, but not while they wait", () => {
    expect(track(first, messy.slice(1), { pairs: ["t0|x"] }).batch).toMatchObject({ cleared: 0, count: 23 });
    expect(track(first, messy, { settledPairs: ["x|y"] }).batch!.cleared).toBe(1);
  });
  it("build a streak out of full weeks in a row", () => {
    const full = track(first, messy.slice(10));
    expect(track(full, messy.slice(10), { monday: "2027-01-04" }).batch).toMatchObject({ streak: 1, before: 13, cleared: 0 });
    expect(track(full, messy.slice(10), { monday: "2027-01-11" }).batch!.streak).toBe(0);
    expect(track(first, messy, { monday: "2027-01-04" }).batch!.streak).toBe(0);
  });
});

describe("remembering", () => {
  beforeEach(() => localStorage.clear());
  it("survives closing the window, and a broken store", () => {
    expect(readReviews()).toEqual({ ...fresh, parked: null });
    const kept = { ...fresh, reviewed: { a: TODAY }, apart: ["a|b"] };
    writeReviews(kept);
    expect(readReviews()).toEqual(kept);
    localStorage.setItem("talos-tidy-reviews", "{oops");
    expect(readReviews().reviewed).toEqual({});
  });
  it("reads what you decided on another Mac from the comments", () => {
    const comment = (content: string) => ({ id: "c", content, posted_at: "2026-12-20T18:00:00Z" });
    const reviews = readReviewed(fresh, { a: [comment(reviewNote("left as it is."))], b: [comment("Ask Tom")] });
    expect(reviews.reviewed).toEqual({ a: "2026-12-20" });
    expect(readReviewed(reviews, { a: [comment(reviewNote("left as it is."))] })).toBe(reviews);
  });
});
