import type { CalEvent } from "../widgets/calendar";
import { type Task, type TodoistComment, type TodoistProject, type TodoistSection, isoDay } from "../widgets/todoist";
import type { WorkHours } from "../widgets/week";
import { addDaysIso } from "./recapUtils";

/**
 * The Plan screen's logic. Todoist holds the plan: a task due in a week is planned for that week, on that
 * day and time, and its duration is the estimate. A deadline is when it has to be done, and plans nothing.
 * A `PlanDraft` is what you or Claude changed since, and is written by `savePlan`.
 */

/** What a task takes up in a day until it has an estimate. */
export const DEFAULT_MINUTES = 30;
/** Shorter gaps between meetings aren't offered. */
const MIN_GAP = 15;

/** `success` is what done looks like, from the quarter's plan. */
export type Goal = { id: string; title: string; success?: string[] };

/** Everything the screen reads. */
export type PlanData = {
  tasks: Task[];
  projects: TodoistProject[];
  sections: TodoistSection[];
  /** By task id, oldest first. */
  comments: Record<string, TodoistComment[]>;
  events: CalEvent[];
  goals: Goal[];
};

/** Where a task is planned: a day and maybe a time, or nowhere. */
export type Placement = { day: string | null; start: number | null };

/** A task that isn't in Todoist yet. */
export type NewTask = {
  id: string;
  title: string;
  goalId: string | null;
  /** The suggestion it came from, closed as approved once the task exists. */
  suggestion?: Task;
  /** Where it goes and what it's labeled, when you decided that. */
  edit?: Edit;
};

/** What you changed about a task itself. `labels` are the ones the screen shows. */
/** `day` is only for a suggestion, which has no place in the plan until you accept it. Null means no date. */
export type Edit = { title?: string; projectId?: string; sectionId?: string | null; priority?: number; labels?: string[]; description?: string; deadline?: string; day?: string | null };

/** What Claude suggests for a task when tidying up. */
export type Idea = Edit & {
  minutes?: number;
  why?: string;
  /** What it needs to know first. */
  ask?: string;
  /** The title of the task it repeats. */
  duplicate?: string;
  duplicateId?: string;
  remove?: "done" | "someday" | "delete" | "dismiss";
  /** For a late task: no date, by Friday, or next week. */
  when?: "none" | "any" | "next";
};

/** How a task leaves the list. A suggestion is dismissed, never deleted, so agents learn from it. */
export type Outcome = "done" | "dismissed" | "deleted";

/**
 * A repeat that goes into another task, with what that task's draft was before. `note` becomes a
 * comment on the other task, and its id keeps a retry from adding it twice. `nth` counts the merges into that task.
 */
export type Merge = { into: string; nth?: number; note?: { uuid: string; text: string }; before: { edit?: Edit; place?: Placement; minutes?: { value: number; by: "you" | "claude" } } };

export type PlanDraft = {
  places: Record<string, Placement>;
  minutes: Record<string, { value: number; by: "you" | "claude" }>;
  added: Record<string, NewTask>;
  /** Claude's match of a task to a goal, and its reasoning. Context only: neither is saved or needed. */
  goals: Record<string, string>;
  picks: Record<string, string>;
  edits: Record<string, Edit>;
  outcomes: Record<string, Outcome>;
  /** Which task a repeat was merged into. It also has an outcome. */
  merged: Record<string, Merge>;
  /** Comments to add when you save. `apart` is the pair you kept, when that's what it says. */
  notes: Record<string, { uuid: string; text: string; apart?: string }>;
  /** Claude's ideas for tidying up. Not saved. */
  ideas: Record<string, Idea>;
  /** The tasks you've been through, with the place tidying up gave them, if it did. */
  tidied: Record<string, Placement | true>;
  /** The Monday Claude last drafted, so it isn't drafted again. */
  draftedWeek: string | null;
};

export const emptyDraft = (draftedWeek: string | null = null): PlanDraft => ({
  places: {},
  minutes: {},
  added: {},
  goals: {},
  picks: {},
  edits: {},
  outcomes: {},
  merged: {},
  notes: {},
  ideas: {},
  tidied: {},
  draftedWeek,
});

