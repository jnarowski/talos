import { describe, expect, it } from "vitest";
import type { Task } from "../widgets/todoist";
import { type Card, type ChangeCard, type LingerCard, type Proposal, type Selection, buildCards, chipText, exitAct, findTargets, mergeAct, rejectAct } from "./queue";
import type { Reviews } from "./review";
import { FRI, MON, OLD, THU, TODAY, TUE, WED, context, event, minutes, task } from "./testing";
import { type PlanData, planTasks } from "./weekPlan";

const reviews: Reviews = { reviewed: {}, parked: {}, ignored: [], apart: [], ideas: [], linger: null };
const make = (tasks: Task[], proposals: Record<string, Proposal> = {}, extra: Partial<Selection> = {}, data: Partial<PlanData> = {}) => {
  const ctx = context(tasks, data);
  const all = planTasks(ctx.data);
  const s: Selection = { monday: MON, proposals, reviews, settled: new Set(), tidied: 0, asked: new Set(), ...extra };
  const targets = findTargets(ctx, all, s);
  return { targets, cards: buildCards(ctx, all, targets, s, ["quick", "someday"], () => false), waiting: buildCards(ctx, all, targets, s, [], () => true) };
};
const ids = (tasks: { id: string }[]) => tasks.map((t) => t.id);
const chips = (cards: Card[]) => cards.map((c) => [c.group, c.task.id, c.kind === "change" ? chipText(c.chips) : c.kind]);
const p1 = { priority: 4, added_at: OLD };

