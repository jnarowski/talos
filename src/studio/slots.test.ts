import { describe, expect, it } from "vitest";
import type { CalEvent } from "../widgets/calendar";
import type { Task } from "../widgets/todoist";
import { updateCommands } from "./savePlan";
import { findSlots, takeSlot } from "./slots";
import { type PlanContext, type PlanDraft, emptyDraft, hasPlanChanges, planTasks } from "./weekPlan";

// Monday to Friday, 9 to 12.
const [MON, TUE, WED, THU, FRI] = ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01"];
const task = (id: string, extra: Partial<Task> = {}): Task => ({ id, content: `Task ${id}`, priority: 1, due: null, labels: [], project_id: "work", ...extra });
const by = (id: string, date: string, minutes = 60, extra: Partial<Task> = {}) => task(id, { deadline: { date }, duration: { amount: minutes, unit: "minute" }, ...extra });
const event = (day: string, from: string, to: string, extra: Partial<CalEvent> = {}): CalEvent => ({ id: `${day}${from}`, title: "Meeting", start: new Date(`${day}T${from}`).getTime(), end: new Date(`${day}T${to}`).getTime(), allDay: false, calendar: "Work", color: "", optional: false, ...extra }) as CalEvent;
const make = (tasks: Task[], events: CalEvent[] = [], now = `${MON}T08:00`): PlanContext => ({
  data: { tasks, projects: [{ id: "work", name: "Work" }], sections: [], comments: {}, events, goals: [] },
  hours: { start: 9, end: 12, includeWeekend: false },
  now: new Date(now),
});
const find = (ctx: PlanContext, options: { p1?: string[]; draft?: PlanDraft; monday?: string; calendar?: boolean } = {}) => {
  const draft = options.draft ?? emptyDraft();
  return findSlots(ctx, draft, planTasks(ctx.data, draft), options.monday ?? MON, options.p1 ?? [], options.calendar ?? true);
};
const slots = (...args: Parameters<typeof find>) => find(...args).map((n) => [n.task.id, n.slot?.day ?? null, n.slot?.start ?? null]);

describe("findSlots", () => {
  it("gives each task its own gap: earliest deadline first, then priority", () => {
    const ctx = make([by("fri", FRI, 60, { priority: 4 }), by("wed-low", WED), by("wed-high", WED, 60, { priority: 3 })], [event(MON, "09:00", "10:00")]);
    expect(slots(ctx)).toEqual([["wed-high", MON, 600], ["wed-low", MON, 660], ["fri", TUE, 540]]);
  });
  it("uses the deadline day only when nothing is open before it", () => {
    const busy = [MON, TUE].map((d) => event(d, "09:00", "12:00"));
    expect(slots(make([by("a", WED)], busy))).toEqual([["a", WED, 540]]);
    expect(slots(make([by("a", THU)], [event(MON, "00:00", "23:59", { allDay: true, title: "Holiday" })]))).toEqual([["a", TUE, 540]]);
  });
  it("leaves out what's already planned in time, next week, past or repeating", () => {
    const ctx = make([
      by("planned", THU, 60, { due: { date: WED } }), by("too-late", TUE, 60, { due: { date: THU } }), by("next", "2027-01-05"),
      by("past", "2026-12-20"), by("repeats", THU, 60, { due: { date: "2026-12-20", is_recurring: true } }), task("none"),
    ]);
    expect(slots(ctx).map(([id]) => id)).toEqual(["too-late"]);
  });
  it("puts P1s after deadlines and keeps a third of the day open", () => {
    const ctx = make([task("p1", { priority: 4, duration: { amount: 60, unit: "minute" } }), task("p2", { priority: 4, duration: { amount: 60, unit: "minute" } }), by("low", TUE)]);
    // Two of the three hours on Monday are taken after the first P1.
    expect(slots(ctx, { p1: ["p1", "p2"] })).toEqual([["low", MON, 540], ["p1", MON, 600], ["p2", TUE, 540]]);
  });
  it("offers what could move when nothing fits, never something with a deadline", () => {
    const full = { due: { date: `${MON}T09:00:00` }, duration: { amount: 180, unit: "minute" } } as Partial<Task>;
    const ctx = make([by("a", MON), task("filler", full)]);
    const [need] = find(ctx);
    expect([need.slot, need.bump?.task.id, need.bump?.slot]).toEqual([null, "filler", { day: MON, start: 540 }]);
    const next = takeSlot(emptyDraft(), ctx, need.task, need.bump!.slot, MON, need.bump!.task);
    expect(next.places).toEqual({ a: { day: MON, start: 540 }, filler: { day: "2027-01-04", start: null } });
    expect(find(make([by("a", MON), task("filler", { ...full, deadline: { date: MON } })]))[0].bump).toBeNull();
  });
  it("uses what's left of this week when planning the next one on a Friday", () => {
    const ctx = make([by("today", FRI), by("next", "2027-01-05")], [], `${FRI}T10:10`);
    expect(slots(ctx, { monday: "2027-01-04" })).toEqual([["today", FRI, 615], ["next", "2027-01-04", 540]]);
  });
  it("suggests no time without the calendar", () => {
    expect(slots(make([by("a", FRI)]), { calendar: false })).toEqual([["a", null, null]]);
  });
});

it("saves an accepted slot as the due time, and leaves the deadline alone", () => {
  const ctx = make([by("a", FRI)]);
  const [need] = find(ctx);
  const draft = takeSlot(emptyDraft(), ctx, need.task, need.slot!, MON);
  expect(hasPlanChanges(draft)).toBe(false);
  expect(find(ctx, { draft })).toEqual([]);
  const saved = planTasks(ctx.data, draft)[0];
  expect(updateCommands(saved, ctx.data.tasks[0], draft).map((c) => c.args)).toEqual([{ id: "a", due: { date: `${MON}T09:00:00` } }]);
});