const mergedInto = (draft: PlanDraft, id: string) => Object.values(draft.merged).some((m) => m.into === id);

/** Start the week over, keeping what you tidied up. */
export function clearPlan(draft: PlanDraft, draftedWeek: string): PlanDraft {
  const { edits, outcomes, merged, notes, ideas, tidied } = draft;
  const kept = <T,>(record: Record<string, T>) => Object.fromEntries(Object.entries(record).filter(([id]) => id in tidied || mergedInto(draft, id)));
  const places = {
    ...Object.fromEntries(Object.entries(draft.places).filter(([id]) => mergedInto(draft, id))),
    ...Object.fromEntries(Object.entries(tidied).flatMap(([id, place]) => (place === true ? [] : [[id, place]]))),
  };
  return { ...emptyDraft(draftedWeek), edits, outcomes, merged, notes, ideas, tidied, added: kept(draft.added), places, minutes: kept(draft.minutes) };
}

/** Something is planned beyond what tidying up did. */
export const hasPlanChanges = (draft: PlanDraft) =>
  Object.entries(draft.places).some(([id, place]) => {
    const tidied = draft.tidied[id];
    // Its date came from the task merged into it.
    if (!tidied && mergedInto(draft, id)) return false;
    return !tidied || tidied === true || !samePlace(tidied, place);
  }) || Object.keys(draft.added).some((id) => !(id in draft.tidied));

/** A task as the screen shows it, with the draft applied. */
export type PlanTask = {
  id: string;
  title: string;
  /** Null for a task that isn't in Todoist yet. */
  task: Task | null;
  project: string | null;
  projectId: string | null;
  section: string | null;
  /** The task it's a subtask of. */
  parent: string | null;
  goalId: string | null;
  /** The goal is Claude's match, not where the task is in Todoist. */
  goalGuessed: boolean;
  place: Placement;
  minutes: number | null;
  /** The estimate is Claude's and not saved yet. */
  guessed: boolean;
  /** The due date and deadline in Todoist, whatever the draft says. */
  dueDay: string | null;
  deadline: string | null;
  comments: TodoistComment[];
  why: string | null;
  suggested: boolean;
  /** Work for your agents, on the Agent board. It's shown, but never recommended or drafted into your week. */
  agent: boolean;
};

/** Todoist content as plain text: links become their label, bold loses its asterisks. */
export const plainTitle = (content: string): string =>
  content
    .replace(/\[([^\]]*)\]\((?:\\.|[^()\\]|\([^()]*\))*\)/g, "$1")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .trim() || content;

const PARKED = /^(?:(?:maybe )?someday|not doing|later|waiting|delegated)\b/i;
/** Put aside in Todoist, so never recommended unless it has a deadline. */
export const isParked = (t: PlanTask) =>
  !t.deadline && [...(t.task?.labels ?? []), t.section, t.project].some((name) => PARKED.test(name?.trim() ?? ""));

const SOMEDAY = /^(?:maybe )?someday\b/i;
/** Parked for no particular time, unlike what's waiting or delegated. */
export const isSomeday = (t: PlanTask) => isParked(t) && [...(t.task?.labels ?? []), t.section, t.project].some((name) => SOMEDAY.test(name?.trim() ?? ""));

export const isRecurring = (t: PlanTask) => t.task?.due?.is_recurring === true;

/** Where Todoist has the task now. */
export function savedPlace(t: Task): Placement {
  if (!t.due) return { day: null, start: null };
  if (t.due.date.length <= 10) return { day: t.due.date, start: null };
  const at = new Date(t.due.date);
  return { day: isoDay(at), start: at.getHours() * 60 + at.getMinutes() };
}

export function savedMinutes(t: Task): number | null {
  return t.duration?.unit === "minute" ? t.duration.amount : null;
}

/** Labels the screen shows another way, or that agents use. */
export const isHiddenLabel = (l: string) => ["suggested", "proposal"].includes(l) || l.startsWith("goal:");
export const shownLabels = (t: Task) => (t.labels ?? []).filter((l) => !isHiddenLabel(l));

