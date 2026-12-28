import { isoDay } from "../widgets/todoist";
import { fromTask } from "../widgets/pendingTasks";
import { type Pair, findPairs, mergeBlock, mergeChange, pairKey } from "./merge";
import { addDaysIso } from "./recapUtils";
import { IGNORE_NOTE, type Reviews, ageOf, isForSomeone, isIgnored, isOld, isOwn, isSettled, lingering, reviewNote } from "./review";
import { type Act, type Change, type Place, blankTask } from "./saveCard";
import {
  DEFAULT_MINUTES,
  type PlanContext,
  type PlanData,
  type PlanTask,
  dayName,
  duration,
  inWeek,
  inboxId,
  isParked,
  isRecurring,
  isSomeday,
  isWeekend,
  openDay,
  planTasks,
  sameName,
  weekday,
} from "./weekPlan";

/**
 * The cards on the Plan screen: one proposed change each, to approve or reject. Rules here choose which
 * tasks need a look, and Claude proposes what to do with them.
 */

export const GROUPS = ["suggested", "inbox", "tidy", "linger", "week", "ideas"] as const;
export type GroupId = (typeof GROUPS)[number];

/** What Claude proposes for a task. Only valid places, labels, days and ids get this far. */
export type Proposal = {
  place?: Place;
  /** As Todoist has it: 4 is P1. */
  priority?: number;
  minutes?: number;
  labels?: string[];
  title?: string;
  /** Null takes the date off. */
  day?: string | null;
  remove?: "done" | "someday" | "delete";
  duplicateOf?: string;
  why?: string;
};

/** A new task Claude suggests for one of your goals. The id is only for its card. */
export type Idea = Omit<Proposal, "remove" | "duplicateOf"> & { id: string; goalId: string; title: string };

export type Chip = { text: string; from?: string; kind?: "place" | "day" | "remove" | "goal" | "p1" | "p2" | "p3" };

type Base = { key: string; group: GroupId; task: PlanTask; why: string | null };
/** `act` is null when Claude had nothing to propose. `day` and `minutes` are what it would add to the week. */
export type ChangeCard = Base & { kind: "change"; act: Act | null; chips: Chip[]; day: string | null; minutes: number };
/** `other` is the same pair the other way around, or why that can't be done. */
export type MergeCard = Base & { kind: "merge"; pair: Pair; other: Pair | string };
export type LingerCard = Base & { kind: "linger"; age: number; sharper: string | null; pick: Exit | null };
export type Card = ChangeCard | MergeCard | LingerCard;
export type Exit = "sharpen" | "someday" | "delete";

/** The most to tidy up in a week. */
const TIDY_CAP = 15;
/** Late by more than this and it probably isn't going to happen as planned. */
const STALE_DAYS = 7;
/** How many undated tasks Claude gets to choose from, so a big backlog doesn't bury what's due. */
const PER_GOAL = 8;
const P1_CAP = 3;
const P2_CAP = 8;

const isDueAhead = (t: PlanTask, today: string) => t.day !== null && t.day >= today;

/** Has a deadline before the week is over, and no day on or before it. */
const isDeadline = (t: PlanTask, today: string, weekEnd: string) =>
  !t.suggested && !t.agent && !isRecurring(t) && t.deadline !== null && t.deadline >= today && t.deadline < weekEnd && !(isDueAhead(t, today) && t.day! <= t.deadline);

/** Why a filed task needs tidying: a date that can't be right, no estimate, or an old P1 with no date. */
function tidyReason(t: PlanTask, monday: string, today: string): string | null {
  if (t.day && t.day < addDaysIso(today, -STALE_DAYS)) return "late for over a week";
  if (t.deadline && t.deadline < today && !isDueAhead(t, today)) return "its deadline has passed";
  if (t.deadline && t.day && t.day > t.deadline) return "planned after its deadline";
  if (isParked(t)) return null;
  if (inWeek(t.day, monday) && t.minutes === null) return "due this week with no estimate";
  if (t.task.priority === 4 && !t.day && !t.deadline && isOld(t, today) && !isForSomeone(t)) return "an old P1 with no date";
  return null;
}

export type Targets = {
  pairs: Pair[];
  suggested: PlanTask[];
  inbox: PlanTask[];
  tidy: { task: PlanTask; reason: string }[];
  linger: PlanTask[];
  /** The order the week is planned in. */
  week: PlanTask[];
  /** Everything that lingers, and what a new week may pick from. */
  lingering: PlanTask[];
  pickable: PlanTask[];
};

