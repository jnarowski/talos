import {
  type Edit,
  type Idea,
  type Outcome,
  type PlanData,
  type PlanDraft,
  type PlanTask,
  addNew,
  clearDate,
  isParked,
  isRecurring,
  moveToNextWeek,
  planByFriday,
  sameName,
  shownLabels,
} from "./weekPlan";
import { TODOIST_COLORS } from "../widgets/todoist";
import { addDaysIso } from "./recapUtils";

const COLOR_ORDER = Object.values(TODOIST_COLORS).filter((c) => c !== TODOIST_COLORS.charcoal && c !== TODOIST_COLORS.grey);

/** Labels in rows: one for each color with three or more, then one for the other colors, then grey. In a row: palette order, then A to Z. */
export function labelRows(labels: string[], colors: Record<string, string>): string[][] {
  const rank = (l: string) => COLOR_ORDER.indexOf(colors[l]) + 1 || COLOR_ORDER.length + 1;
  const sorted = [...labels].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  const sets = [...new Set(sorted.map(rank))].map((r) => sorted.filter((l) => rank(l) === r));
  const isGrey = (set: string[]) => rank(set[0]) > COLOR_ORDER.length;
  const big = sets.filter((s) => s.length >= 3);
  const rest = sets.filter((s) => s.length < 3).flat();
  return [...big.filter((s) => !isGrey(s)), rest, ...big.filter(isGrey)].filter((row) => row.length);
}

/**
 * Tidy up: decide what's worth keeping and where it goes. Claude's ideas only fill in what a task is
 * missing, and nothing counts until you accept it. Accepted changes wait in the draft for Save plan.
 */

/** Late by more than this and it probably isn't going to happen as planned. */
const STALE_DAYS = 7;
/** The most tasks Claude looks at in one go. */
export const TIDY_BATCH = 40;

const isStale = (t: PlanTask, today: string) => t.dueDay !== null && t.dueDay < addDaysIso(today, -STALE_DAYS) && !isRecurring(t);

export type TidyGroup = { id: "suggested" | "inbox" | "attention" | "project"; title: string; tasks: PlanTask[] };

export const inboxId = (data: PlanData) => data.projects.find((p) => p.inbox_project)?.id;

/** Tasks to go through. `project` adds everything in one project, when you ask for it. */
export function tidyGroups(tasks: PlanTask[], data: PlanData, draft: PlanDraft, today: string, project: string | null = null, repeats: Map<string, PlanTask> = new Map()): TidyGroup[] {
  const inbox = inboxId(data);
  const known = new Set(data.tasks.map((t) => t.id));
  // A subtask goes where its parent goes.
  const open = tasks.filter((t) => t.task && !draft.tidied[t.id] && !(t.task.parent_id && known.has(t.task.parent_id)));
  const groupOf = (t: PlanTask): TidyGroup["id"] | null => {
    if (t.suggested) return "suggested";
    // Where Todoist has it, so a task stays in its group while you change its project.
    const saved = data.tasks.find((x) => x.id === t.id)?.project_id;
    if (saved === inbox && !isParked(t)) return "inbox";
    // What your agents work on is theirs to sort, unless you ask for the project.
    if (t.agent) return project !== null && saved === project ? "project" : null;
    const idea = draft.ideas[t.id];
    if (repeats.has(t.id) || (idea?.duplicateId && tasks.some((x) => x.id === idea.duplicateId)) || idea?.ask || idea?.remove || idea?.title) return "attention";
    // Already given a day in this plan: taken care of.
    const planned = t.place.day !== null && t.place.day >= today;
    if (isStale(t, today) && !planned) return "attention";
    return project !== null && saved === project && !isParked(t) ? "project" : null;
  };
  const byGroup = new Map<string, PlanTask[]>();
  for (const t of open) {
    const id = groupOf(t);
    if (id) byGroup.set(id, [...(byGroup.get(id) ?? []), t]);
  }
  const titles: [TidyGroup["id"], string][] = [
    ["project", data.projects.find((p) => p.id === project)?.name ?? ""],
    ["suggested", "Suggested for you"],
    ["inbox", "Inbox"],
    ["attention", "Needs attention"],
  ];
  return titles.flatMap(([id, title]) => (byGroup.has(id) ? [{ id, title, tasks: byGroup.get(id)! }] : []));
}