export function withEdit(t: Task, edit: Edit | undefined): Task {
  if (!edit) return t;
  return {
    ...t,
    content: edit.title ?? t.content,
    priority: edit.priority ?? t.priority,
    description: edit.description ?? t.description,
    deadline: edit.deadline ? { date: edit.deadline } : t.deadline,
    labels: edit.labels ? [...(t.labels ?? []).filter(isHiddenLabel), ...edit.labels] : t.labels,
    ...(edit.projectId && { project_id: edit.projectId, section_id: edit.sectionId ?? null }),
  };
}

/** What an edit changes compared to the task in Todoist: fields to update, and where to move it. */
export function editChanges(t: Task, edit: Edit | undefined) {
  const after = withEdit(t, edit);
  const update: { content?: string; priority?: number; labels?: string[]; description?: string; deadline?: { date: string } } = {};
  if (after.content !== t.content) update.content = after.content;
  if (after.priority !== t.priority) update.priority = after.priority;
  if ((after.description ?? "") !== (t.description ?? "")) update.description = after.description;
  if (after.deadline && after.deadline.date !== t.deadline?.date) update.deadline = after.deadline;
  if ([...(after.labels ?? [])].sort().join("\n") !== [...(t.labels ?? [])].sort().join("\n")) update.labels = after.labels;
  const moved = after.project_id !== t.project_id || (after.section_id ?? null) !== (t.section_id ?? null);
  const move = !moved ? null : after.section_id ? { section_id: after.section_id } : { project_id: after.project_id };
  return { update, move };
}

export const sameName = (a: string | null | undefined, b: string) => a?.trim().toLowerCase() === b.trim().toLowerCase();

/** The goal a task already belongs to in Todoist: by label, by Quarterly Focus section, or by project. */
export function savedGoal(t: Task, section: string | null, project: string | null, goals: Goal[]): string | null {
  const goal =
    goals.find((g) => t.labels?.includes(`goal:${g.id}`) || t.labels?.includes(g.id)) ??
    goals.find((g) => sameName(section, g.title)) ??
    goals.find((g) => sameName(project, g.title));
  return goal?.id ?? null;
}

/** Quarterly goals: the sections of the Quarterly Focus project, or the week file's when there are none. */
export function planGoals(projects: TodoistProject[], sections: TodoistSection[], known: Goal[]): Goal[] {
  const focus = projects.find((p) => sameName(p.name, "Quarterly Focus"));
  const goals = sections
    .filter((s) => s.project_id === focus?.id && !PARKED.test(s.name.trim()))
    .map((s) => ({
      id: known.find((g) => sameName(g.title, s.name))?.id ?? s.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
      title: s.name.trim(),
    }));
  return goals.length ? goals : known.map(({ id, title }) => ({ id, title }));
}

const AGENT_LABELS = ["proposal"];