export type Selection = {
  monday: string;
  proposals: Record<string, Proposal>;
  reviews: Reviews;
  /** Task ids you've decided on this week. */
  settled: Set<string>;
  /** How many tidy up cards you've decided on this week. */
  tidied: number;
  /** Tasks Claude was asked about. After that no other undated ones come up, or the week would never be done. */
  asked: Set<string>;
};

const order = (a: PlanTask, b: PlanTask) => (a.deadline ?? "9999").localeCompare(b.deadline ?? "9999") || b.task.priority - a.task.priority || (a.day ?? "9999").localeCompare(b.day ?? "9999");

/** The tasks that need a look. Each is in one list only. */
export function findTargets(ctx: PlanContext, tasks: PlanTask[], s: Selection): Targets {
  const { data, now } = ctx;
  const today = isoDay(now);
  const weekEnd = addDaysIso(s.monday, 7);
  const inbox = inboxId(data);
  const open = tasks.filter((t) => !s.settled.has(t.id));
  const pairs = findPairs(data, open, s.proposals, s.reviews.apart);
  const taken = new Set(pairs.flatMap((p) => [p.keep.id, p.drop.id]));
  const take = (found: PlanTask[]) => {
    for (const t of found) taken.add(t.id);
    return found;
  };
  const free = (test: (t: PlanTask) => boolean) => open.filter((t) => !taken.has(t.id) && test(t));
  // A subtask goes where its parent goes.
  const isTop = (t: PlanTask) => !t.task.parent_id;

  const suggested = take(free((t) => t.suggested));
  const inboxed = take(free((t) => !t.agent && isTop(t) && t.task.project_id === inbox && !isParked(t)));
  const mine = (t: PlanTask) => !t.agent && !t.suggested && !isIgnored(t, s.reviews.ignored);
  const deadlines = take(free((t) => mine(t) && isDeadline(t, today, weekEnd))).sort(order);

  const messy = free((t) => mine(t) && isOwn(t) && !isSettled(t, s.reviews, today)).flatMap((task) => {
    const reason = tidyReason(task, s.monday, today);
    return reason ? [{ task, reason }] : [];
  });
  take(messy.map((m) => m.task));

  const all = lingering(tasks, inbox, s.reviews, today);
  const picked = s.reviews.linger?.monday === s.monday ? s.reviews.linger.picked : {};
  const pickable = all.filter((t) => !taken.has(t.id) && !s.settled.has(t.id));
  const linger = take(pickable.filter((t) => picked[t.id] === t.title));

  // Repeating tasks are on their own days already.
  const rest = free((t) => mine(t) && !isRecurring(t) && !isParked(t) && !isForSomeone(t)).sort(order);
  const dated = (t: PlanTask) => t.day !== null && t.day < weekEnd;
  const undated = rest.filter((t) => !t.day && !t.deadline && (!s.asked.size || s.asked.has(t.id)));
  const other = (priority: number, cap: number) => undated.filter((t) => !t.goalId && t.task.priority === priority).slice(0, cap);
  const forGoals = data.goals.flatMap((g) => {
    const its = (list: PlanTask[]) => list.filter((t) => t.goalId === g.id);
    const picked = new Set([...its(rest.filter(dated)), ...its(undated).slice(0, PER_GOAL)]);
    return rest.filter((t) => picked.has(t));
  });
  const week = [...deadlines, ...forGoals, ...rest.filter((t) => !t.goalId && dated(t)), ...other(4, P1_CAP), ...other(3, P2_CAP)];

  return { pairs, suggested, inbox: inboxed, tidy: messy.slice(0, Math.max(0, TIDY_CAP - s.tidied)), linger, week, lingering: all, pickable };
}

/** Labeled Someday, in your own spelling, without a date. */
const toSomeday = (t: PlanTask, known: string[]): Change => ({ addLabels: [known.find((l) => sameName(l, "Someday")) ?? "Someday"], ...(t.day && { day: null }) });

const FIELDS: Record<"suggested" | "inbox" | "tidy" | "week", (keyof Proposal)[]> = {
  suggested: ["place", "priority", "labels", "title", "minutes", "day"],
  inbox: ["place", "priority", "labels", "title", "minutes", "day", "remove"],
  tidy: ["priority", "title", "minutes", "day", "remove"],
  week: ["minutes", "day"],
};

