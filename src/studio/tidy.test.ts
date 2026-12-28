import { describe, expect, it } from "vitest";
import { type Task, labelColors } from "../widgets/todoist";
import { accept, applyIdeas, filledIn, isSorted, labelRows, places, resolve, setDay, setEdit, someday, subtasksOf, tidyContext, tidyGroups, undoTidy } from "./tidy";
import { addCommand } from "./savePlan";
import { type PlanContext, type PlanData, type PlanDraft, addNew, changedTasks, clearDate, clearPlan, emptyDraft, hasPlanChanges, planOnDay, planTasks, sourceTasks, unplan } from "./weekPlan";

const MON = "2026-12-28";
const TODAY = "2026-12-26";
const task = (id: string, extra: Partial<Task> = {}): Task => ({ id, content: `Task ${id}`, priority: 1, due: null, labels: [], project_id: "work", ...extra });
const data: PlanData = {
  tasks: [
    task("s", { labels: ["suggested"], project_id: "agent", description: "Tom asked.\n\nDue: friday\nFrom [Sync](https://example.com)" }),
    task("in", { project_id: "inbox" }),
    task("sub", { project_id: "inbox", parent_id: "in" }),
    task("mine", { project_id: "inbox", priority: 3, labels: ["quick"], duration: { amount: 20, unit: "minute" } }),
    task("late", { due: { date: "2026-11-20" } }),
    task("bills", { due: { date: "2026-11-20", is_recurring: true, string: "every month" } }),
    task("recent", { due: { date: "2026-12-22" } }),
    task("w"),
    task("link", { project_id: "inbox", content: "Read [the doc](https://example.com)" }),
  ],
  projects: [{ id: "inbox", name: "Inbox", inbox_project: true }, { id: "work", name: "Work" }, { id: "agent", name: "Agent" }],
  sections: [{ id: "ship", project_id: "work", name: "Ship" }],
  comments: {}, events: [], goals: [],
};
const ctx: PlanContext = { data, hours: { start: 9, end: 15, includeWeekend: false }, now: new Date(`${TODAY}T10:00`) };
const labels = ["quick", "deep work"];
const get = (draft: PlanDraft, id: string) => planTasks(data, draft).find((t) => t.id === id)!;
const ideas = (...items: Record<string, unknown>[]) => applyIdeas(emptyDraft(), data, planTasks(data, emptyDraft()), items, labels).draft;
const groups = (draft: PlanDraft, project?: string) => tidyGroups(planTasks(data, draft), data, draft, TODAY, project).map((g) => [g.id, g.tasks.map((t) => t.id)]);

it("gives a color with three labels its own row, and puts grey last", () => {
  const colors = labelColors([["Art", "charcoal"], ["Pam", "salmon"], ["Next", "violet"], ["Ben", "salmon"], ["Ada", "salmon"], ["Errand", "red"], ["Later", "grey"], ["Someday", "taupe"]].map(([name, color]) => ({ name, color })));
  expect(labelRows([...Object.keys(colors), "Chore"], colors)).toEqual([["Ada", "Ben", "Pam"], ["Errand", "Next", "Someday"], ["Art", "Chore", "Later"]]);
  expect(labelRows(["Pam", "Later"], colors)).toEqual([["Pam", "Later"]]);
  expect(labelRows([], colors)).toEqual([]);
});

describe("tidyGroups", () => {
  it("lists suggestions, the inbox and old overdue tasks, without subtasks or repeating ones", () => {
    expect(groups(emptyDraft())).toEqual([["suggested", ["s"]], ["inbox", ["in", "mine", "link"]], ["attention", ["late"]]]);
  });
  it("adds a whole project only when asked", () => {
    expect(groups(emptyDraft(), "work")[0]).toEqual(["project", ["recent", "w"]].map((x) => (Array.isArray(x) ? ["bills", ...x] : x)));
  });
  it("keeps a task in its group while you change its project, and drops it once accepted or planned", () => {
    const moved = setEdit(emptyDraft(), "in", { projectId: "work" });
    expect(groups(moved)[1][1]).toContain("in");
    expect(groups(accept(moved, data, get(moved, "in"), MON))[1][1]).not.toContain("in");
    expect(groups(planOnDay(emptyDraft(), ctx, "late", MON)).map(([id]) => id)).not.toContain("attention");
  });
});