/** Every task on the screen, with the draft applied. */
export function planTasks(data: PlanData, draft: PlanDraft): PlanTask[] {
  const projects = new Map(data.projects.map((p) => [p.id, p.name]));
  const sections = new Map(data.sections.map((s) => [s.id, s.name]));
  const titles = new Map(data.tasks.map((t) => [t.id, plainTitle(t.content)]));
  const inbox = data.projects.find((p) => p.inbox_project)?.id ?? null;
  const approved = new Set(Object.values(draft.added).map((n) => n.suggestion?.id));
  const list: PlanTask[] = [];
  for (const raw of data.tasks) {
    if (raw.id in draft.outcomes) continue;
    const task = withEdit(raw, draft.edits[raw.id]);
    // "* text" is a note in Todoist, not a task you can finish.
    if (/^\*\s/.test(task.content) || approved.has(task.id)) continue;
    const project = (task.project_id && projects.get(task.project_id)) || null;
    const section = (task.section_id && sections.get(task.section_id)) || null;
    const suggested = task.labels?.includes("suggested") ?? false;
    const agent = sameName(project, "Agent") && !suggested;
    if (!agent && task.labels?.some((l) => AGENT_LABELS.includes(l))) continue;
    const minutes = draft.minutes[task.id];
    const goalId = savedGoal(task, section, project, data.goals);
    list.push({
      id: task.id,
      title: plainTitle(task.content),
      task,
      project,
      projectId: task.project_id ?? null,
      section,
      parent: (task.parent_id && titles.get(task.parent_id)) || null,
      goalId: goalId ?? draft.goals[task.id] ?? null,
      goalGuessed: !goalId && task.id in draft.goals,
      place: draft.places[task.id] ?? savedPlace(task),
      minutes: minutes?.value ?? savedMinutes(task),
      guessed: minutes?.by === "claude" && minutes.value !== savedMinutes(task),
      dueDay: task.due ? savedPlace(task).day : null,
      deadline: task.deadline?.date.slice(0, 10) ?? null,
      comments: data.comments[task.id] ?? [],
      why: draft.picks[task.id] ?? null,
      suggested,
      agent,
    });
  }
  for (const added of Object.values(draft.added)) {
    list.push({
      id: added.id,
      title: added.title,
      task: null,
      project: (added.edit?.projectId && projects.get(added.edit.projectId)) || null,
      projectId: added.edit ? (added.edit.projectId ?? inbox) : null,
      section: (added.edit?.sectionId && sections.get(added.edit.sectionId)) || null,
      parent: null,
      goalId: added.goalId,
      goalGuessed: false,
      place: draft.places[added.id] ?? { day: null, start: null },
      minutes: draft.minutes[added.id]?.value ?? null,
      guessed: draft.minutes[added.id]?.by === "claude",
      dueDay: null,
      deadline: null,
      comments: [],
      why: draft.picks[added.id] ?? null,
      suggested: false,
      agent: sameName(added.edit?.projectId && projects.get(added.edit.projectId), "Agent"),
    });
  }
  return list;
}

// --- Weeks ---

const weekdayOf = (iso: string) => new Date(`${iso}T12:00`).getDay();

export const mondayOf = (iso: string) => addDaysIso(iso, -((weekdayOf(iso) + 6) % 7));

/** The week to plan: this one until Thursday, and the next one from Friday on. */
export function weekToPlan(todayIso: string): string {
  const day = weekdayOf(todayIso);
  const monday = mondayOf(todayIso);
  return day === 5 || day === 6 || day === 0 ? addDaysIso(monday, 7) : monday;
}

/** Monday to Friday, plus any weekend day that's in your work week or already has something planned. */
export function weekDays(monday: string, includeWeekend: boolean, tasks: PlanTask[]): string[] {
  const days = Array.from({ length: 7 }, (_, i) => addDaysIso(monday, i));
  return days.filter((d, i) => i < 5 || includeWeekend || tasks.some((t) => t.place.day === d));
}

export const inWeek = (day: string | null, monday: string) => day !== null && day >= monday && day < addDaysIso(monday, 7);

/** Due the week before and not finished. */
export const isLeftOver = (t: PlanTask, monday: string) => inWeek(t.place.day, addDaysIso(monday, -7)) && !isRecurring(t);

export const fridayOf = (monday: string) => addDaysIso(monday, 4);

// --- One day ---

const minuteOf = (ms: number, day: string): number =>
  Math.round((ms - new Date(`${day}T00:00`).getTime()) / 60_000);

const CLOSED = /\bclosed\b|^(?:(?:company|public|bank|federal) )?holiday$|^(?:pto|ooo|out of office|vacation|day off|time off)\b/i;

export type Span = { start: number; end: number };
export type DayRow =
  | (Span & { kind: "event"; id: string; title: string; optional: boolean })
  | (Span & { kind: "task"; task: PlanTask; clash: string | null })
  | (Span & { kind: "free" });

export type DayPlan = {
  day: string;
  closed: boolean;
  allDay: string[];
  rows: DayRow[];
  /** Planned for the day without a time. */
  untimed: PlanTask[];
  /** Open gaps, after meetings and timed tasks. */
  gaps: Span[];
  /** Merged meeting times, optional ones left out. */
  busy: Span[];
  meetings: number;
  meetingMinutes: number;
  taskMinutes: number;
  untimedMinutes: number;
  freeMinutes: number;
  /** How much more the untimed tasks need than the gaps hold. */
  overMinutes: number;
};

const taskMinutes = (t: PlanTask) => t.minutes ?? DEFAULT_MINUTES;

