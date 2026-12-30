import { type Outcome, SUGGESTED, decidedLabels, hasLabel, sameLabel } from "../widgets/agentLabels";
import { findPlace, fromTask } from "../widgets/pendingTasks";
import { type SyncCommand, type Task, fetchTasksById, movedDue, syncCommands } from "../widgets/todoist";
import { type PlanData, inboxId, subtasksOf } from "./weekPlan";

/** What approving or rejecting one card does in Todoist, and how to take it back. */

export type Place = { projectId: string; sectionId: string | null };

/** What changes about a task. A day of null takes its date off. */
export type Change = {
  title?: string;
  place?: Place;
  /** As Todoist has it: 4 is P1. */
  priority?: number;
  addLabels?: string[];
  dropLabels?: string[];
  minutes?: number;
  day?: string | null;
  description?: string;
  deadline?: string;
};

export type Act = { id: string } & (
  | { kind: "change"; change: Change; note?: string }
  /** Make a real task out of a suggestion, and close the suggestion. */
  | { kind: "accept"; change: Change }
  /** A task that isn't in Todoist yet. Its id is only the screen's until then. */
  | { kind: "add"; change: Change }
  /** A suggestion keeps a label saying how it ended, so agents learn from it. */
  | { kind: "close"; outcome: "done" | "dismissed"; note?: string }
  | { kind: "delete" }
  /** Give `into` what it's missing, then let this one go. */
  | { kind: "merge"; into: string; change: Change; note: string | null }
);

/** `made` is the new task's id, when there is one. */
type Saved = { undo: SyncCommand[]; made?: string };

export const blankTask = (id: string): Task => ({ id, content: "", description: "", priority: 1, due: null, labels: [] });

const PHRASE = /^Due: .*\n?/m;
const WHERE = /^Where: .*\n?/m;

/** Where a suggestion says it belongs, when that place exists. */
export const suggestedPlace = (data: PlanData, t: Task): Place | undefined => findPlace(fromTask(t).where, data.projects, data.sections);

/** The task as it is after `c`. */
function applyChange(t: Task, c: Change): Task {
  const kept = (t.labels ?? []).filter((l) => !c.dropLabels?.some((d) => sameLabel(d, l)));
  return {
    ...t,
    content: c.title ?? t.content,
    priority: c.priority ?? t.priority,
    description: c.description ?? t.description,
    labels: [...kept, ...(c.addLabels ?? []).filter((l) => !kept.includes(l))],
    deadline: c.deadline ? { date: c.deadline } : t.deadline,
    duration: c.minutes ? { amount: c.minutes, unit: "minute" } : t.duration,
    // Without a date a repeating task would stop repeating.
    due: c.day === undefined || (c.day === null && t.due?.is_recurring) ? t.due : c.day === null ? null : movedDue(t.due, c.day),
    ...(c.place && { project_id: c.place.projectId, section_id: c.place.sectionId }),
  };
}

/** Todoist can't move a task between workspaces, or between one and your own projects. */
function crossesWorkspace(data: PlanData, from: string | undefined, to: Place | undefined): boolean {
  const workspace = (id: string | undefined) => data.projects.find((p) => p.id === id)?.workspace_id ?? null;
  return to !== undefined && workspace(to.projectId) !== workspace(from);
}

/** Something gets deleted, which Todoist can't undo. */
export function isFinal(data: PlanData, act: Act): boolean {
  if (act.kind === "delete" || act.kind === "merge") return true;
  return act.kind === "change" && crossesWorkspace(data, data.tasks.find((t) => t.id === act.id)?.project_id, act.change.place);
}

/** The tasks as they'll be, to show before Todoist answers. */
export function applyAct(data: PlanData, act: Act): Task[] {
  const change = (id: string, c: Change) => (t: Task) => (t.id === id ? applyChange(t, c) : t);
  if (act.kind === "change") return data.tasks.map(change(act.id, act.change));
  if (act.kind === "add") return [...data.tasks, { project_id: inboxId(data), ...applyChange(blankTask(act.id), act.change) }];
  if (act.kind === "accept") {
    const from = data.tasks.find((t) => t.id === act.id);
    const place = act.change.place ?? (from && suggestedPlace(data, from)) ?? { projectId: inboxId(data) ?? "", sectionId: null };
    return data.tasks.map(change(act.id, { ...act.change, place, dropLabels: [SUGGESTED] }));
  }
  const left = data.tasks.filter((t) => t.id !== act.id);
  return act.kind === "merge" ? left.map(change(act.into, act.change)) : left;
}

