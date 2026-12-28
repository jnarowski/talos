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
import type { Twin } from "./merge";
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

/** `list:` is a section or project being cleaned up. */
export type TidyGroup = { id: "slot" | "duplicate" | "suggested" | "inbox" | "attention" | "someday" | "project" | `list:${string}`; title: string; tasks: PlanTask[] };

/** Groups that ask whether a task belongs, not where it goes. */
export const isDecision = (id: TidyGroup["id"]) => id === "attention" || id === "someday" || id.startsWith("list:");

export const inboxId = (data: PlanData) => data.projects.find((p) => p.inbox_project)?.id;

/** In a project of its own in Todoist, whatever you changed since. */
export function isFiled(t: PlanTask, data: PlanData): boolean {
  const saved = data.tasks.find((x) => x.id === t.id);
  return !t.suggested && saved !== undefined && saved.project_id !== inboxId(data);
}

/** Claude has a question or a change for it. */
export function isFlagged(t: PlanTask, draft: PlanDraft): boolean {
  const idea = draft.ideas[t.id];
  return Boolean(idea?.ask || idea?.remove || idea?.title);
}

/** Something about it needs you, however old it is: a question or idea from Claude, or a date that can't be right. */
export function needsYou(t: PlanTask, draft: PlanDraft, today: string): boolean {
  if (isFlagged(t, draft)) return true;
  // Already given a day in this plan: taken care of.
  const planned = t.place.day !== null && t.place.day >= today;
  if (isStale(t, today) && !planned) return true;
  if (!t.deadline || isRecurring(t)) return false;
  return t.deadline < today ? !planned : t.place.day !== null && t.place.day > t.deadline;
}

/** This week's review: tasks that need a time, and the ones picked to decide about. */
export type TidyWeek = { slots: string[]; decide: string[]; someday: string[] };

/** Both tasks of every pair, which wait until you've decided about the pair. */
export const pairedIds = (twins: Twin[]) => new Set(twins.flatMap((w) => [w.task.id, w.other.id]));

const duplicates = (twins: Twin[]): TidyGroup[] => (twins.length ? [{ id: "duplicate", title: "Duplicates", tasks: twins.map((w) => w.task) }] : []);

/** Tasks to go through. `project` adds everything in one project, when you ask for it. */
export function tidyGroups(tasks: PlanTask[], data: PlanData, draft: PlanDraft, today: string, project: string | null = null, twins: Twin[] = [], week?: TidyWeek): TidyGroup[] {
  const inbox = inboxId(data);
  const known = new Set(data.tasks.map((t) => t.id));
  // A subtask goes where its parent goes.
  const paired = pairedIds(twins);
  const open = tasks.filter((t) => t.task && !paired.has(t.id) && !draft.tidied[t.id] && (week?.slots.includes(t.id) || !(t.task.parent_id && known.has(t.task.parent_id))));
  const groupOf = (t: PlanTask): TidyGroup["id"] | null => {
    if (t.suggested) return "suggested";
    if (week?.slots.includes(t.id)) return "slot";
    // Where Todoist has it, so a task stays in its group while you change its project.
    const saved = data.tasks.find((x) => x.id === t.id)?.project_id;
    if (saved === inbox && !isParked(t)) return "inbox";
    // What your agents work on is theirs to sort, unless you ask for the project.
    if (t.agent) return project !== null && saved === project ? "project" : null;
    if (week?.someday.includes(t.id) && isParked(t)) return "someday";
    const flagged = needsYou(t, draft, today);
    const planned = t.place.day !== null && t.place.day >= today;
    if (week ? week.decide.includes(t.id) && (flagged || (!planned && !isParked(t))) : flagged) return "attention";
    return project !== null && saved === project && !isParked(t) ? "project" : null;
  };
  const byGroup = new Map<string, PlanTask[]>();
  for (const t of open) {
    const id = groupOf(t);
    if (id) byGroup.set(id, [...(byGroup.get(id) ?? []), t]);
  }
  if (week) {
    // What's flagged first, then what's late, then the rest.
    const rank = (t: PlanTask) => (isFlagged(t, draft) ? 0 : needsYou(t, draft, today) ? 1 : 2);
    byGroup.get("attention")?.sort((a, b) => rank(a) - rank(b));
  }
  const titles: [TidyGroup["id"], string][] = [
    ["slot", "Needs a slot"],
    ["project", data.projects.find((p) => p.id === project)?.name ?? ""],
    ["suggested", "Suggested for you"],
    ["inbox", "Inbox"],
    ["attention", "Decide"],
    ["someday", "Still want these?"],
  ];
  const groups = titles.flatMap(([id, title]) => (byGroup.has(id) ? [{ id, title, tasks: byGroup.get(id)! }] : []));
  const first = groups[0]?.id === "slot" ? 1 : 0;
  return [...groups.slice(0, first), ...duplicates(twins), ...groups.slice(first)];
}