function merge(spans: Span[]): Span[] {
  const out: Span[] = [];
  for (const s of [...spans].sort((a, b) => a.start - b.start)) {
    const last = out[out.length - 1];
    if (last && s.start <= last.end) last.end = Math.max(last.end, s.end);
    else out.push({ ...s });
  }
  return out;
}

const overlaps = (a: Span, b: Span) => a.start < b.end && b.start < a.end;

const total = (spans: Span[]) => spans.reduce((sum, s) => sum + s.end - s.start, 0);

export function planDay(day: string, events: CalEvent[], tasks: PlanTask[], hours: Required<WorkHours>, now: Date): DayPlan {
  const dayStart = new Date(`${day}T00:00`).getTime();
  const dayEnd = new Date(`${addDaysIso(day, 1)}T00:00`).getTime();
  const today = events.filter((e) => !e.declined && e.start < dayEnd && (e.end > dayStart || e.start >= dayStart));
  const allDay = today.filter((e) => e.allDay).map((e) => e.title.trim());
  const closed = allDay.some((title) => CLOSED.test(title));
  const seen = new Set<string>();
  // Todoist's own calendar sync mirrors timed tasks, which are already here as tasks.
  const meetings = today
    .filter((e) => !e.allDay && e.calendar.trim().toLowerCase() !== "todoist")
    // The same meeting on two calendars is one meeting.
    .filter((e) => {
      const key = `${e.title}|${e.start}|${e.end}`;
      return !seen.has(key) && seen.add(key);
    })
    .map((e) => ({
      kind: "event" as const,
      id: e.id,
      title: e.title,
      optional: e.optional || e.free === true,
      start: Math.max(0, minuteOf(e.start, day)),
      end: Math.min(24 * 60, minuteOf(e.end, day)),
    }));
  const busy = merge(meetings.filter((m) => !m.optional).map(({ start, end }) => ({ start, end })));

  const mine = tasks.filter((t) => t.place.day === day);
  const untimed = mine.filter((t) => t.place.start === null);
  const timed = mine
    .filter((t) => t.place.start !== null)
    .map((t) => ({ task: t, start: t.place.start!, end: t.place.start! + taskMinutes(t) }))
    .sort((a, b) => a.start - b.start);

  let from = hours.start * 60;
  const to = hours.end * 60;
  const todayIso = isoDay(now);
  if (day === todayIso) from = Math.max(from, Math.ceil((now.getHours() * 60 + now.getMinutes()) / 15) * 15);
  const gaps: Span[] = [];
  if (!closed && day >= todayIso) {
    let cursor = from;
    for (const s of [...merge([...busy, ...timed.map(({ start, end }) => ({ start, end }))]), { start: to, end: to }]) {
      const end = Math.min(s.start, to);
      if (end - cursor >= MIN_GAP) gaps.push({ start: cursor, end });
      cursor = Math.max(cursor, s.end);
    }
  }

  const rows: DayRow[] = [
    ...meetings,
    ...timed.map((t): DayRow => {
      const other =
        meetings.find((m) => !m.optional && overlaps(m, t))?.title ??
        timed.find((o) => o !== t && overlaps(o, t))?.task.title ??
        null;
      return { kind: "task", ...t, clash: other };
    }),
    ...gaps.map((g): DayRow => ({ kind: "free", ...g })),
  ];
  const order = { event: 0, task: 1, free: 2 };
  rows.sort((a, b) => a.start - b.start || order[a.kind] - order[b.kind]);

  const untimedMinutes = untimed.reduce((sum, t) => sum + taskMinutes(t), 0);
  return {
    day,
    closed,
    allDay,
    rows,
    untimed,
    gaps,
    busy,
    meetings: meetings.filter((m) => !m.optional).length,
    meetingMinutes: total(busy),
    taskMinutes: mine.reduce((sum, t) => sum + taskMinutes(t), 0),
    untimedMinutes,
    freeMinutes: Math.max(0, total(gaps) - untimedMinutes),
    overMinutes: closed || day < todayIso ? 0 : Math.max(0, untimedMinutes - total(gaps)),
  };
}

