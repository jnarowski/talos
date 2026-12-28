import { describe, expect, it } from "vitest";
import type { Task } from "../widgets/todoist";
import { type Card, type ChangeCard, type Proposal, type Selection, buildCards, chipText, exitAct, findTargets, mergeAct, rejectAct } from "./queue";
import { IGNORE_NOTE, type Reviews, reviewNote, trackBatch } from "./review";
import { FRI, MON, OLD, THU, TODAY, TUE, WED, context, event, minutes, task } from "./testing";
import { type PlanData, planTasks } from "./weekPlan";

const reviews: Reviews = { reviewed: {}, parked: {}, ignored: [], apart: [], ideas: [], batch: null };
const make = (tasks: Task[], proposals: Record<string, Proposal> = {}, extra: Partial<Selection> = {}, data: Partial<PlanData> = {}) => {
  const ctx = context(tasks, data);
  const all = planTasks(ctx.data);
  const s: Selection = { monday: MON, proposals, reviews, settled: new Set(), asked: new Set(), ...extra };
  // The week's tasks to tidy up are picked first, like on the screen.
  if (!s.reviews.batch) s.reviews = trackBatch(s.reviews, { monday: MON, today: TODAY, ...findTargets(ctx, all, s), pairs: [], settledPairs: [] });
  const targets = findTargets(ctx, all, s);
  return { targets, cards: buildCards(ctx, all, targets, s, ["quick", "someday"], () => false), waiting: buildCards(ctx, all, targets, s, [], () => true) };
};
const ids = (tasks: { id: string }[]) => tasks.map((t) => t.id);
const chips = (cards: Card[]) => cards.map((c) => [c.group, c.task.id, c.kind === "change" ? chipText(c.chips) : c.kind]);
/** Has what every task needs. */
const full = { duration: minutes(30), deadline: { date: "2027-02-01" } };
const problems = (tasks: Task[], extra?: Partial<Selection>) => make(tasks, {}, extra).targets.tidy.map((m) => [m.task.id, m.problem]);

describe("findTargets", () => {
  it("puts each task in one list", () => {
    const { targets } = make([
      task("s", { project_id: "agent", labels: ["suggested"] }),
      task("i", { project_id: "in" }), task("i-sub", { project_id: "in", parent_id: "i" }), task("i-later", { project_id: "in", labels: ["Someday"] }),
      task("dl", { deadline: { date: THU } }), task("dl-planned", { deadline: { date: THU }, due: { date: WED }, duration: minutes(15) }), task("ok", full),
      task("late", { ...full, due: { date: "2026-12-10" } }), task("after", { ...full, due: { date: "2027-02-10" } }), task("passed", { ...full, deadline: { date: "2026-12-20" } }),
      task("old", { added_at: OLD }), task("bot", { project_id: "agent" }), task("left", { due: { date: "2026-12-23" } }),
    ]);
    expect([ids(targets.suggested), ids(targets.inbox)]).toEqual([["s"], ["i"]]);
    // Some of each, in turn.
    expect(targets.tidy.map((m) => [m.task.id, m.problem])).toEqual([
      ["late", "late for over a week"],
      ["old", "208 days old with nothing coming up, needs an estimate and a deadline"],
      ["after", "planned after its deadline"],
      ["passed", "its deadline has passed"],
    ]);
    // What's missing from these comes up here.
    expect(ids(targets.week)).toEqual(["dl", "dl-planned", "left"]);
    expect(targets.messy).toEqual(targets.tidy);
  });
  it("wants an estimate and a deadline on every task, except where they make no sense", () => {
    const later = { due: { date: "2027-03-01" } };
    expect(
      problems([
        task("both", later), task("deadline", { ...later, duration: minutes(30) }), task("estimate", { deadline: { date: "2027-02-01" } }), task("ok", full),
        task("daily", { due: { date: MON, is_recurring: true } }), task("daily-ok", { due: { date: MON, is_recurring: true }, duration: minutes(5) }),
        task("sofa", { labels: ["Someday"] }), task("waiting", { labels: ["Waiting"] }), task("ben", { labels: ["People - Ben"] }), task("sub", { parent_id: "ok" }), task("bot", { project_id: "agent" }),
      ]),
    ).toEqual([["estimate", "needs an estimate"], ["daily", "needs an estimate"], ["both", "needs an estimate and a deadline"], ["deadline", "needs a deadline"]]);
  });
  it("plans deadlines first, then goals, then what's due, then other P1s and P2s", () => {
    const goal = { project_id: "qf", section_id: "ship" };
    const { targets } = make([task("p2", { priority: 3 }), task("p1", { priority: 4 }), task("p3", { priority: 2 }), task("due", { due: { date: "2026-12-24" } }), task("g3", goal), task("g1", { ...goal, priority: 4 }), task("dl", { deadline: { date: FRI } })]);
    expect(ids(targets.week)).toEqual(["dl", "g1", "g3", "due", "p1", "p2"]);
    expect(ids(targets.tidy.map((m) => m.task))).toEqual(["p3"]);
  });
  it("doesn't fill up again as you decide", () => {
    const tasks = [...Array.from({ length: 12 }, (_, i) => task(`g${i}`, { labels: ["goal:ship"] })), ...Array.from({ length: 6 }, (_, i) => task(`u${i}`, { priority: 4 }))];
    const first = make(tasks).targets.week;
    expect(ids(first)).toEqual(["g0", "g1", "g2", "g3", "g4", "g5", "g6", "g7", "u0", "u1", "u2"]);
    const later = make(tasks, {}, { asked: new Set(ids(first)), settled: new Set(["g0", "u0"]) }).targets.week;
    expect(ids(later)).toEqual(ids(first).filter((id) => !["g0", "u0"].includes(id)));
  });
  it("leaves tasks you kept, ignored or put on an ignored list alone", () => {
    const tasks = [task("a", { due: { date: "2026-12-10" } }), task("b", { section_id: "admin" })];
    expect(problems(tasks, { reviews: { ...reviews, reviewed: { a: TODAY }, ignored: ["admin"] } })).toEqual([]);
    const noted = (content: string) => make([task("old", { added_at: OLD })], {}, {}, { comments: { old: [{ id: "c", content, posted_at: "2026-06-02T00:00:00Z" }] } }).targets.tidy.length;
    expect([noted(IGNORE_NOTE), noted(reviewNote("tidied up."))]).toEqual([0, 1]);
  });
  it("takes the week's picks, until one is rewritten, and has the rest ready to load", () => {
    const batch = { monday: MON, picked: { a: "Task a", b: "Before", c: "Task c" }, goal: 3, cleared: 0, count: 5, before: null, streak: 0 };
    const tasks = [task("a", { added_at: OLD }), task("b", { added_at: OLD }), task("c", { due: { date: THU } }), task("d", { added_at: OLD }), task("e", full), task("w", { due: { date: WED } })];
    const { targets } = make(tasks, {}, { reviews: { ...reviews, batch } });
    expect([ids(targets.tidy.map((m) => m.task)), ids(targets.week), ids(targets.pickable.map((m) => m.task))]).toEqual([["a", "c"], ["w"], ["d"]]);
  });
});