type Step = { command: SyncCommand; undo: (ids: Record<string, string>) => SyncCommand[] };

const command = (type: string, args: Record<string, unknown>): SyncCommand => ({ type, uuid: crypto.randomUUID(), args });
const step = (type: string, args: Record<string, unknown>, undo: SyncCommand[] = []): Step => ({ command: command(type, args), undo: () => undo });

/** Run every step or none: what went through is taken back when another one fails. */
async function run(steps: Step[]): Promise<{ undo: SyncCommand[]; ids: Record<string, string> }> {
  const { failed, ids } = await syncCommands(steps.map((s) => s.command));
  const undo = steps
    .filter((s) => !failed.has(s.command.uuid))
    .reverse()
    .flatMap((s) => s.undo(ids));
  if (failed.size) {
    await syncCommands(undo);
    throw new Error([...failed.values()][0]);
  }
  return { undo, ids };
}

/** Run `next` after `done`, taking `done` back when it fails. */
async function then(done: { undo: SyncCommand[] }, next: Step[]): Promise<SyncCommand[]> {
  try {
    return [...(await run(next)).undo, ...done.undo];
  } catch (e) {
    await syncCommands(done.undo);
    throw e;
  }
}

function noteStep(itemId: string, content: string): Step {
  const { uuid, ...rest } = command("note_add", { item_id: itemId, content });
  return { command: { ...rest, uuid, temp_id: uuid }, undo: (ids) => [command("note_delete", { id: ids[uuid] ?? uuid })] };
}

/** Change a task in place, writing only what's different. */
function changeSteps(before: Task, change: Change, note?: string | null): Step[] {
  const after = applyChange(before, change);
  const [update, back]: Record<string, unknown>[] = [{}, {}];
  for (const key of ["content", "description", "priority", "labels", "due", "deadline", "duration"] as const) {
    if (JSON.stringify(after[key] ?? null) === JSON.stringify(before[key] ?? null)) continue;
    update[key] = after[key] ?? null;
    back[key] = before[key] ?? (key === "description" ? "" : key === "labels" ? [] : null);
  }
  const { id } = before;
  const to = (t: Task) => ({ id, ...(t.section_id ? { section_id: t.section_id } : { project_id: t.project_id }) });
  const moved = after.project_id !== before.project_id || (after.section_id ?? null) !== (before.section_id ?? null);
  return [
    ...(moved ? [step("item_move", to(after), [command("item_move", to(before))])] : []),
    ...(Object.keys(update).length ? [step("item_update", { id, ...update }, [command("item_update", { id, ...back })])] : []),
    ...(note ? [noteStep(id, note)] : []),
  ];
}

function closeSteps(t: Task, outcome: Outcome, note?: string): Step[] {
  const { id, labels = [] } = t;
  const ended = decidedLabels(labels, outcome);
  return [
    ...(note ? [noteStep(id, note)] : []),
    ...(outcome !== "done" && hasLabel(t, SUGGESTED) ? [step("item_update", { id, labels: ended }, [command("item_update", { id, labels })])] : []),
    step("item_close", { id }, [command("item_uncomplete", { id })]),
  ];
}

/** One id per new task until it's surely in Todoist, so trying again can't create it twice. */
const newIds = new Map<string, string>();

function addStep(from: string, t: Task, due: object | null | undefined): Step {
  const uuid = newIds.get(from) ?? crypto.randomUUID();
  newIds.set(from, uuid);
  const args = {
    content: t.content,
    description: t.description ?? "",
    priority: t.priority,
    labels: t.labels ?? [],
    ...(t.project_id && { project_id: t.project_id }),
    ...(t.section_id && { section_id: t.section_id }),
    ...(due && { due }),
    ...(t.deadline && { deadline: { date: t.deadline.date } }),
    ...(t.duration && { duration: t.duration }),
  };
  const undo = (ids: Record<string, string>) => {
    newIds.delete(from);
    return [command("item_delete", { id: ids[uuid] ?? uuid })];
  };
  return { command: { type: "item_add", uuid, temp_id: uuid, args }, undo };
}

