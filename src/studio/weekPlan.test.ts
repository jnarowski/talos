import { describe, expect, it } from "vitest";
import { MON, PROJECTS, SECTIONS, TUE, context, event, task } from "./testing";
import { dayName, duration, openDay, plainTitle, planGoals, planTasks, weekDays, weekToPlan } from "./weekPlan";

it.each([["2026-12-24", "2026-12-21"], ["2026-12-25", MON], ["2026-12-26", MON], ["2026-12-27", MON], [MON, MON]])("on %s plans the week of %s", (day, monday) => {
  expect(weekToPlan(day)).toBe(monday);
});

it("shows weekend days only when you work them or have something on them", () => {
  const sunday = planTasks(context([task("a", { due: { date: "2027-01-03" } })]).data);
  expect([weekDays(MON, false, []).length, weekDays(MON, true, []).length]).toEqual([5, 7]);
  expect(weekDays(MON, false, sunday).slice(5)).toEqual(["2027-01-03"]);
});

it("says days and times in words", () => {
  expect([15, 60, 90].map(duration)).toEqual(["15m", "1h", "1h 30m"]);
  expect([dayName(TUE, MON), dayName("2027-01-14", MON)]).toEqual(["Tue", "Jan 14"]);
  expect(plainTitle("**Read** [the brief](https://example.com/a_(b))")).toBe("Read the brief");
});

describe("openDay", () => {
  const { hours, now } = context([]);
  it("counts open time around meetings, and lets optional ones and Todoist's copies through", () => {
    const events = [
      event("Standup", MON, "09:00", "09:30"),
      event("Overlap", MON, "09:15", "10:00"),
      event("Maybe", MON, "11:00", "12:00", { optional: true }),
      event("Task a", MON, "13:00", "14:00", { calendar: "Todoist" }),
    ];
    const day = openDay(MON, events, hours, now);
    expect(day).toMatchObject({ gaps: [{ start: 600, end: 900 }], openMinutes: 300 });
    expect(day.meetings).toHaveLength(3);
  });
  it("leaves out meetings you declined, and keeps the time of ones shown as free", () => {
    const day = openDay(MON, [event("No", MON, "09:00", "10:00", { declined: true }), event("FYI", MON, "11:00", "12:00", { free: true })], hours, now);
    expect(day.openMinutes).toBe(360);
    expect(day.meetings).toMatchObject([{ title: "FYI", optional: true }]);
  });
  it("has none on a closed or past day, and starts from now today", () => {
    expect(openDay(MON, [event("Holiday", MON, "00:00", "23:59", { allDay: true })], hours, now)).toMatchObject({ closed: true, openMinutes: 0 });
    expect(openDay("2026-12-25", [], hours, now).openMinutes).toBe(0);
    expect(openDay(MON, [], hours, new Date(`${MON}T12:05`)).gaps).toEqual([{ start: 735, end: 900 }]);
  });
});

describe("planTasks", () => {
  it("knows where a task is, when it's due and which goal it's for", () => {
    const [a, b] = planTasks(context([task("a", { project_id: "qf", section_id: "ship", due: { date: `${MON}T10:30:00` }, duration: { amount: 45, unit: "minute" } }), task("b", { parent_id: "a", labels: ["goal:ship"], deadline: { date: TUE } })]).data);
    expect(a).toMatchObject({ project: "Quarterly Focus", section: "Ship", goalId: "ship", day: MON, start: 630, minutes: 45, deadline: null });
    expect(b).toMatchObject({ parent: "Task a", goalId: "ship", day: null, deadline: TUE, minutes: null });
  });
  it("leaves out notes and what agents propose, and tells suggestions from agent work", () => {
    const tasks = planTasks(context([task("n", { content: "* Just a note" }), task("p", { labels: ["Proposal"] }), task("s", { project_id: "agent", labels: ["Suggested"] }), task("w", { project_id: "agent" })]).data);
    expect(tasks.map((t) => [t.id, t.suggested, t.agent])).toEqual([["s", true, false], ["w", false, true]]);
  });
  it("takes a suggested card in the board's other sections as an agent's idea for its own work", () => {
    const on = (section: string) => task(section, { project_id: "agent", section_id: section, labels: ["Suggested"] });
    const sections = ["Review", "Backlog"].map((name) => ({ id: name, project_id: "agent", name }));
    const tasks = planTasks(context([on("Review"), on("Backlog")], { sections }).data);
    expect(tasks.map((t) => [t.id, t.suggested, t.agent])).toEqual([["Review", true, false], ["Backlog", false, true]]);
  });
});

it("takes goals from the Quarterly Focus sections, or from the week file without any", () => {
  const known = [{ id: "g1", title: "ship" }, { id: "g2", title: "Hire" }];
  const parked = { id: "x", project_id: "qf", name: "Someday" };
  expect(planGoals(PROJECTS, [...SECTIONS, parked, { id: "y", project_id: "qf", name: "Sleep & Rest" }], known)).toEqual([{ id: "g1", title: "Ship" }, { id: "sleep-rest", title: "Sleep & Rest" }]);
  expect(planGoals(PROJECTS, [], known)).toEqual(known);
});