describe("cards", () => {
  it("say only what would change", () => {
    const place = { projectId: "work", sectionId: "admin" };
    const { cards } = make(
      [
        task("s", { project_id: "agent", labels: ["suggested"], description: "Ask first\n\nDue: friday\nFrom [Sync](https://example.com)" }),
        task("i", { project_id: "in", duration: minutes(20), labels: ["quick"] }),
        task("i2", { project_id: "in" }),
        task("late", { due: { date: "2026-12-10" } }),
        task("g", { project_id: "qf", section_id: "ship" }),
        task("stay", { due: { date: "2026-12-24" } }),
      ],
      {
        s: { place, priority: 4, minutes: 15 },
        i: { place, priority: 3, minutes: 45, labels: ["quick"], day: TUE, title: "Call Tom" },
        late: { remove: "done", place, why: "It happened." },
        g: { day: WED, minutes: 60, priority: 4 },
        stay: {},
      },
    );
    expect(chips(cards)).toEqual([
      ["suggested", "s", "#Work / Admin · P1 · 15m · due friday"],
      ["inbox", "i", "“Call Tom” · #Work / Admin · P2 · Tue"],
      ["inbox", "i2", ""],
      ["tidy", "late", "Mark done"],
      ["week", "g", "1h · Wed"],
    ]);
    expect(cards.map((c) => (c as ChangeCard).act?.kind)).toEqual(["accept", "change", undefined, "close", "change"]);
    expect((cards[4] as ChangeCard).chips.pop()).toEqual({ kind: "goal", text: "Goal: Ship" });
    // What it would add to the day: your own estimate stays.
    expect(cards.map((c) => [(c as ChangeCard).day, (c as ChangeCard).minutes])).toEqual([[null, 0], [TUE, 20], [null, 0], [null, 0], [WED, 60]]);
  });
  it("wait for Claude, except duplicates", () => {
    const { waiting } = make([task("a", { content: "Book dentist" }), task("b", { content: "Book the dentist" }), task("i", { project_id: "in" }), task("dl", { deadline: { date: THU } })]);
    expect(chips(waiting)).toEqual([["tidy", "a", "merge"]]);
  });
  it("give a deadline a day with room before it, even when Claude's is too late", () => {
    const events = [event("Offsite", MON, "09:00", "15:00")];
    const tasks = [task("dl", { deadline: { date: WED }, duration: minutes(60) }), task("full", { due: { date: TUE }, duration: minutes(330) })];
    for (const day of [undefined, THU]) {
      const { cards } = make(tasks, { dl: { day } }, {}, { events });
      expect(cards).toMatchObject([{ task: { id: "dl" }, day: WED, why: "The deadline is Wed." }]);
    }
    expect(make(tasks, { dl: { day: TUE, why: "Short." } }, {}, { events }).cards).toMatchObject([{ day: TUE, why: "Short." }]);
  });
  it("forget a day that has passed since", () => {
    expect(make([task("p", { priority: 4 })], { p: { day: "2026-12-25" } }).cards).toEqual([]);
  });
  it("park a longer-term task with no date or deadline", () => {
    const place = { projectId: "work", sectionId: null };
    const { cards } = make([task("i", { project_id: "in", due: { date: MON } })], { i: { remove: "someday", priority: 3, minutes: 30, deadline: FRI, place } });
    expect((cards[0] as ChangeCard).act).toEqual({ kind: "change", id: "i", change: { place, minutes: 30, addLabels: ["someday"], day: null } });
  });
  it("set a deadline only where one is missing or has passed, and never before the day", () => {
    const deadlineOf = (extra: Partial<Task>, proposal: Proposal) => {
      const act = (make([task("i", { project_id: "in", ...extra })], { i: proposal }).cards[0] as ChangeCard).act;
      return act?.kind === "change" ? act.change.deadline : undefined;
    };
    expect(deadlineOf({}, { deadline: THU, day: WED })).toBe(THU);
    expect(deadlineOf({ deadline: { date: "2026-12-20" } }, { deadline: THU })).toBe(THU);
    expect(deadlineOf({ deadline: { date: "2027-02-01" } }, { deadline: THU })).toBeUndefined();
    expect(deadlineOf({}, { deadline: WED, day: THU })).toBeUndefined();
    expect(deadlineOf({ due: { date: MON, is_recurring: true } }, { deadline: THU })).toBeUndefined();
    expect(deadlineOf({}, { deadline: "2026-12-25" })).toBeUndefined();
  });
  it("fill in what this week's tasks are missing, even when the day stays", () => {
    const { cards } = make([task("t", { due: { date: TUE } })], { t: { minutes: 30, deadline: THU } });
    expect(chips(cards)).toEqual([["week", "t", "30m · deadline Thu"]]);
  });
});