describe("Claude's ideas", () => {
  it("drops places and labels you don't have", () => {
    const { ideas: got } = ideas({ id: "in", place: "nope", labels: ["Quick", "made up"], priority: 9, minutes: 9999, remove: "dismiss" }, { id: "zzz", place: "work" });
    expect(got).toEqual({ in: { labels: ["quick"] } });
  });
  it("fills in only what's missing, never what Todoist has or you chose", () => {
    const draft = ideas({ id: "mine", place: "ship", priority: 1, minutes: 60, labels: ["deep work"] }, { id: "w", place: "ship", priority: 2 });
    expect(filledIn(get(draft, "mine"), draft, data)).toEqual({ projectId: "work", sectionId: "ship" });
    expect(filledIn(get(draft, "w"), draft, data)).toEqual({ priority: 3 });
    const yours = setEdit(draft, "mine", { projectId: "inbox" });
    expect(filledIn(get(yours, "mine"), yours, data)).toEqual({});
  });
  it("changes nothing until accepted", () => {
    expect(changedTasks(data, ideas({ id: "in", place: "ship", priority: 2, minutes: 30, title: "Better" }), MON)).toEqual([]);
  });
  it("doesn't rewrite a title with a link, which it can't see", () => {
    expect(ideas({ id: "link", title: "Read it" }).ideas.link).toEqual({});
  });
  it("counts a task as sorted only with a place and no doubts", () => {
    const draft = ideas({ id: "in", place: "ship" }, { id: "mine", place: "ship", duplicateOf: "w" }, { id: "link", ask: "Which doc?" });
    expect(["in", "mine", "link"].map((id) => isSorted(get(draft, id), draft, data))).toEqual([true, false, false]);
  });
});