describe("findTargets", () => {
  it("puts each task in one list", () => {
    const { targets } = make([
      task("s", { project_id: "agent", labels: ["suggested"] }),
      task("i", { project_id: "in" }), task("i-sub", { project_id: "in", parent_id: "i" }), task("i-later", { project_id: "in", labels: ["Someday"] }),
      task("dl", { deadline: { date: THU } }), task("dl-planned", { deadline: { date: THU }, due: { date: WED }, duration: minutes(15) }), task("dl-far", { deadline: { date: "2027-02-01" } }),
      task("late", { due: { date: "2026-12-10" } }), task("unestimated", { due: { date: TUE } }), task("after", { due: { date: "2027-02-10" }, deadline: { date: "2027-02-01" } }), task("p1", p1), task("ben", { ...p1, labels: ["People - Ben"] }),
      task("bot", { project_id: "agent" }), task("daily", { due: { date: MON, is_recurring: true } }), task("left", { due: { date: "2026-12-23" } }),
    ]);
    expect([ids(targets.suggested), ids(targets.inbox)]).toEqual([["s"], ["i"]]);
    expect(targets.tidy.map((t) => [t.task.id, t.reason])).toEqual([
      ["late", "late for over a week"],
      ["unestimated", "due this week with no estimate"],
      ["after", "planned after its deadline"],
      ["p1", "an old P1 with no date"],
    ]);
    expect(ids(targets.week)).toEqual(["dl", "dl-planned", "left"]);
  });
  it("plans deadlines first, then goals, then what's due, then other P1s and P2s", () => {
    const goal = { project_id: "qf", section_id: "ship" };
    const { targets } = make([task("p2", { priority: 3 }), task("p1", { priority: 4 }), task("p3", { priority: 2 }), task("due", { due: { date: "2026-12-24" } }), task("g3", goal), task("g1", { ...goal, priority: 4 }), task("dl", { deadline: { date: FRI } })]);
    expect(ids(targets.week)).toEqual(["dl", "g1", "g3", "due", "p1", "p2"]);
  });
  it("doesn't fill up again as you decide", () => {
    const tasks = [...Array.from({ length: 12 }, (_, i) => task(`g${i}`, { labels: ["goal:ship"] })), ...Array.from({ length: 6 }, (_, i) => task(`u${i}`, { priority: 4 }))];
    const first = make(tasks).targets.week;
    expect(ids(first)).toEqual(["g0", "g1", "g2", "g3", "g4", "g5", "g6", "g7", "u0", "u1", "u2"]);
    const later = make(tasks, {}, { asked: new Set(ids(first)), settled: new Set(["g0", "u0"]) }).targets.week;
    expect(ids(later)).toEqual(ids(first).filter((id) => !["g0", "u0"].includes(id)));
    const messy = Array.from({ length: 30 }, (_, i) => task(`m${i}`, { due: { date: "2026-11-01" } }));
    expect([make(messy).targets.tidy.length, make(messy, {}, { tidied: 4 }).targets.tidy.length, make(messy, {}, { tidied: 20 }).targets.tidy.length]).toEqual([15, 11, 0]);
  });
  it("leaves tasks you kept or ignore alone", () => {
    const tasks = [task("a", { due: { date: "2026-12-10" } }), task("b", { ...p1, section_id: "admin" })];
    const kept: Reviews = { ...reviews, reviewed: { a: TODAY }, ignored: ["admin"] };
    expect(make(tasks, {}, { reviews: kept }).targets.tidy).toEqual([]);
  });
  it("takes the week's lingering tasks, but not one another list has", () => {
    const linger = { monday: MON, picked: { a: "Task a", b: "Task b", c: "Before" }, cleared: 0, count: 3, before: null, streak: 0 };
    const tasks = [task("a", { added_at: OLD }), task("b", { ...p1 }), task("c", { added_at: OLD }), task("d", { added_at: OLD })];
    const { targets } = make(tasks, {}, { reviews: { ...reviews, linger } });
    expect([ids(targets.linger), ids(targets.lingering)]).toEqual([["a"], ["a", "b", "c", "d"]]);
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
  it("park a task without filing it under anything else", () => {
    const { cards } = make([task("i", { project_id: "in", due: { date: MON } })], { i: { remove: "someday", priority: 3, minutes: 30, place: { projectId: "work", sectionId: null } } });
    expect((cards[0] as ChangeCard).act).toEqual({ kind: "change", id: "i", change: { place: { projectId: "work", sectionId: null }, addLabels: ["someday"], day: null } });
  });
});

describe("what a decision does", () => {
  const linger = { monday: MON, picked: { a: "Task a", b: "Task b" }, cleared: 0, count: 2, before: null, streak: 0 };
  const { cards } = make(
    [task("a", { added_at: OLD }), task("b", { added_at: OLD }), task("late", { due: { date: "2026-12-10" } }), task("i", { project_id: "in" }), task("s", { labels: ["suggested"] }), task("x", { content: "Book dentist" }), task("y", { content: "Book the dentist", description: "Dr. Lee" })],
    { a: { title: "Sell the bike", remove: "someday" }, b: { remove: "done" }, late: { day: null, why: "Nothing depends on it." } },
    { reviews: { ...reviews, linger } },
  );
  const card = (id: string) => cards.find((c) => c.task.id === id)!;
  it("has three ways out of lingering, one of them Claude's", () => {
    const a = card("a") as LingerCard;
    expect([a.pick, a.sharper, a.age, (card("b") as LingerCard).pick]).toEqual(["someday", "Sell the bike", 208, "delete"]);
    expect(exitAct(a, "sharpen", [])).toEqual({ kind: "change", id: "a", change: { title: "Sell the bike" }, note: "Reviewed: rewritten from “Task a”." });
    expect(exitAct(a, "someday", [])).toEqual({ kind: "change", id: "a", change: { addLabels: ["Someday"] }, note: "Reviewed: moved to Someday." });
    expect(exitAct(a, "delete", [])).toEqual({ kind: "delete", id: "a" });
  });
  it("writes down a rejection only where it would come back", () => {
    expect(rejectAct(card("i"))).toBeNull();
    expect(rejectAct(card("a"))).toEqual({ kind: "change", id: "a", change: {}, note: "Reviewed: fine where it is." });
    expect(rejectAct(card("s"))).toEqual({ kind: "close", id: "s", outcome: "dismissed", note: "Dismissed." });
    expect(rejectAct(card("late"))).toEqual({ kind: "change", id: "late", change: {}, note: "Reviewed: left as it is. Claude suggested no date: Nothing depends on it." });
    expect(rejectAct(card("x"))).toEqual({ kind: "change", id: "x", change: {}, note: "Not the same as “Book the dentist”." });
  });
  it("merges one into the other", () => {
    const x = card("x");
    expect(x.kind === "merge" && mergeAct(x.pair)).toEqual({ kind: "merge", id: "y", into: "x", change: { description: "Dr. Lee" }, note: null });
  });
});