/** What's left to go through in one project, by section. */
export function cleanupGroups(old: PlanTask[], data: PlanData, draft: PlanDraft, project: string, twins: Twin[] = []): TidyGroup[] {
  // Where Todoist has them, so a task stays put while you change its project.
  const saved = new Map(data.tasks.map((t) => [t.id, t]));
  const here = old.filter((t) => saved.get(t.id)?.project_id === project);
  const paired = pairedIds(twins);
  const mine = here.filter((t) => !paired.has(t.id) && !draft.tidied[t.id]);
  const name = data.projects.find((p) => p.id === project)?.name ?? "";
  const lists = [{ id: project, name }, ...data.sections.filter((s) => s.project_id === project)];
  const groups = lists
    .map((l) => ({ id: `list:${l.id}` as const, title: l.name, tasks: mine.filter((t) => (saved.get(t.id)!.section_id ?? project) === l.id) }))
    .filter((g) => g.tasks.length > 0);
  return [...duplicates(twins.filter((w) => here.some((t) => t.id === w.task.id || t.id === w.other.id))), ...groups];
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
  if (idea.when && !(t.id in draft.places) && (t.dueDay || (idea.when !== "none" && !t.suggested)) && !isRecurring(t)) out.when = idea.when;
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
  const labels = [...new Set([...(filledIn(t, draft, data).labels ?? shownLabels(t.task!)), somedayLabel(known)])];
  const labeled = setEdit(draft, t.id, t.suggested ? { labels, day: null } : { labels });
  return accept(t.suggested || !t.dueDay || isRecurring(t) ? labeled : clearDate(labeled, t.id), data, t, monday);
}

const somedayLabel = (known: string[]) => known.find((l) => sameName(l, "Someday")) ?? "Someday";

/** Move a list of tasks to Someday, changing nothing else about them. */
export const parkAll = (draft: PlanDraft, tasks: PlanTask[], known: string[]): PlanDraft =>
  tasks.reduce((d, t) => {
    const labeled = setEdit(d, t.id, { labels: [...new Set([...shownLabels(t.task!), somedayLabel(known)])] });
    return markTidied(t.dueDay && !isRecurring(t) ? clearDate(labeled, t.id) : labeled, t.id);
  }, draft);

/** Out of Someday: the label goes, and so does a Someday section. */
export function bringBack(draft: PlanDraft, t: PlanTask): PlanDraft {
  const parked = /^(?:maybe )?someday\b/i;
  const labels = shownLabels(t.task!).filter((l) => !parked.test(l.trim()));
  const move = t.projectId && parked.test(t.section?.trim() ?? "") ? { projectId: t.projectId, sectionId: null } : {};
  return markTidied(setEdit(draft, t.id, { labels, ...move }), t.id);
}

/** Take only a clearer title or a date from Claude's idea. */
export function acceptChange(draft: PlanDraft, data: PlanData, t: PlanTask, monday: string): PlanDraft {
  const { title, when } = filledIn(t, draft, data);
  let next = title ? setEdit(draft, t.id, { title }) : draft;
  if (when === "none") next = clearDate(next, t.id);
  if (when === "any") next = planByFriday(next, t.id, monday);
  if (when === "next") next = moveToNextWeek(next, t.id, monday);
  return markTidied(next, t.id);
}

export const resolve = (draft: PlanDraft, id: string, outcome: Outcome): PlanDraft => ({
  ...draft,
  outcomes: { ...draft.outcomes, [id]: outcome },
});

/** Take back what tidying up decided about a task, so it's on the list again. */
export function undoTidy(from: PlanDraft, id: string): PlanDraft {
  const without = <T,>(record: Record<string, T>, ...ids: (string | undefined)[]) => Object.fromEntries(Object.entries(record).filter(([k]) => !ids.includes(k)));
  const draft = { ...from, notes: without(from.notes, id) };
  if (id in draft.outcomes) {
    const merge = draft.merged[id];
    // Later merges into the same task built on this one, so they're taken back too.
    const later = merge ? Object.keys(draft.merged).filter((x) => draft.merged[x].into === merge.into && (draft.merged[x].nth ?? 0) > (merge.nth ?? 0)) : [];
    const next = { ...draft, outcomes: without(draft.outcomes, id, ...later), merged: without(draft.merged, id, ...later) };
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

/** What Claude needs to file tasks, and to judge the ones in `review`. */
export function tidyContext(data: PlanData, labels: string[], waiting: PlanTask[], review: Set<string> = new Set()): string[] {
  const out = ["\n## Places a task can go", ...places(data).map((p) => `- [${p.sectionId ?? p.projectId}] ${p.name}`)];
  if (labels.length) out.push("\n## Labels", labels.join(", "));
  const batch = waiting.slice(0, TIDY_BATCH);
  const list = (title: string, items: PlanTask[]) => items.length && out.push(`\n## ${title}`, ...items.map((t) => `- [${t.id}] ${t.title}`));
  list("To tidy", batch.filter((t) => !review.has(t.id)));
  list("To review", batch.filter((t) => review.has(t.id)));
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