/** What a proposal really changes about a task. An estimate you set stays, and labels are only added. */
function changeOf(t: PlanTask, group: keyof typeof FIELDS, proposal: Proposal, labels: string[]): Change {
  const p: Proposal = Object.fromEntries(Object.entries(proposal).filter(([key]) => FIELDS[group].includes(key as keyof Proposal)));
  const added = p.labels?.filter((l) => !t.task.labels?.includes(l)) ?? [];
  const moves = p.place && (t.suggested || p.place.projectId !== t.task.project_id || p.place.sectionId !== (t.task.section_id ?? null));
  const change: Change = {
    ...(moves && { place: p.place }),
    ...(p.priority && p.priority !== t.task.priority && { priority: p.priority }),
    ...(added.length && { addLabels: added }),
    ...(p.title && p.title !== t.title && { title: p.title }),
    ...(p.minutes && t.minutes === null && { minutes: p.minutes }),
    ...(p.day !== undefined && p.day !== t.day && !isRecurring(t) && { day: p.day }),
  };
  if (p.remove !== "someday") return change;
  const { place, title } = change;
  return { ...(place && { place }), ...(title && { title }), ...toSomeday(t, labels) };
}

function chipsOf(t: PlanTask, c: Change, data: PlanData, monday: string, isNew = t.suggested): Chip[] {
  const project = data.projects.find((p) => p.id === c.place?.projectId)?.name;
  const section = data.sections.find((s) => s.id === c.place?.sectionId)?.name;
  const p = c.priority && 5 - c.priority;
  const at = t.task.due && t.task.due.date.length > 10 ? ` ${new Date(t.task.due.date).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}` : "";
  const phrase = t.suggested && c.day === undefined ? fromTask(t.task).due : undefined;
  const chips: (Chip | false | undefined | "" | 0 | null)[] = [
    c.title && { text: `“${c.title}”` },
    project && { kind: "place", text: section ? `${project} / ${section}` : project },
    p && { text: `P${p}`, ...(!isNew && { from: `P${5 - t.task.priority}` }), ...(p < 4 && { kind: `p${p}` as "p1" }) },
    ...(c.addLabels ?? []).map((l) => ({ text: `+ ${l}` })),
    c.minutes && { text: duration(c.minutes) },
    c.day && { kind: "day", text: dayName(c.day, monday) + at },
    c.day === null && { text: "no date" },
    phrase && { text: `due ${phrase}` },
  ];
  return chips.filter((x): x is Chip => Boolean(x));
}

/** The first day before the deadline with room for it. */
function dayBefore(t: PlanTask, ctx: PlanContext, tasks: PlanTask[]): string {
  const days: string[] = [];
  for (let d = isoDay(ctx.now); d <= t.deadline!; d = addDaysIso(d, 1)) if (ctx.hours.includeWeekend || !isWeekend(d)) days.push(d);
  const room = (day: string) => openDay(day, ctx.data.events, ctx.hours, ctx.now).openMinutes - plannedOn(tasks, day);
  return days.find((d) => room(d) >= (t.minutes ?? DEFAULT_MINUTES)) ?? t.deadline!;
}

export const plannedOn = (tasks: PlanTask[], day: string) => tasks.filter((t) => t.day === day && !t.agent && !t.suggested).reduce((sum, t) => sum + (t.minutes ?? DEFAULT_MINUTES), 0);

