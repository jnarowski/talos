import { describe, expect, it } from "vitest";
import type { CalEvent } from "../widgets/calendar";
import type { Task } from "../widgets/todoist";
import {
  type PlanContext,
  type PlanData,
  type PlanDraft,
  addNew,
  changedTasks,
  duration,
  emptyDraft,
  sourceTasks, isLeftOver,
  moveToNextWeek,
  parseDuration,
  planDay,
  planGoals,
  planOnDay,
  planSources,
  planTasks,
  recommended,
  setMinutes,
  unplan,
  weekToPlan,
} from "./weekPlan";

const MON = "2026-12-28";
const TUE = "2026-12-29";
const hours = { start: 9, end: 15, includeWeekend: false };
const now = new Date("2026-12-26T10:00");

const task = (id: string, extra: Partial<Task> = {}): Task => ({ id, content: `Task ${id}`, priority: 1, due: null, labels: [], project_id: "p", ...extra });
const event = (title: string, day: string, from: string, to: string, extra: Partial<CalEvent> = {}): CalEvent => ({
  id: title, title, start: new Date(`${day}T${from}`).getTime(), end: new Date(`${day}T${to}`).getTime(), allDay: false, calendar: "Work", color: "", optional: false, ...extra,
});
const context = (tasks: Task[], events: CalEvent[] = [], extra: Partial<PlanData> = {}): PlanContext => ({
  data: { tasks, projects: [{ id: "p", name: "Work" }, { id: "in", name: "Inbox", inbox_project: true }], sections: [], comments: {}, events, goals: [], ...extra },
  hours,
  now,
});
const at = (ctx: PlanContext, draft: PlanDraft, id: string) => planTasks(ctx.data, draft).find((t) => t.id === id)!.place;

describe("times", () => {
  it.each([["45", 45], ["45m", 45], ["45 min", 45], ["1h", 60], ["1.5h", 90], [".5h", 30], ["1h 15m", 75], ["1h15", 75], ["1:30", 90], ["2 hours", 120]])("reads %s", (text, minutes) => {
    expect(parseDuration(text)).toBe(minutes);
  });
  it.each(["", "soon", "0", "-5", "25h", "1h banana"])("rejects %j", (text) => expect(parseDuration(text)).toBeNull());
  it("reads back what it shows", () => {
    for (const m of [15, 45, 60, 75, 90, 120]) expect(parseDuration(duration(m))).toBe(m);
  });
});

describe("weekToPlan", () => {
  it.each([["2026-12-24", "2026-12-21"], ["2026-12-25", MON], ["2026-12-26", MON], ["2026-12-27", MON], [MON, MON]])("on %s plans %s", (day, monday) => {
    expect(weekToPlan(day)).toBe(monday);
  });
});

describe("planDay", () => {
  it("counts free time around meetings, and lets optional ones and Todoist's copies through", () => {
    const events = [
      event("Standup", MON, "09:00", "09:30"),
      event("Overlap", MON, "09:15", "10:00"),
      event("Maybe", MON, "11:00", "12:00", { optional: true }),
      event("Task a", MON, "13:00", "14:00", { calendar: "Todoist" }),
    ];
    const plan = planDay(MON, events, [], hours, now);
    expect(plan.gaps).toEqual([{ start: 600, end: 900 }]);
    expect(plan.meetingMinutes).toBe(60);
    expect(plan.rows.filter((r) => r.kind === "event")).toHaveLength(3);
  });
  it("leaves out meetings you declined, and keeps the time of ones shown as free", () => {
    const plan = planDay(MON, [event("No", MON, "09:00", "10:00", { declined: true }), event("FYI", MON, "11:00", "12:00", { free: true })], [], hours, now);
    expect(plan.gaps).toEqual([{ start: 540, end: 900 }]);
    expect(plan.rows.filter((r) => r.kind === "event")).toMatchObject([{ title: "FYI", optional: true }]);
  });
  it("has no free time on a closed or past day, and starts from now today", () => {
    expect(planDay(MON, [event("Holiday", MON, "00:00", "23:59", { allDay: true })], [], hours, now)).toMatchObject({ closed: true, freeMinutes: 0 });
    expect(planDay("2026-12-25", [], [], hours, now).freeMinutes).toBe(0);
    expect(planDay(MON, [], [], hours, new Date(`${MON}T12:05`)).gaps).toEqual([{ start: 735, end: 900 }]);
  });
  it("says how far over untimed tasks put the day, but not on a closed or past one", () => {
    const plan = (day: string, minutes: number, events: CalEvent[] = []) => {
      const [t] = planTasks(context([task("a", { duration: { amount: minutes, unit: "minute" } })]).data, emptyDraft(MON));
      return planDay(day, events, [{ ...t, place: { day, start: null } }], hours, new Date(`${MON}T12:24`));
    };
    expect(plan(MON, 120, [event("Lunch", MON, "12:00", "13:00"), event("Sync", MON, "13:15", "14:00")])).toMatchObject({ untimedMinutes: 120, freeMinutes: 0, overMinutes: 45 });
    expect(plan(TUE, 360)).toMatchObject({ freeMinutes: 0, overMinutes: 0 });
    expect(plan(TUE, 120, [event("PTO", TUE, "00:00", "23:59", { allDay: true })]).overMinutes).toBe(0);
    expect(plan("2026-12-25", 120).overMinutes).toBe(0);
  });
});