async function accept(data: PlanData, t: Task, asked: Change): Promise<Saved> {
  const place = asked.place ?? suggestedPlace(data, t);
  const change = place ? { ...asked, place } : asked;
  const notes = place ? (t.description ?? "").replace(WHERE, "") : (t.description ?? "");
  const { project_id: _p, section_id: _s, ...own } = t;
  const task = applyChange({ ...own, labels: (t.labels ?? []).filter((l) => !sameLabel(l, SUGGESTED)) }, change);
  const phrase = change.day === undefined ? fromTask(t).due : undefined;
  const add = (due: object | null | undefined, description: string | undefined) => run([addStep(t.id, { ...task, description }, due)]);
  const added = await add(phrase ? { string: phrase } : task.due, notes.replace(PHRASE, "").trim()).catch((e) => {
    // Agents sometimes write a due date Todoist can't read ("start of next sprint"). Add it without one, keeping the phrase.
    if (phrase) return add(null, notes);
    throw e;
  });
  const undo = await then(added, closeSteps(t, "approved"));
  return { undo, made: Object.values(added.ids)[0] };
}

/** The task again, in another workspace. The original goes once this exists. */
async function copyAcross(data: PlanData, t: Task, change: Change, note?: string): Promise<Saved> {
  const comments = data.comments[t.id] ?? [];
  if (subtasksOf(data, t.id) || (t.note_count ?? 0) > comments.length || comments.some((c) => c.file_attachment))
    throw new Error("it has subtasks, files or notes that can’t move to another workspace. Move it in Todoist");
  const task = applyChange(t, change);
  const add = addStep(t.id, task, task.due);
  const copy = await run([add, ...[...comments.map((c) => c.content), ...(note ? [note] : [])].map((text) => noteStep(add.command.uuid, text))]);
  await then(copy, [step("item_delete", { id: t.id })]);
  return { undo: [], made: copy.ids[add.command.uuid] };
}

/** Write one decision. Throws when it didn't save, with everything as it was. */
export async function saveAct(data: PlanData, act: Act): Promise<Saved> {
  if (act.kind === "add") {
    const task = applyChange(blankTask(act.id), act.change);
    const { undo, ids } = await run([addStep(act.id, task, task.due)]);
    return { undo, made: Object.values(ids)[0] };
  }
  const fresh = new Map((await fetchTasksById(act.kind === "merge" ? [act.id, act.into] : [act.id])).map((t) => [t.id, t]));
  const t = fresh.get(act.id);
  if (!t) throw new Error("it’s no longer open in Todoist");
  switch (act.kind) {
    case "change":
      return crossesWorkspace(data, t.project_id, act.change.place) ? copyAcross(data, t, act.change, act.note) : { undo: (await run(changeSteps(t, act.change, act.note))).undo };
    case "accept":
      return accept(data, t, act.change);
    case "close":
      return { undo: (await run(closeSteps(t, act.outcome, act.note))).undo };
    case "delete":
      await run([step("item_delete", { id: t.id })]);
      return { undo: [] };
    case "merge": {
      const into = fresh.get(act.into);
      if (!into) throw new Error("the task it goes into is no longer open in Todoist");
      if ((t.note_count ?? 0) > (data.comments[t.id]?.length ?? 0) || subtasksOf(data, t.id)) throw new Error("it changed in Todoist since you opened this");
      const kept = await run(changeSteps(into, act.change, act.note));
      await then(kept, hasLabel(t, SUGGESTED) ? closeSteps(t, "dismissed") : [step("item_delete", { id: t.id })]);
      return { undo: [] };
    }
  }
}

export async function undoAct(undo: SyncCommand[]): Promise<void> {
  const { failed } = await syncCommands(undo);
  if (failed.size) throw new Error([...failed.values()][0]);
}