/** The cards to decide on. `isWaiting` is true for a task Claude hasn't answered about yet, which gets no card until then. */
export function buildCards(ctx: PlanContext, tasks: PlanTask[], targets: Targets, s: Selection, labels: string[], isWaiting: (id: string) => boolean, ideas: Idea[] = []): Card[] {
  const { data } = ctx;
  const today = isoDay(ctx.now);

  const goalChip = (id: string | null): Chip[] => {
    const goal = data.goals.find((g) => g.id === id);
    // Not a goal to focus on, just where the rest goes.
    return goal && !sameName(goal.title, "Other Projects") ? [{ kind: "goal", text: `Goal: ${goal.title}` }] : [];
  };

  const changeCard = (t: PlanTask, group: keyof typeof FIELDS, proposal: Proposal, why = proposal.why ?? null): ChangeCard => {
    const base = { key: t.id, group, task: t, why, kind: "change" as const, day: null, minutes: 0 };
    const removes = FIELDS[group].includes("remove") && (proposal.remove === "done" || proposal.remove === "delete");
    if (removes) return { ...base, act: proposal.remove === "done" ? { kind: "close", id: t.id, outcome: "done" } : { kind: "delete", id: t.id }, chips: [{ kind: "remove", text: proposal.remove === "done" ? "Mark done" : "Delete" }] };
    const change = changeOf(t, group, proposal, labels);
    const chips = chipsOf(t, change, data, s.monday);
    if (group === "week") chips.push(...goalChip(t.goalId));
    const act: Act | null = !Object.keys(change).length ? null : { kind: t.suggested ? "accept" : "change", id: t.id, change };
    const minutes = t.minutes ?? change.minutes ?? DEFAULT_MINUTES;
    // A task that's on that day already takes up its time, so only its estimate is new.
    const adds = change.day && change.day !== t.day;
    return { ...base, act, chips, day: adds ? change.day! : null, minutes: adds ? minutes : 0 };
  };

  // A day that has passed since Claude proposed it is no proposal.
  const proposed = (id: string): Proposal => {
    const p = s.proposals[id] ?? {};
    return p.day && p.day < today ? { ...p, day: undefined } : p;
  };

  const cards: Card[] = [];
  for (const group of ["suggested", "inbox"] as const)
    for (const t of targets[group]) if (!isWaiting(t.id)) cards.push(changeCard(t, group, proposed(t.id)));

  for (const pair of targets.pairs) {
    const other = { keep: pair.drop, drop: pair.keep };
    cards.push({ kind: "merge", key: pairKey(pair.keep.id, pair.drop.id), group: "tidy", task: pair.keep, why: null, pair, other: mergeBlock(data, other) ?? other });
  }
  for (const { task, reason } of targets.tidy) {
    const card = changeCard(task, "tidy", proposed(task.id));
    if (card.act) cards.push({ ...card, why: card.why ?? `${reason[0].toUpperCase()}${reason.slice(1)}.` });
  }

  for (const t of targets.linger) {
    if (isWaiting(t.id)) continue;
    const { title, remove, why } = proposed(t.id);
    const sharper = title && title !== t.title ? title : null;
    const pick: Exit | null = remove === "someday" ? "someday" : remove ? "delete" : sharper ? "sharpen" : null;
    cards.push({ kind: "linger", key: t.id, group: "linger", task: t, why: why ?? null, age: ageOf(t, today), sharper, pick });
  }

  for (const t of targets.week) {
    if (isWaiting(t.id)) continue;
    const proposal = proposed(t.id);
    const late = isDeadline(t, today, addDaysIso(s.monday, 7));
    const fits = typeof proposal.day === "string" && (!t.deadline || proposal.day <= t.deadline);
    // What has a deadline this week gets a day, whether or not Claude found one.
    if (late && !fits) cards.push(changeCard(t, "week", { ...proposal, day: dayBefore(t, ctx, tasks) }, `The deadline is ${weekday(t.deadline!)}.`));
    else if (fits && proposal.day !== t.day) cards.push(changeCard(t, "week", proposal));
  }

  for (const { id, goalId, title, day, why, place, priority, minutes, labels: addLabels } of ideas) {
    if (s.settled.has(id)) continue;
    const [t] = planTasks({ ...data, tasks: [{ ...blankTask(id), content: title }] });
    const change: Change = { place, priority, minutes, addLabels, ...(day && day >= today && { day }) };
    const chips = [...chipsOf(t, change, data, s.monday, true), ...goalChip(goalId)];
    cards.push({ kind: "change", key: id, group: "ideas", task: t, why: why ?? null, act: { kind: "add", id, change: { ...change, title } }, chips, day: change.day ?? null, minutes: change.day ? (minutes ?? DEFAULT_MINUTES) : 0 });
  }
  return cards;
}

/** What a lingering task's way out does. */
export function exitAct(card: LingerCard, exit: Exit, labels: string[]): Act {
  const { id, title } = card.task;
  if (exit === "delete") return { kind: "delete", id };
  if (exit === "sharpen") return { kind: "change", id, change: { title: card.sharper! }, note: reviewNote(`rewritten from “${title}”.`) };
  return { kind: "change", id, change: toSomeday(card.task, labels), note: reviewNote(isSomeday(card.task) ? "still Someday." : "moved to Someday.") };
}

export const mergeAct = ({ keep, drop }: Pair): Act => {
  const { change, note } = mergeChange({ keep, drop });
  return { kind: "merge", id: drop.id, into: keep.id, change, note };
};

/** What rejecting writes to Todoist, if anything. A comment keeps the same thing from being proposed again. */
export function rejectAct(card: Card): Act | null {
  const { id } = card.task;
  if (card.kind === "merge") return { kind: "change", id, change: {}, note: `Not the same as “${card.pair.drop.title}”.` };
  if (card.group === "suggested") return { kind: "close", id, outcome: "dismissed", note: "Dismissed." };
  if (card.kind === "linger") return { kind: "change", id, change: {}, note: IGNORE_NOTE };
  if (card.group !== "tidy") return null;
  return { kind: "change", id, change: {}, note: reviewNote(`left as it is. Claude suggested ${chipText(card.chips)}${card.why ? `: ${card.why}` : "."}`) };
}

export const chipText = (chips: Chip[]) => chips.filter((c) => c.kind !== "goal").map((c) => (c.kind === "place" ? `#${c.text}` : c.text)).join(" · ");