/** What Claude's idea adds to a task: only what's missing, and never over something you chose. */
export function filledIn(t: PlanTask, draft: PlanDraft, data: PlanData): Edit & Pick<Idea, "minutes" | "when"> {
  const idea = draft.ideas[t.id];
  const edit = draft.edits[t.id];
  const out: Edit & Pick<Idea, "minutes" | "when"> = {};
  if (t.minutes === null ? idea?.minutes : t.guessed) out.minutes = t.minutes ?? idea!.minutes;
  if (!idea || !t.task) return out;
  if (idea.projectId && !edit?.projectId && (t.suggested || t.task.project_id === inboxId(data))) {
    out.projectId = idea.projectId;
    out.sectionId = idea.sectionId ?? null;
  }
  if (idea.priority && idea.priority > 1 && edit?.priority === undefined && t.task.priority === 1) out.priority = idea.priority;
  if (idea.labels?.length && !edit?.labels && !shownLabels(t.task).length) out.labels = idea.labels;
  if (idea.title && edit?.title === undefined) out.title = idea.title;
  if (idea.when && !(t.id in draft.places) && t.dueDay && !isRecurring(t)) out.when = idea.when;
  return out;
}

export const setEdit = (draft: PlanDraft, id: string, edit: Edit): PlanDraft => ({
  ...draft,
  edits: { ...draft.edits, [id]: { ...draft.edits[id], ...edit } },
});

/** Give a task a due date, or null for none. It keeps the time it had. */
export const setDay = (draft: PlanDraft, t: PlanTask, day: string | null): PlanDraft =>
  t.suggested ? setEdit(draft, t.id, { day }) : { ...draft, places: { ...draft.places, [t.id]: { day, start: day ? t.place.start : null } } };

export const markTidied = (draft: PlanDraft, id: string): PlanDraft => ({ ...draft, tidied: { ...draft.tidied, [id]: draft.places[id] ?? true } });

/** Take Claude's idea with your own changes, and tick the task off the list. A suggestion becomes a real task. */
export function accept(draft: PlanDraft, data: PlanData, t: PlanTask, monday: string): PlanDraft {
  const { minutes, when, ...edit } = filledIn(t, draft, data);
  let next = Object.keys(edit).length ? setEdit(draft, t.id, edit) : draft;
  if (t.suggested) {
    const { day, description, ...mine } = next.edits[t.id] ?? {};
    const saved = data.tasks.find((x) => x.id === t.id)!;
    // Without a date, the one it was suggested for goes too.
    const described = { ...saved, description: description ?? saved.description };
    const suggestion = day === null ? { ...described, description: described.description?.replace(/^Due: .*\n?/m, "") } : described;
    const added = addNew(next, { title: mine.title ?? t.title, goalId: t.goalId, suggestion, edit: mine });
    next = markTidied({ ...added.draft, places: { ...added.draft.places, [added.id]: { day: day ?? null, start: null } } }, added.id);
    const value = minutes ?? t.minutes;
    return value ? { ...next, minutes: { ...next.minutes, [added.id]: { value, by: "you" } } } : next;
  }
  if (minutes) next = { ...next, minutes: { ...next.minutes, [t.id]: { value: minutes, by: "you" } } };
  if (when === "none") next = clearDate(next, t.id);
  if (when === "any") next = planByFriday(next, t.id, monday);
  if (when === "next") next = moveToNextWeek(next, t.id, monday);
  return markTidied(next, t.id);
}

/** Park it: filed where it belongs, labeled Someday, without a date. */
export function someday(draft: PlanDraft, data: PlanData, t: PlanTask, monday: string, known: string[]): PlanDraft {
  const label = known.find((l) => sameName(l, "Someday")) ?? "Someday";
  const labels = [...new Set([...(filledIn(t, draft, data).labels ?? shownLabels(t.task!)), label])];
  const labeled = setEdit(draft, t.id, t.suggested ? { labels, day: null } : { labels });
  return accept(t.suggested || !t.dueDay || isRecurring(t) ? labeled : clearDate(labeled, t.id), data, t, monday);
}

export const resolve = (draft: PlanDraft, id: string, outcome: Outcome): PlanDraft => ({
  ...draft,
  outcomes: { ...draft.outcomes, [id]: outcome },
});

/** Take back what tidying up decided about a task, so it's on the list again. */
export function undoTidy(draft: PlanDraft, id: string): PlanDraft {
  const without = <T,>(record: Record<string, T>, ...ids: (string | undefined)[]) => Object.fromEntries(Object.entries(record).filter(([k]) => !ids.includes(k)));
  if (id in draft.outcomes) {
    const next = { ...draft, outcomes: without(draft.outcomes, id), merged: without(draft.merged, id) };
    const merge = draft.merged[id];
    if (!merge) return next;
    // The task it went into goes back to how it was.
    const back = <T,>(record: Record<string, T>, value: T | undefined) => (value === undefined ? without(record, merge.into) : { ...record, [merge.into]: value });
    const { edit, place, minutes } = merge.before;
    return { ...next, edits: back(next.edits, edit), places: back(next.places, place), minutes: back(next.minutes, minutes) };
  }
  return {
    ...draft,
    tidied: without(draft.tidied, id),
    edits: without(draft.edits, id, draft.added[id]?.suggestion?.id),
    minutes: without(draft.minutes, id),
    places: without(draft.places, id),
    added: without(draft.added, id),
  };
}

