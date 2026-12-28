import { type Due, type SyncCommand, type Task, fetchTasksById, movedDue, syncCommands } from "../widgets/todoist";
import { fromTask } from "../widgets/pendingTasks";
import {
  type Edit,
  type Outcome,
  type PlanData,
  type PlanDraft,
  type PlanTask,
  changedTasks,
  editChanges,
  plainTitle,
  shownLabels,
  savedMinutes,
  savedPlace,
  withEdit,
} from "./weekPlan";
import { subtasksOf } from "./tidy";

const ID_CHUNK = 50;

export type SaveResult = {
  saved: number;
  /** What didn't save and why, for the user. */
  failed: string[];
  /** What's still to save. */
  draft: PlanDraft;
};

/** The due date for `day` and `start`, keeping a recurring task's schedule. */
export function dueFor(due: Due | null, day: string, start: number | null): Due {
  if (start === null) return due?.is_recurring ? movedDue(due, day) : { date: day };
  const time = `${String(Math.floor(start / 60)).padStart(2, "0")}:${String(start % 60).padStart(2, "0")}:00`;
  if (!due?.is_recurring) return { date: `${day}T${time}` };
  // A fixed-timezone time is stored as UTC.
  const date = due.timezone ? new Date(`${day}T${time}`).toISOString().replace(/\.\d{3}Z$/, "Z") : `${day}T${time}`;
  return movedDue({ ...due, date }, day);
}

/** Todoist writes for a task that already exists. `fresh` is the task as Todoist has it right now. */
export function updateCommands(t: PlanTask, fresh: Task, draft: PlanDraft): SyncCommand[] {
  const before = savedPlace(fresh);
  const place = draft.places[t.id];
  const args: Record<string, unknown> = { id: t.id };
  const commands: SyncCommand[] = [];
  const { update, move } = editChanges(fresh, draft.edits[t.id]);
  if (move) commands.push({ type: "item_move", uuid: crypto.randomUUID(), args: { id: t.id, ...move } });
  Object.assign(args, update);
  if (place && (place.day !== before.day || place.start !== before.start)) {
    if (place.day) args.due = dueFor(fresh.due, place.day, place.start);
    // Without a date a recurring task would stop repeating.
    else if (!fresh.due?.is_recurring) args.due = null;
  }
  const minutes = draft.minutes[t.id];
  if (minutes && minutes.value !== savedMinutes(fresh)) args.duration = { amount: minutes.value, unit: "minute" };

  if (Object.keys(args).length > 1) commands.push({ type: "item_update", uuid: crypto.randomUUID(), args });
  return commands;
}

/** Create a task picked from an idea, typed in, or accepted from a suggestion. */
export function addCommand(t: PlanTask, draft: PlanDraft, data: PlanData): SyncCommand {
  const added = draft.added[t.id];
  const goal = data.goals.find((g) => g.id === added.goalId);
  const section = goal && data.sections.find((s) => s.name.trim().toLowerCase() === goal.title.trim().toLowerCase());
  const labels = added.edit?.labels ?? (added.suggestion ? shownLabels(added.suggestion) : []);
  const args: Record<string, unknown> = { content: added.edit?.title ?? added.suggestion?.content ?? added.title, labels };
  if (added.suggestion) {
    args.priority = added.edit?.priority ?? added.suggestion.priority;
    // Its suggested due date gave way to the day you picked.
    args.description = (added.suggestion.description ?? "").replace(/^Due: .*\n?/m, "").trim();
  }
  if (added.edit?.projectId) Object.assign(args, { project_id: added.edit.projectId, ...(added.edit.sectionId && { section_id: added.edit.sectionId }) });
  else if (section) Object.assign(args, { project_id: section.project_id, section_id: section.id });
  if (t.place.day) args.due = dueFor(null, t.place.day, t.place.start);
  else if (added.suggestion) {
    // Only filed, so the date it was suggested for still holds.
    const due = fromTask(added.suggestion).due;
    if (due) args.due = { string: due };
  }
  if (t.minutes) args.duration = { amount: t.minutes, unit: "minute" };
  // The task's own id doubles as the command id, so a retry can't create it twice.
  return { type: "item_add", uuid: t.id, temp_id: t.id, args };
}