describe("what a decision does", () => {
  const { cards } = make(
    [
      task("a", { added_at: OLD }), task("b", { added_at: OLD }), task("sofa", { added_at: OLD }), task("i", { project_id: "in" }), task("s", { labels: ["suggested"] }),
      task("x", { content: "Book dentist" }), task("y", { content: "Book the dentist", description: "Dr. Lee" }),
    ],
    { a: { title: "Sell the bike", minutes: 30, deadline: "2027-01-15" }, b: { title: "Call Ana", minutes: 15 }, sofa: { remove: "someday" } },
  );
  const card = (id: string) => cards.find((c) => c.task.id === id)!;
  it("lets a task rest when something is still missing", () => {
    expect((card("a") as ChangeCard).act).toEqual({ kind: "change", id: "a", change: { title: "Sell the bike", minutes: 30, deadline: "2027-01-15" } });
    expect((card("b") as ChangeCard).act).toEqual({ kind: "change", id: "b", change: { title: "Call Ana", minutes: 15 }, note: "Reviewed: rewritten from “Task b”." });
    expect((card("sofa") as ChangeCard).act).toEqual({ kind: "change", id: "sofa", change: { addLabels: ["someday"] } });
  });
  it("can put a task in Someday or delete it, whatever Claude proposed", () => {
    expect(exitAct(card("a"), "someday", [])).toEqual({ kind: "change", id: "a", change: { addLabels: ["Someday"] }, note: "Reviewed: moved to Someday." });
    expect(exitAct(card("a"), "delete", [])).toEqual({ kind: "delete", id: "a" });
  });
  it("writes down a rejection only where it would come back", () => {
    expect(rejectAct(card("i"))).toBeNull();
    expect(rejectAct(card("a"))).toEqual({ kind: "change", id: "a", change: {}, note: IGNORE_NOTE });
    expect(rejectAct(card("s"))).toEqual({ kind: "close", id: "s", outcome: "dismissed", note: "Dismissed." });
    expect(rejectAct(card("x"))).toEqual({ kind: "change", id: "x", change: {}, note: "Not the same as “Book the dentist”." });
  });
  it("merges one into the other", () => {
    const x = card("x");
    expect(x.kind === "merge" && mergeAct(x.pair)).toEqual({ kind: "merge", id: "y", into: "x", change: { description: "Dr. Lee" }, note: null });
  });
});