/** Everything Todoist deletes along with a task. */
export function subtasksOf(data: PlanData, id: string): number {
  return data.tasks.filter((t) => t.parent_id === id).reduce((sum, t) => sum + 1 + subtasksOf(data, t.id), 0);
}

/** Clear enough to take without looking: it has a place to go, and Claude has no doubts. */
export const isSorted = (t: PlanTask, draft: PlanDraft, data: PlanData) => {
  const idea = draft.ideas[t.id];
  return !idea?.ask && !idea?.duplicate && !idea?.remove && (draft.edits[t.id]?.projectId ?? filledIn(t, draft, data).projectId) !== undefined;
};

/** Every place a task can go, by name. The Agent board only when asked: starting an agent is up to you, not Claude. */
export function places(data: PlanData, withAgent = false): { projectId: string; sectionId: string | null; name: string }[] {
  return data.projects
    .filter((p) => !p.inbox_project && (withAgent || !sameName(p.name, "Agent")))
    .flatMap((p) => [
      { projectId: p.id, sectionId: null, name: p.name },
      ...data.sections.filter((s) => s.project_id === p.id).map((s) => ({ projectId: p.id, sectionId: s.id, name: `${p.name} / ${s.name}` })),
    ]);
}

/** What Claude needs to file tasks. */
export function tidyContext(data: PlanData, labels: string[], waiting: PlanTask[]): string[] {
  const out = ["\n## Places a task can go", ...places(data).map((p) => `- [${p.sectionId ?? p.projectId}] ${p.name}`)];
  if (labels.length) out.push("\n## Labels", labels.join(", "));
  if (waiting.length) out.push("\n## To tidy", ...waiting.slice(0, TIDY_BATCH).map((t) => `- [${t.id}] ${t.title}`));
  return out;
}

const REMOVALS = ["done", "someday", "delete", "dismiss"] as const;
const WHENS = ["none", "any", "next"] as const;
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const oneOf = <T extends string>(all: readonly T[], v: unknown) => all.find((x) => x === v);

/** Read Claude's ideas. Places and labels you don't have are dropped, and nothing here changes a task yet. */
export function applyIdeas(draft: PlanDraft, data: PlanData, tasks: PlanTask[], items: Record<string, unknown>[], labels: string[]): { draft: PlanDraft; count: number } {
  const ideas = { ...draft.ideas };
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const all = places(data);
  let count = 0;
  for (const item of items) {
    const t = byId.get(String(item.id));
    if (!t?.task) continue;
    const place = all.find((p) => (p.sectionId ?? p.projectId) === item.place);
    const remove = oneOf(REMOVALS, item.remove);
    const priority = Number(item.priority);
    const minutes = Number(item.minutes);
    const idea: Idea = {
      projectId: place?.projectId,
      sectionId: place?.sectionId,
      priority: [1, 2, 3, 4].includes(priority) ? 5 - priority : undefined,
      minutes: minutes >= 5 && minutes <= 480 ? Math.round(minutes) : undefined,
      labels: Array.isArray(item.labels) ? labels.filter((l) => (item.labels as unknown[]).some((x) => typeof x === "string" && sameName(x, l))) : undefined,
      // Claude reads titles without their links, so a rewrite would lose them.
      title: /\]\(/.test(t.task.content) ? undefined : text(item.title),
      why: text(item.why),
      ask: text(item.ask),
      duplicate: byId.get(String(item.duplicateOf)) && item.duplicateOf !== t.id ? byId.get(String(item.duplicateOf))!.title : undefined,
      // Only a suggestion can be dismissed, and only a real task deleted.
      duplicateId: byId.get(String(item.duplicateOf)) && item.duplicateOf !== t.id ? String(item.duplicateOf) : undefined,
      remove: remove === (t.suggested ? "delete" : "dismiss") ? undefined : remove,
      when: oneOf(WHENS, item.when),
    };
    ideas[t.id] = Object.fromEntries(Object.entries(idea).filter(([, v]) => v !== undefined));
    count++;
  }
  return { draft: { ...draft, ideas }, count };
}