/** Todoist can't move a task between workspaces, or between one and your own projects. */
function crossesWorkspace(data: PlanData, fresh: Task, edit: Edit | undefined): boolean {
  const workspace = (id: string | undefined) => data.projects.find((p) => p.id === id)?.workspace_id ?? null;
  return edit?.projectId !== undefined && workspace(edit.projectId) !== workspace(fresh.project_id);
}

/** One id per copied task or comment, so trying again can't create it twice. */
const copyIds = new Map<string, string>();
const copyId = (id: string) => copyIds.get(id) ?? copyIds.set(id, crypto.randomUUID()).get(id)!;
/** A copy's own id in Todoist, by the id it was sent with. */
const copiedTo = new Map<string, string>();

/** The task again, in its new project. The original goes once this exists. */
function copyCommand(t: PlanTask, fresh: Task, draft: PlanDraft): SyncCommand {
  const task = withEdit(fresh, draft.edits[t.id]);
  const place = draft.places[t.id];
  const minutes = draft.minutes[t.id]?.value ?? savedMinutes(fresh);
  const uuid = copyId(t.id);
  const due = !place ? fresh.due : place.day ? dueFor(fresh.due, place.day, place.start) : fresh.due?.is_recurring ? fresh.due : null;
  const args = {
    content: task.content,
    description: task.description ?? "",
    priority: task.priority,
    labels: task.labels ?? [],
    project_id: task.project_id,
    ...(task.section_id && { section_id: task.section_id }),
    ...(due && { due }),
    ...(task.deadline && { deadline: { date: task.deadline.date } }),
    ...(minutes ? { duration: { amount: minutes, unit: "minute" } } : fresh.duration && { duration: fresh.duration }),
  };
  return { type: "item_add", uuid, temp_id: uuid, args };
}

type Leaving = { id: string; title: string };

function outcomeCommands(id: string, outcome: Outcome, fresh: Task): SyncCommand[] {
  const command = (type: string, args: Record<string, unknown> = {}) => ({ type, uuid: crypto.randomUUID(), args: { id, ...args } });
  if (outcome === "deleted") return [command("item_delete")];
  const labels = fresh.labels ?? [];
  // Agents read how a suggestion ended from its label.
  if (!labels.includes("suggested")) return [command("item_close")];
  return [command("item_update", { labels: [...labels.filter((l) => l !== "suggested"), outcome] }), command("item_close")];
}