describe("placing tasks", () => {
  const ctx = context([task("a", { duration: { amount: 60, unit: "minute" } }), task("b"), task("c", { duration: { amount: 360, unit: "minute" } })], [event("Standup", MON, "09:30", "10:00")]);
  it("uses the first gap that fits, or no time when none does", () => {
    let draft = planOnDay(emptyDraft(), ctx, "a", MON);
    expect(at(ctx, draft, "a")).toEqual({ day: MON, start: 600 });
    draft = planOnDay(draft, ctx, "b", MON);
    expect(at(ctx, draft, "b").start).toBe(540);
    draft = planOnDay(draft, ctx, "c", MON);
    expect(at(ctx, draft, "c")).toMatchObject({ day: MON, start: null });
  });
  it("moves to another day", () => {
    const draft = planOnDay(planOnDay(emptyDraft(), ctx, "a", MON), ctx, "a", TUE);
    expect(at(ctx, draft, "a")).toEqual({ day: TUE, start: 540 });
    expect(planDay(MON, ctx.data.events, planTasks(ctx.data, draft), hours, now).taskMinutes).toBe(0);
  });
  it("pushes later tasks along, past meetings, when one is dropped before them or gets longer", () => {
    let draft = planOnDay(emptyDraft(), ctx, "b", MON, 540);
    draft = planOnDay(draft, ctx, "a", MON, 600);
    draft = setMinutes(draft, ctx, "a", 90);
    draft = planOnDay(draft, ctx, "b", MON, 600);
    expect(at(ctx, draft, "b").start).toBe(600);
    expect(at(ctx, draft, "a").start).toBe(630);
  });
  it("moves to next week without a time", () => {
    expect(at(ctx, moveToNextWeek(emptyDraft(), "a", MON), "a")).toEqual({ day: "2027-01-04", start: null });
  });
});

describe("removing tasks", () => {
  const overdue = task("a", { due: { date: "2026-12-22" } });
  const saved = task("b", { due: { date: `${MON}T10:00:00` } });
  const daily = task("c", { due: { date: MON, is_recurring: true, string: "every day" } });
  const ctx = context([overdue, saved, daily]);
  it("puts an overdue task back where it was", () => {
    const draft = unplan(planOnDay(emptyDraft(), ctx, "a", MON), "a", overdue, MON);
    expect(changedTasks(ctx.data, draft, MON)).toEqual([]);
  });
  it("clears one that was saved in the plan", () => {
    const draft = unplan(emptyDraft(), "b", saved, MON);
    expect(changedTasks(ctx.data, draft, MON).map((t) => t.place)).toEqual([{ day: null, start: null }]);
  });
  it("puts a recurring task back on its day", () => {
    const draft = unplan(planOnDay(emptyDraft(), ctx, "c", TUE), "c", daily, MON);
    expect(at(ctx, draft, "c").day).toBe(MON);
  });
  it("drops a new task completely", () => {
    const added = addNew(emptyDraft(), { title: "New", goalId: null });
    expect(changedTasks(ctx.data, added.draft, MON)).toHaveLength(1);
    expect(changedTasks(ctx.data, unplan(added.draft, added.id, null, MON), MON)).toEqual([]);
  });
});

describe("estimates", () => {
  const ctx = context([task("a"), task("b")]);
  const guess = (id: string): PlanDraft => ({ ...emptyDraft(), minutes: { [id]: { value: 45, by: "claude" } } });
  it("keeps Claude's estimate unsaved until you plan the task or confirm the time", () => {
    expect(changedTasks(ctx.data, guess("a"), MON)).toEqual([]);
    expect(changedTasks(ctx.data, planOnDay(guess("a"), ctx, "a", MON), MON)[0]).toMatchObject({ minutes: 45, guessed: true });
    expect(changedTasks(ctx.data, setMinutes(guess("a"), ctx, "a", 45), MON)[0]).toMatchObject({ minutes: 45, guessed: false });
  });
});

