import { type Due, type SyncCommand, type Task, fetchTasksById, movedDue, syncCommands } from "../widgets/todoist";
import { fromTask } from "../widgets/pendingTasks";
import {
  type Outcome,
  type PlanData,
  type PlanDraft,
  type PlanTask,
  THIS_WEEK,
  changedTasks,
  editChanges,
  plainTitle,
  shownLabels,
  isRecurring,
  isPlanned,
  savedMinutes,
  savedPlace,
} from "./weekPlan";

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
export function updateCommands(t: PlanTask, fresh: Task, draft: PlanDraft, monday: string): SyncCommand[] {
  const before = savedPlace(fresh);
  const place = draft.places[t.id];
  const args: Record<string, unknown> = { id: t.id };
  const commands: SyncCommand[] = [];
  const { update, move } = editChanges(fresh, draft.edits[t.id]);
  if (move) commands.push({ type: "item_move", uuid: crypto.randomUUID(), args: { id: t.id, ...move } });
  Object.assign(args, update);
  const labelsNow = update.labels ?? fresh.labels ?? [];

  if (place) {
    if (place.day !== before.day || place.start !== before.start) {
      if (place.day) args.due = dueFor(fresh.due, place.day, place.start);
      // Without a date a recurring task would stop repeating.
      else if (!fresh.due?.is_recurring) args.due = null;
    }
    const planned = isPlanned({ ...t, place }, monday, true);
    const labels = new Set(labelsNow);
    // A recurring task comes back after it's done, so the label would never go away.
    if (planned && !isRecurring(t)) labels.add(THIS_WEEK);
    else labels.delete(THIS_WEEK);
    if (labels.size !== labelsNow.length || labelsNow.some((l) => !labels.has(l))) args.labels = [...labels];

    // The due date was when it had to be done, so keep it as the deadline when it's planned earlier or taken out.
    // One that already passed would only mark the task late forever.
    if (before.day && before.day >= monday && (place.day === null || place.day < before.day) && !before.picked && !fresh.deadline && !fresh.due?.is_recurring) {
      commands.push({ type: "item_update", uuid: crypto.randomUUID(), args: { id: t.id, deadline: { date: before.day } } });
    }
  }
  const minutes = draft.minutes[t.id];
  if (minutes && minutes.value !== savedMinutes(fresh)) args.duration = { amount: minutes.value, unit: "minute" };

  // The deadline goes first: once the due date moves, the original is gone.
  if (Object.keys(args).length > 1) commands.push({ type: "item_update", uuid: crypto.randomUUID(), args });
  return commands;
}

/** Create a task picked from an idea, typed in, or accepted from a suggestion. */
export function addCommand(t: PlanTask, draft: PlanDraft, data: PlanData, monday: string): SyncCommand {
  const added = draft.added[t.id];
  const goal = data.goals.find((g) => g.id === added.goalId);
  const section = goal && data.sections.find((s) => s.name.trim().toLowerCase() === goal.title.trim().toLowerCase());
  const labels = [...(added.edit?.labels ?? (added.suggestion ? shownLabels(added.suggestion) : [])), ...(isPlanned(t, monday, true) ? [THIS_WEEK] : [])];
  const args: Record<string, unknown> = { content: added.edit?.title ?? added.suggestion?.content ?? added.title, labels };
  if (added.suggestion) {
    args.priority = added.edit?.priority ?? added.suggestion.priority;
    // Its suggested due date gave way to the day you picked.
    args.description = (added.suggestion.description ?? "").replace(/^Due: .*\n?/m, "").trim();
  }
  if (added.edit?.projectId) Object.assign(args, { project_id: added.edit.projectId, ...(added.edit.sectionId && { section_id: added.edit.sectionId }) });
  else if (section) Object.assign(args, { project_id: section.project_id, section_id: section.id });
  if (t.place.day) args.due = dueFor(null, t.place.day, t.place.start);
  else if (!t.place.picked && added.suggestion) {
    // Only filed, so the date it was suggested for still holds.
    const due = fromTask(added.suggestion).due;
    if (due) args.due = { string: due };
  }
  if (t.minutes) args.duration = { amount: t.minutes, unit: "minute" };
  // The task's own id doubles as the command id, so a retry can't create it twice.
  return { type: "item_add", uuid: t.id, temp_id: t.id, args };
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
  const changed = changedTasks(data, draft);
  const leaving: Leaving[] = data.tasks.filter((t) => t.id in draft.outcomes).map((t) => ({ id: t.id, title: plainTitle(t.content) }));
  const ids = [...changed.flatMap((t) => (t.task ? [t.id] : (draft.added[t.id].suggestion?.id ?? []))), ...leaving.map((t) => t.id)];
  const fresh = new Map<string, Task>();
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    for (const t of await fetchTasksById(ids.slice(i, i + ID_CHUNK))) fresh.set(t.id, t);
  }

  const gone = new Set<string>();
  const owner = new Map<string, PlanTask | Leaving>();
  const commands: SyncCommand[] = [];
  for (const t of changed) {
    const current = fresh.get(t.id);
    const suggestion = draft.added[t.id]?.suggestion;
    // Finished, deleted or already accepted elsewhere since it loaded: nothing left to do.
    if (t.task ? !current : suggestion && !fresh.has(suggestion.id)) {
      gone.add(t.id);
      continue;
    }
    const mine = current ? updateCommands(t, current, draft, monday) : [addCommand(t, draft, data, monday)];
    for (const c of mine) owner.set(c.uuid, t);
    commands.push(...mine);
  }
  for (const t of leaving) {
    const current = fresh.get(t.id);
    if (!current) gone.add(t.id);
    else
      for (const c of outcomeCommands(t.id, draft.outcomes[t.id], current)) {
        owner.set(c.uuid, t);
        commands.push(c);
      }
  }
  const { failed } = await syncCommands(commands);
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
  const errors = new Map([...failed].map(([uuid, error]) => [owner.get(uuid)!, error]));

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
      ...(closing.failed.size ? ["Some accepted suggestions couldn’t be closed in Todoist, so they may show up again."] : []),
    ],
    draft: {
      ...draft,
      places: keep(draft.places),
      added: keep(draft.added),
      edits: keep(draft.edits),
      outcomes: keep(draft.outcomes),
      // What's saved doesn't need putting back when the plan is cleared.
      tidied: Object.fromEntries(Object.entries(draft.tidied).map(([id, place]) => [id, left.has(id) ? place : true])),
      // Claude's estimates and matches for tasks you didn't plan are still useful in Recommended.
      minutes: Object.fromEntries(Object.entries(draft.minutes).filter(([id]) => !saved.has(id))),
    },
  };
}