/** Write the draft to Todoist. Whatever fails stays in the returned draft. */
export async function savePlan(data: PlanData, draft: PlanDraft, monday: string): Promise<SaveResult> {
  const changed = changedTasks(data, draft, monday);
  const leaving: Leaving[] = data.tasks.filter((t) => t.id in draft.outcomes).map((t) => ({ id: t.id, title: plainTitle(t.content) }));
  const ids = [...changed.flatMap((t) => (t.task ? [t.id] : (draft.added[t.id].suggestion?.id ?? []))), ...leaving.map((t) => t.id), ...Object.values(draft.merged).map((m) => m.into)];
  const fresh = new Map<string, Task>();
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    for (const t of await fetchTasksById(ids.slice(i, i + ID_CHUNK))) fresh.set(t.id, t);
  }

  const gone = new Set<string>();
  const owner = new Map<string, PlanTask | Leaving>();
  const commands: SyncCommand[] = [];
  const blocked = new Map<PlanTask | Leaving, string>();
  /** What may only go once what it became is safely in Todoist. */
  const last: { command: SyncCommand; needs: string }[] = [];
  /** Where a merged task ends up, when that one was merged too. */
  const endOf = (id: string): string => (draft.merged[id] ? endOf(draft.merged[id].into) : id);
  /** Comments to add: what merged tasks say, on the task they went into, and what you decided. */
  const notes: { from: PlanTask | Leaving; into: string; note: { uuid: string; text: string } }[] = [];
  /** A task that moved to another workspace is a new one there. */
  const copies = new Map<string, string>();
  for (const t of changed) {
    const current = fresh.get(t.id);
    const suggestion = draft.added[t.id]?.suggestion;
    // Finished, deleted or already accepted elsewhere since it loaded: nothing left to do.
    if (t.task ? !current : suggestion && !fresh.has(suggestion.id)) {
      gone.add(t.id);
      continue;
    }
    if (current && crossesWorkspace(data, current, draft.edits[t.id])) {
      if (subtasksOf(data, t.id) || (current.note_count ?? 0) > t.comments.length || t.comments.some((c) => c.file_attachment)) {
        blocked.set(t, "it has subtasks, files or notes that didn’t load, which can’t move to another workspace");
        continue;
      }
      const copy = copyCommand(t, current, draft);
      owner.set(copy.uuid, t);
      commands.push(copy);
      copies.set(t.id, copy.uuid);
      for (const c of t.comments) notes.push({ from: t, into: t.id, note: { uuid: copyId(c.id), text: c.content } });
      if (draft.notes[t.id]) notes.push({ from: t, into: t.id, note: draft.notes[t.id] });
      last.push({ command: { type: "item_delete", uuid: crypto.randomUUID(), args: { id: t.id } }, needs: t.id });
      continue;
    }
    const mine = current ? updateCommands(t, current, draft) : [addCommand(t, draft, data)];
    for (const c of mine) owner.set(c.uuid, t);
    commands.push(...mine);
    if (draft.notes[t.id]) notes.push({ from: t, into: t.id, note: draft.notes[t.id] });
  }
  for (const t of leaving) {
    const current = fresh.get(t.id);
    const into = draft.merged[t.id] && endOf(t.id);
    if (!current) gone.add(t.id);
    else if (into && !fresh.has(into) && !(into in draft.outcomes)) blocked.set(t, "the task it was merged into is gone from Todoist");
    else if (into) {
      const { note } = draft.merged[t.id];
      // One you decided to remove after all needs no notes.
      if (note && !["deleted", "dismissed"].includes(draft.outcomes[into])) notes.push({ from: t, into, note });
      for (const command of outcomeCommands(t.id, draft.outcomes[t.id], current)) last.push({ command, needs: into });
    } else if (draft.notes[t.id] && draft.outcomes[t.id] !== "deleted") {
      notes.push({ from: t, into: t.id, note: draft.notes[t.id] });
      for (const command of outcomeCommands(t.id, draft.outcomes[t.id], current)) last.push({ command, needs: t.id });
    } else
      for (const c of outcomeCommands(t.id, draft.outcomes[t.id], current)) {
        owner.set(c.uuid, t);
        commands.push(c);
      }
  }
  const { failed, ids: made } = await syncCommands(commands);
  // Agents sometimes write a due date Todoist can't read ("start of next sprint"). Add those without one, keeping the phrase.
  const undated = commands.flatMap((c) => {
    const suggestion = c.temp_id && failed.has(c.uuid) && draft.added[c.temp_id]?.suggestion;
    const due = c.args.due as { string?: string } | undefined;
    if (!suggestion || !due?.string) return [];
    const { due: _due, ...args } = c.args;
    return [{ ...c, args: { ...args, description: suggestion.description } }];
  });
  if (undated.length) {
    const retry = await syncCommands(undated);
    for (const c of undated) {
      const error = retry.failed.get(c.uuid);
      if (error) failed.set(c.uuid, error);
      else failed.delete(c.uuid);
    }
  }
  const errors = new Map([...blocked, ...[...failed].map(([uuid, error]) => [owner.get(uuid)!, error] as const)]);

  const unsafe = new Set([...errors.keys()].map((t) => t.id));
  for (const uuid of copies.values()) if (made[uuid]) copiedTo.set(uuid, made[uuid]);
  const ready = notes.filter((n) => !unsafe.has(n.into));
  const noted = await syncCommands(
    ready.map(({ into, note }) => {
      const copy = copies.get(into);
      return { type: "note_add", uuid: note.uuid, temp_id: note.uuid, args: { item_id: copy ? (copiedTo.get(copy) ?? copy) : into, content: note.text } };
    }),
  );
  for (const { from, note } of ready) {
    const error = noted.failed.get(note.uuid);
    if (!error) continue;
    errors.set(from, `its notes didn’t save: ${error}`);
    unsafe.add(from.id);
  }
  const goes = (l: (typeof last)[number]) => !unsafe.has(l.needs) && !unsafe.has(String(l.command.args.id));
  const originals = await syncCommands(last.filter(goes).map((l) => l.command));
  for (const { command, needs } of last) {
    const id = String(command.args.id);
    if ([draft.merged[id]?.note, draft.notes[id]].some((n) => n && noted.failed.has(n.uuid))) continue;
    const error = unsafe.has(needs) ? "the task it goes into didn’t save" : originals.failed.get(command.uuid);
    const merged = leaving.find((t) => t.id === id);
    if (error && merged) errors.set(merged, error);
  }
  // Already copied, so saving again would only make another one.
  const leftBehind = changed.filter((t) => last.some((l) => l.command.args.id === t.id && originals.failed.has(l.command.uuid)));

  // Close a suggestion only once its task exists.
  const accepted = changed.flatMap((t) => (!errors.has(t) && !gone.has(t.id) && draft.added[t.id]?.suggestion) || []);
  const closing = await syncCommands(
    accepted.flatMap((s) => [
      { type: "item_update", uuid: crypto.randomUUID(), args: { id: s.id, labels: [...(s.labels ?? []).filter((l) => l !== "suggested"), "approved"] } },
      { type: "item_close", uuid: crypto.randomUUID(), args: { id: s.id } },
    ]),
  );

  const byError = new Map<string, string[]>();
  for (const [t, error] of errors) byError.set(error, [...(byError.get(error) ?? []), t.title]);
  const left = new Set([...errors.keys()].map((t) => t.id));
  const keep = <T,>(record: Record<string, T>) => Object.fromEntries(Object.entries(record).filter(([id]) => left.has(id)));
  const saved = new Set([...changed, ...leaving].filter((t) => !left.has(t.id)).map((t) => t.id));
  return {
    saved: saved.size - gone.size,
    failed: [
      ...[...byError].map(([error, titles]) => `Not saved, still in your plan: ${titles.length > 2 ? `${titles.length} tasks` : titles.join(" and ")}: ${error}`),
      ...(leftBehind.length ? [`Copied to the new project, but still in the old one too, so delete it there: ${leftBehind.map((t) => t.title).join(", ")}`] : []),
      ...(closing.failed.size ? ["Some accepted suggestions couldn’t be closed in Todoist, so they may show up again."] : []),
    ],
    draft: {
      ...draft,
      places: keep(draft.places),
      added: keep(draft.added),
      edits: keep(draft.edits),
      outcomes: keep(draft.outcomes),
      merged: keep(draft.merged),
      notes: keep(draft.notes),
      // What's saved doesn't need putting back when the plan is cleared.
      tidied: Object.fromEntries(Object.entries(draft.tidied).map(([id, place]) => [id, left.has(id) ? place : true])),
      // Claude's estimates and matches for tasks you didn't plan are still useful in Recommended.
      minutes: Object.fromEntries(Object.entries(draft.minutes).filter(([id]) => !saved.has(id))),
    },
  };
}
