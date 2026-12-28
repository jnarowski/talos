// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import type { Task } from "../widgets/todoist";
import { IGNORE_NOTE, type Reviews, isSettled, lingering, readReviewed, readReviews, reviewNote, trackLinger, trackParked, writeReviews } from "./review";
import { MON, OLD, TODAY, context, task as base } from "./testing";
import { type PlanTask, planTasks } from "./weekPlan";

const task = (id: string, extra: Partial<Task> = {}) => base(id, { added_at: OLD, ...extra });
const fresh: Reviews = { reviewed: {}, parked: {}, ignored: [], apart: [], ideas: [], linger: null };
const all = (...tasks: Task[]) => planTasks(context(tasks).data);
const lingers = (tasks: PlanTask[], reviews = fresh, today = TODAY) => lingering(tasks, "in", reviews, today).map((t) => t.id);

describe("lingering", () => {
  const tasks = all(
    task("old"), task("older", { added_at: "2025-06-01T10:00:00Z" }), task("new", { added_at: "2026-12-10T10:00:00Z" }), task("no-date-added", { added_at: undefined }),
    task("inbox", { project_id: "in" }), task("sub", { parent_id: "old" }), task("agent", { project_id: "agent" }), task("s", { labels: ["suggested"] }),
    task("parked", { labels: ["Someday"] }), task("waiting", { labels: ["Waiting"] }), task("due", { due: { date: "2027-01-04" } }), task("late", { due: { date: "2026-08-01" }, added_at: "2026-07-01T10:00:00Z" }),
    task("deadline", { deadline: { date: "2027-02-01" } }), task("repeats", { due: { date: "2026-08-01", is_recurring: true } }), task("admin", { section_id: "admin" }),
  );
  it("is what was filed a while ago with nothing coming up, the oldest first", () => {
    expect(lingers(tasks)).toEqual(["older", "old", "admin", "late"]);
  });
  it("leaves out lists you ignore, and what you decided on in the last 90 days", () => {
    expect(lingers(tasks, { ...fresh, ignored: ["admin"], reviewed: { old: "2026-12-01", older: "2026-09-01" } })).toEqual(["older", "late"]);
    expect(lingers(tasks, { ...fresh, ignored: ["work"] })).toEqual([]);
  });
  it("never brings back one you ignored, but does after any other review", () => {
    const noted = (content: string) => tasks.map((t) => (t.id === "old" ? { ...t, comments: [{ id: "c", content, posted_at: "2026-06-01T00:00:00Z" }] } : t));
    expect(lingers(noted(IGNORE_NOTE), fresh, "2028-01-01")).not.toContain("old");
    expect(lingers(noted(reviewNote("left as it is.")))).toContain("old");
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

describe("the weekly five", () => {
  const tasks = all(...Array.from({ length: 7 }, (_, i) => task(`t${i}`)));
  const track = (reviews: Reviews, left: PlanTask[], monday = MON) => trackLinger(reviews, monday, TODAY, lingering(left, "in", reviews, TODAY), left, left);
  const first = track(fresh, tasks);
  it("picks five once, and keeps the score as they go", () => {
    expect(Object.keys(first.linger!.picked)).toEqual(["t0", "t1", "t2", "t3", "t4"]);
    expect(first.linger).toMatchObject({ cleared: 0, count: 7, before: null, streak: 0 });
    expect(track(first, tasks)).toBe(first);
    const next = track(first, tasks.slice(2));
    expect(next.linger).toMatchObject({ picked: first.linger!.picked, cleared: 2, count: 5 });
    // Undone, so it counts again.
    expect(track(next, tasks).linger!.cleared).toBe(0);
  });
  it("counts one you rewrote in Todoist, and lets it rest", () => {
    const next = track(first, tasks.map((t) => (t.id === "t0" ? { ...t, title: "Call Ana about the garage" } : t)));
    expect(next).toMatchObject({ linger: { cleared: 1 }, reviewed: { t0: TODAY } });
    expect(track(next, tasks.map((t) => (t.id === "t0" ? { ...t, title: "Call Ana about the garage" } : t))).linger).toMatchObject({ cleared: 1, count: 6 });
  });
  it("builds a streak out of full weeks in a row", () => {
    const full = track(first, tasks.slice(5));
    expect(track(full, tasks.slice(5), "2027-01-04").linger).toMatchObject({ streak: 1, before: 2, cleared: 0 });
    expect(track(full, tasks.slice(5), "2027-01-11").linger!.streak).toBe(0);
    expect(track(first, tasks, "2027-01-04").linger!.streak).toBe(0);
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