export const firstGap = (plan: DayPlan, minutes: number): number | null =>
  plan.gaps.find((g) => g.end - g.start >= minutes)?.start ?? null;

// --- Changing the plan ---

export type PlanContext = { data: PlanData; hours: Required<WorkHours>; now: Date };

const setPlace = (draft: PlanDraft, id: string, place: Placement): PlanDraft => ({
  ...draft,
  places: { ...draft.places, [id]: place },
});

/**
 * Plan a task on `day`. At `at` minutes when given, moving later tasks along if they'd overlap.
 * Otherwise in the first gap it fits, or without a time when there isn't one.
 */
export function planOnDay(draft: PlanDraft, ctx: PlanContext, id: string, day: string, at?: number): PlanDraft {
  const tasks = planTasks(ctx.data, draft);
  const task = tasks.find((t) => t.id === id);
  if (!task) return draft;
  const others = tasks.filter((t) => t.id !== id);
  const dayPlan = planDay(day, ctx.data.events, others, ctx.hours, ctx.now);
  const start = at ?? firstGap(dayPlan, taskMinutes(task));
  return settle(setPlace(draft, id, { day, start }), ctx, day, id);
}

/** Move tasks that overlap an earlier one to right after it, skipping meetings. `first` wins a tie. */
export function settle(draft: PlanDraft, ctx: PlanContext, day: string, first: string): PlanDraft {
  const tasks = planTasks(ctx.data, draft).filter((t) => t.place.day === day && t.place.start !== null);
  const { busy } = planDay(day, ctx.data.events, [], ctx.hours, ctx.now);
  tasks.sort((a, b) => a.place.start! - b.place.start! || Number(b.id === first) - Number(a.id === first));
  let next = draft;
  let cursor = 0;
  for (const t of tasks) {
    const length = taskMinutes(t);
    let start = t.place.start!;
    if (start < cursor) {
      start = cursor;
      for (const b of busy) if (overlaps(b, { start, end: start + length })) start = b.end;
      next = setPlace(next, t.id, { ...t.place, start });
    }
    cursor = start + length;
  }
  return next;
}

/** Plan a task for the week without choosing a day: due that Friday, at no set time. */
export const planByFriday = (draft: PlanDraft, id: string, monday: string): PlanDraft =>
  setPlace(draft, id, { day: fridayOf(monday), start: null });

export const clearDate = (draft: PlanDraft, id: string): PlanDraft => setPlace(draft, id, { day: null, start: null });

/** Move to the Monday after `monday`'s week, to be planned then. */
export const moveToNextWeek = (draft: PlanDraft, id: string, monday: string): PlanDraft =>
  setPlace(draft, id, { day: addDaysIso(monday, 7), start: null });

/** You can take it out, unless it's a recurring task that's simply on its usual day. */
export const canUnplan = (t: PlanTask, draft: PlanDraft) => !isRecurring(t) || t.id in draft.places;

/**
 * Take a task out of `monday`'s week. One that came from elsewhere (overdue, a later week) goes back
 * there. Otherwise it's left without a due date.
 */
export function unplan(draft: PlanDraft, id: string, saved: Task | null, monday: string): PlanDraft {
  const { [id]: _place, ...places } = draft.places;
  // Accepted while tidying up, so it stays a task.
  if (!saved && id in draft.tidied) return clearDate(draft, id);
  if (!saved) {
    const { [id]: _added, ...added } = draft.added;
    return { ...draft, places, added };
  }
  const place = savedPlace(saved);
  if (saved.due?.is_recurring || !inWeek(place.day, monday)) return { ...draft, places };
  return clearDate(draft, id);
}

export function setMinutes(draft: PlanDraft, ctx: PlanContext, id: string, value: number): PlanDraft {
  const next: PlanDraft = { ...draft, minutes: { ...draft.minutes, [id]: { value, by: "you" } } };
  const place = planTasks(ctx.data, next).find((t) => t.id === id)?.place;
  return place?.day && place.start !== null ? settle(next, ctx, place.day, id) : next;
}