describe("deciding", () => {
  it("files an inbox task without planning it", () => {
    const draft = ideas({ id: "in", place: "ship", priority: 2, minutes: 30, labels: ["quick"] });
    const next = accept(draft, data, get(draft, "in"), MON);
    expect(get(next, "in")).toMatchObject({ project: "Work", section: "Ship", minutes: 30, guessed: false, place: { day: null }, task: { priority: 3, labels: ["quick"] } });
    expect(hasPlanChanges(next)).toBe(false);
  });
  it("moves a task to the Agent board when you choose it", () => {
    expect(places(data, true).map((p) => p.name)).toContain("Agent");
    const next = accept(emptyDraft(), data, get(emptyDraft(), "in"), MON);
    const moved = setEdit(next, "in", { projectId: "agent", sectionId: null });
    expect(changedTasks(data, moved, MON).map((t) => [t.id, t.project])).toEqual([["in", "Agent"]]);
  });
  it("turns a suggestion into a task that shows up in its project", () => {
    const draft = ideas({ id: "s", place: "work", minutes: 15 });
    const next = accept(draft, data, get(draft, "s"), MON);
    const [added] = Object.values(next.added);
    expect(get(next, "s")).toBeUndefined();
    expect(get(next, added.id)).toMatchObject({ project: "Work", minutes: 15, place: { day: null } });
    expect(sourceTasks("project:work", planTasks(data, next), data, TODAY).map((t) => t.id)).toContain(added.id);
    expect(hasPlanChanges(next)).toBe(false);
  });
  it("keeps an accepted suggestion when you take it out of the week again", () => {
    const next = accept(emptyDraft(), data, get(emptyDraft(), "s"), MON);
    const [id] = Object.keys(next.added);
    const planned = planOnDay(next, ctx, id, MON);
    expect(hasPlanChanges(planned)).toBe(true);
    expect(get(unplan(planned, id, null, MON), id).place).toEqual({ day: null, start: null });
  });
  it("clears an old date for Someday, but not a repeating one", () => {
    const next = someday(emptyDraft(), data, get(emptyDraft(), "late"), MON, ["someday"]);
    expect(get(next, "late")).toMatchObject({ place: { day: null }, task: { labels: ["someday"] } });
    expect(someday(emptyDraft(), data, get(emptyDraft(), "bills"), MON, []).places).toEqual({});
  });
  it("sets a date, keeping the task's time", () => {
    const draft = setDay(emptyDraft(), get(emptyDraft(), "in"), "2027-01-06");
    const next = accept(draft, data, get(draft, "in"), MON);
    expect(get(next, "in").place).toEqual({ day: "2027-01-06", start: null });
    expect(changedTasks(data, next, MON).map((t) => t.id)).toEqual(["in"]);
    expect(hasPlanChanges(next)).toBe(false);
    const timed = { ...get(emptyDraft(), "late"), place: { day: "2026-11-20", start: 540 } };
    expect(setDay(emptyDraft(), timed, MON).places.late).toEqual({ day: MON, start: 540 });
    expect(setDay(emptyDraft(), timed, null).places.late).toEqual({ day: null, start: null });
  });
  it("gives a suggestion its date only once accepted", () => {
    const accepted = (day?: string | null) => {
      const draft = day === undefined ? emptyDraft() : setDay(emptyDraft(), get(emptyDraft(), "s"), day);
      expect(hasPlanChanges(draft)).toBe(false);
      expect(changedTasks(data, draft, MON)).toEqual([]);
      const next = accept(draft, data, get(draft, "s"), MON);
      expect(hasPlanChanges(next)).toBe(false);
      const [id] = Object.keys(next.added);
      expect(groups(undoTidy(next, id))).toEqual(groups(emptyDraft()));
      return addCommand(get(next, id), next, data).args.due;
    };
    expect(accepted("2027-01-06")).toEqual({ date: "2027-01-06" });
    expect(accepted()).toEqual({ string: "friday" });
    expect(accepted(null)).toBeUndefined();
  });
  it("survives clearing the plan", () => {
    let draft = ideas({ id: "late", when: "none" });
    draft = accept(draft, data, get(draft, "late"), MON);
    draft = accept(draft, data, get(draft, "s"), MON);
    draft = resolve(draft, "w", "deleted");
    const cleared = clearPlan(planOnDay(draft, ctx, "recent", MON), MON);
    expect(cleared).toMatchObject({ places: draft.places, added: draft.added, outcomes: { w: "deleted" } });
    expect(hasPlanChanges(cleared)).toBe(false);
  });
  it("takes any decision back", () => {
    for (const id of ["in", "late", "s"]) {
      const next = accept(clearDate(emptyDraft(), id), data, get(emptyDraft(), id), MON);
      const undone = undoTidy(next, Object.keys(next.added)[0] ?? id);
      expect(groups(undone)).toEqual(groups(emptyDraft()));
      expect(changedTasks(data, undone, MON)).toEqual([]);
    }
    expect(undoTidy(resolve(emptyDraft(), "in", "done"), "in").outcomes).toEqual({});
  });
});

it("gives Claude the places, labels and tasks to sort, without the Inbox or Agent", () => {
  expect(places(data).map((p) => p.name)).toEqual(["Work", "Work / Ship"]);
  const text = tidyContext(data, labels, [get(emptyDraft(), "in")]).join("\n");
  expect(text).toContain("- [ship] Work / Ship");
  expect(text).toContain("quick, deep work");
  expect(text).toContain("- [in] Task in");
  expect(subtasksOf(data, "in")).toBe(1);
});

it("keeps the description you wrote for a suggestion when it's accepted or planned", () => {
  const edited = setEdit(emptyDraft(), "s", { description: "Ask Tom first.\n\nDue: friday" });
  const draft = accept(edited, data, get(edited, "s"), MON);
  const added = planTasks(data, draft).find((t) => !t.task)!;
  expect(addCommand(added, draft, data).args).toMatchObject({ description: "Ask Tom first.", due: { string: "friday" } });
  const undated = setDay(edited, get(edited, "s"), null);
  const none = accept(undated, data, get(undated, "s"), MON);
  expect(addCommand(planTasks(data, none).find((t) => !t.task)!, none, data).args.due).toBeUndefined();
  const planned = addNew(emptyDraft(), { title: "s", goalId: null, suggestion: data.tasks[0], edit: edited.edits.s });
  expect(planned.draft.added[planned.id].suggestion?.description).toContain("Ask Tom first.");
});