describe("task lists", () => {
  const goals = [{ id: "ship", title: "Ship" }, { id: "hire", title: "Hire" }];
  const tasks = [
    task("late", { due: { date: "2026-12-20" } }),
    task("left", { due: { date: "2026-12-22" } }),
    task("goal", { project_id: "qf", section_id: "s1" }),
    task("someday", { labels: ["Someday"], due: { date: "2026-12-20" } }),
    task("urgent", { priority: 4 }),
    task("bullet", { content: "* Just a note" }),
    task("robot", { project_id: "ag" }),
    task("idea", { project_id: "ag", labels: ["suggested"] }),
    task("inbox", { project_id: "in", labels: ["quick"] }),
  ];
  const ctx = context(tasks, [], {
    projects: [{ id: "p", name: "Work" }, { id: "in", name: "Inbox", inbox_project: true }, { id: "qf", name: "Quarterly Focus" }, { id: "ag", name: "Agent" }],
    sections: [{ id: "s1", project_id: "qf", name: "Ship" }],
    goals,
  });
  const all = planTasks(ctx.data, emptyDraft());
  it("leaves out notes", () => expect(all.map((t) => t.id)).not.toEqual(expect.arrayContaining(["bullet"])));
  it("recommends everything late first, then goals, then P1, without Claude", () => {
    expect(recommended(all, ctx.data, MON, MON).map((g) => [g.id, g.tasks.map((t) => t.id)])).toEqual([
      ["left", ["late", "left"]],
      ["ship", ["goal"]],
      ["priority", ["urgent"]],
    ]);
    // Only what was due the week before.
    expect(["late", "left"].map((id) => isLeftOver(all.find((t) => t.id === id)!, MON))).toEqual([false, true]);
  });
  it("stops at five undated tasks for a goal, and leaves out what's delegated or waiting unless it has a deadline", () => {
    const labels = ["ship"];
    const big = context(
      [
        ...Array.from({ length: 9 }, (_, i) => task(`u${i}`, { labels, priority: 4 })),
        task("due", { labels, due: { date: TUE } }),
        task("handed", { labels: [...labels, "Delegated"], priority: 4 }),
        task("wait", { labels: [...labels, "Waiting"], deadline: { date: TUE } }),
      ],
      [], { goals },
    );
    const [ship] = recommended(planTasks(big.data, emptyDraft()), big.data, MON, MON);
    expect(ship.tasks.map((t) => t.id)).toEqual(["due", "wait", "u0", "u1", "u2"]);
  });
  it("keeps a late task where it is in the list when you plan it", () => {
    const [left] = recommended(planTasks(ctx.data, planOnDay(emptyDraft(), ctx, "late", MON)), ctx.data, MON, MON);
    expect(left).toMatchObject({ id: "left", tasks: [{ id: "late" }, { id: "left" }] });
  });
  it("doesn't call this week's plan left over when you look at the next one", () => {
    const draft = planOnDay(emptyDraft(), ctx, "goal", MON);
    const ids = recommended(planTasks(ctx.data, draft), ctx.data, "2027-01-04", MON).flatMap((g) => g.tasks.map((t) => t.id));
    expect(ids).not.toContain("goal");
    expect(ids).toContain("left");
  });
  it("shows your agents' work, but never recommends it", () => {
    const agent = all.filter((t) => t.agent).map((t) => t.id);
    expect(agent.length).toBeGreaterThan(0);
    expect(sourceTasks("project:ag", all, ctx.data, "2026-12-26").map((t) => t.id)).toEqual(expect.arrayContaining(agent));
    expect(recommended(all, ctx.data, MON, MON).flatMap((g) => g.tasks).filter((t) => t.agent)).toEqual([]);
  });
  it("counts each Todoist list", () => {
    const s = planSources(all, ctx.data, "2026-12-26");
    expect(s.main.map((i) => [i.name, i.count])).toEqual([["Inbox", 1], ["Overdue", 3]]);
    expect(s.projects.map((i) => i.name)).toEqual(["Work", "Quarterly Focus", "Agent"]);
    expect(s.labels.map((i) => i.name)).toEqual(["Someday", "quick"]);
  });
  it("reads goals from Quarterly Focus, with the week file's ids", () => {
    expect(planGoals(ctx.data.projects, ctx.data.sections, [{ id: "ship-it", title: "ship" }])).toEqual([{ id: "ship-it", title: "Ship" }]);
    expect(planGoals([], [], goals)).toEqual(goals);
  });
});