export function addNew(draft: PlanDraft, task: Omit<NewTask, "id">, minutes?: number | null): { draft: PlanDraft; id: string } {
  const id = crypto.randomUUID();
  const { suggestion, edit } = task;
  // A description you wrote takes the place of the suggested one.
  const described = suggestion && edit?.description !== undefined ? { suggestion: { ...suggestion, description: edit.description } } : {};
  return {
    id,
    draft: {
      ...draft,
      added: { ...draft.added, [id]: { ...task, ...described, id } },
      places: { ...draft.places, [id]: { day: null, start: null } },
      minutes: minutes ? { ...draft.minutes, [id]: { value: minutes, by: "claude" } } : draft.minutes,
    },
  };
}

const samePlace = (a: Placement, b: Placement) => a.day === b.day && a.start === b.start;

/** The tasks Save plan would write. */
export function changedTasks(data: PlanData, draft: PlanDraft, monday: string): PlanTask[] {
  const saved = new Map(data.tasks.map((t) => [t.id, t]));
  return planTasks(data, draft).filter((t) => {
    if (!t.task) return true;
    // Nothing about a suggestion is saved until you accept it.
    if (t.suggested) return false;
    if (t.id in draft.notes) return true;
    const { update, move } = editChanges(saved.get(t.id)!, draft.edits[t.id]);
    if (move || Object.keys(update).length) return true;
    const place = draft.places[t.id];
    if (place && !samePlace(place, savedPlace(t.task))) return true;
    const minutes = draft.minutes[t.id];
    // Claude's estimate for a task you didn't plan stays a suggestion until you agree to it.
    return minutes !== undefined && (minutes.by === "you" || inWeek(t.place.day, monday)) && minutes.value !== savedMinutes(t.task);
  });
}

/** Drop what the draft says about tasks that were finished or deleted elsewhere. */
export function pruneDraft(draft: PlanDraft, tasks: Task[]): PlanDraft {
  const known = new Set([...tasks.map((t) => t.id), ...Object.keys(draft.added)]);
  const keep = <T,>(record: Record<string, T>) => Object.fromEntries(Object.entries(record).filter(([id]) => known.has(id)));
  return { ...draft, places: keep(draft.places), minutes: keep(draft.minutes), goals: keep(draft.goals), picks: keep(draft.picks), edits: keep(draft.edits), outcomes: keep(draft.outcomes), merged: keep(draft.merged), notes: keep(draft.notes), ideas: keep(draft.ideas), tidied: keep(draft.tidied) };
}

// --- Labels ---

/** Minutes from "45", "45m", "1.5h", "1h 30m" or "1:30"; null when it isn't a time. */
export function parseDuration(text: string): number | null {
  const s = text.trim().toLowerCase();
  const m =
    /^(\d+):(\d{2})$/.exec(s) ??
    /^(\d*\.?\d+)\s*h(?:(?:ou)?rs?)?(?:\s*(\d+)\s*(?:m(?:in(?:ute)?s?)?)?)?$/.exec(s);
  const minutes = m ? Number(m[1]) * 60 + Number(m[2] ?? 0) : Number(/^(\d+)\s*(?:m(?:in(?:ute)?s?)?)?$/.exec(s)?.[1] ?? 0);
  return minutes >= 1 && minutes < 24 * 60 ? Math.round(minutes) : null;
}

/** "45m", "1h", "1.5h". */
export function duration(minutes: number): string {
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round((minutes / 60) * 100) / 100;
  return `${hours}h`;
}

/** "9:00", on a 12-hour clock. */
export const clock = (minute: number) => `${((Math.floor(minute / 60) + 11) % 12) + 1}:${String(minute % 60).padStart(2, "0")}`;

export const weekday = (iso: string) => new Date(`${iso}T12:00`).toLocaleDateString("en-US", { weekday: "short" });

export const shortDay = (iso: string) => new Date(`${iso}T12:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });

export const weekLabel = (monday: string) => `${shortDay(monday)} – ${shortDay(addDaysIso(monday, 4))}`;

// --- What the task list shows ---

export type Source = "tidy" | "recommended" | "inbox" | "overdue" | `project:${string}` | `label:${string}`;
export type TaskGroup = { id: string; title: string | null; tasks: PlanTask[] };

/** The date that matters first: due or deadline. */
const urgency = (t: PlanTask) => [t.dueDay, t.deadline].filter(Boolean).sort()[0] ?? "9999";
const soonest = (a: PlanTask, b: PlanTask) =>
  urgency(a).localeCompare(urgency(b)) || (b.task?.priority ?? 1) - (a.task?.priority ?? 1);

/** Todoist's own places to look, with how many tasks each has. */
export function planSources(tasks: PlanTask[], data: PlanData, todayIso: string) {
  const count = (source: Source) => sourceTasks(source, tasks, data, todayIso).length;
  const projects = data.projects.filter((p) => !p.inbox_project);
  const labels = [...new Set(tasks.flatMap((t) => (t.suggested || !t.task ? [] : shownLabels(t.task))))].sort();
  const listed = (items: { source: Source; name: string }[]) =>
    items.map((i) => ({ ...i, count: count(i.source) })).filter((i) => i.count > 0);
  return {
    main: listed([
      { source: "inbox", name: "Inbox" },
      { source: "overdue", name: "Overdue" },
    ]),
    projects: listed(projects.map((p) => ({ source: `project:${p.id}` as const, name: p.name }))),
    labels: listed(labels.map((l) => ({ source: `label:${l}` as const, name: l }))),
  };
}

export function sourceTasks(source: Source, tasks: PlanTask[], data: PlanData, todayIso: string): PlanTask[] {
  const inbox = data.projects.find((p) => p.inbox_project)?.id;
  const test = (t: PlanTask) => {
    if (t.suggested || (!t.task && !t.projectId)) return false;
    if (source === "inbox") return t.projectId === inbox;
    if (source === "overdue") return t.dueDay !== null && t.dueDay < todayIso;
    if (source.startsWith("project:")) return t.projectId === source.slice(8);
    return t.task?.labels?.includes(source.slice(6)) ?? false;
  };
  return tasks.filter(test).sort(soonest);
}

export const searchTasks = (tasks: PlanTask[], query: string) => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return tasks
    .filter((t) => {
      const text = [t.title, t.project, t.section, ...(t.task?.labels ?? [])].join(" ").toLowerCase();
      return words.every((w) => text.includes(w));
    })
    .sort(soonest);
};

/** A list of undated tasks stops here, so a big backlog doesn't bury what's due. */
const UNDATED = 5;

/** What to pick from: everything late, then what's planned, due or next up for each goal, then the rest. */
export function recommended(tasks: PlanTask[], data: PlanData, monday: string, planWeek: string): TaskGroup[] {
  const weekEnd = addDaysIso(monday, 7);
  // Looking ahead, what's planned before then is taken care of.
  const open = tasks.filter((t) => !t.suggested && !t.agent && !(t.place.day && t.place.day >= planWeek && t.place.day < monday));
  // By the date in Todoist, so a task stays put in the list when you plan it.
  const isLate = (t: PlanTask) => isLeftOver(t, monday) || (!isParked(t) && (t.dueDay ?? t.deadline ?? monday) < monday);
  const left = open.filter(isLate);
  const rest = open.filter((t) => !isLate(t)).sort(soonest);
  const dated = (t: PlanTask) => inWeek(t.place.day, monday) || (!isParked(t) && urgency(t) < weekEnd);
  const undated = (t: PlanTask) => !dated(t) && !isParked(t);

  const groups: TaskGroup[] = [{ id: "left", title: "Left over", tasks: left.sort(soonest) }];
  for (const goal of data.goals) {
    const mine = rest.filter((t) => t.goalId === goal.id);
    const chosen = mine.filter(dated);
    groups.push({ id: goal.id, title: goal.title, tasks: [...chosen, ...mine.filter(undated).slice(0, Math.max(0, UNDATED - chosen.length))] });
  }
  const other = rest.filter((t) => !t.goalId);
  groups.push({ id: "other", title: "Also this week", tasks: other.filter(dated) });
  groups.push({ id: "priority", title: "High priority, no date", tasks: other.filter((t) => undated(t) && t.task?.priority === 4).slice(0, UNDATED) });
  return groups.filter((g) => g.tasks.length > 0);
}
