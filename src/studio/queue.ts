import { isoDay } from "../widgets/todoist";
import { fromTask } from "../widgets/pendingTasks";
import { type Pair, findPairs, mergeBlock, mergeChange, pairKey } from "./merge";
import { addDaysIso } from "./recapUtils";
import { IGNORE_NOTE, type Messy, type Reviews, ageOf, isFine, isForSomeone, isIgnored, isLingering, isOwn, isSettled, reviewNote } from "./review";
import { type Act, type Change, type Place, blankTask, suggestedPlace } from "./saveCard";
import {
  DEFAULT_MINUTES,
  type PlanContext,
  type PlanData,
  type PlanTask,
  dayName,
  duration,
  inboxId,
  isParked,
  isRecurring,
  isSomeday,
  isSomedayLabel,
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

export const GROUPS = ["suggested", "inbox", "tidy", "week", "ideas"] as const;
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
  /** The last day it should be done. */
  deadline?: string;
  remove?: "done" | "someday" | "delete";
  duplicateOf?: string;
  why?: string;
};

/** A new task Claude suggests for one of your goals. The id is only for its card. */
export type Idea = Omit<Proposal, "remove" | "duplicateOf"> & { id: string; goalId: string; title: string };

export type Chip = { text: string; from?: string; kind?: "place" | "day" | "remove" | "goal" | "p1" | "p2" | "p3" };

type Base = { key: string; group: GroupId; task: PlanTask; why: string | null };
/** `act` is null when Claude had nothing to propose. `problem` is why it's in Tidy up. `day` and `minutes` are what it would add to the week. */
export type ChangeCard = Base & { kind: "change"; act: Act | null; chips: Chip[]; problem?: string; day: string | null; minutes: number };
/** `other` is the same pair the other way around, or why that can't be done. */
export type MergeCard = Base & { kind: "merge"; pair: Pair; other: Pair | string };
export type Card = ChangeCard | MergeCard;
/** Another way to tidy a task up than what Claude proposes. */
export type Exit = "someday" | "delete";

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

/** What's wrong with a filed task's dates. */
function wrongDate(t: PlanTask, today: string): string | null {
  if (t.day && t.day < addDaysIso(today, -STALE_DAYS)) return "late for over a week";
  if (t.deadline && t.deadline < today && !isDueAhead(t, today)) return "its deadline has passed";
  if (t.deadline && t.day && t.day > t.deadline) return "planned after its deadline";
  return null;
}

/** What a task still needs to plan with. Todoist can't say whether P4 was a choice, so priority isn't here. */
function missing(minutes: number | null | undefined, deadline: string | null | undefined, repeats: boolean): string | null {
  // A repeating task is due again and again, so a deadline makes no sense.
  const needs = [!minutes && "an estimate", !deadline && !repeats && "a deadline"].filter(Boolean);
  return needs.length ? `needs ${needs.join(" and ")}` : null;
}

export type Targets = {
  pairs: Pair[];
  suggested: PlanTask[];
  inbox: PlanTask[];
  tidy: Messy[];
  /** The order the week is planned in. */
  week: PlanTask[];
  /** Everything that needs tidying, and what can be picked from it next. */
  messy: Messy[];
  pickable: Messy[];
};

export type Selection = {
  monday: string;
  proposals: Record<string, Proposal>;
  reviews: Reviews;
  /** Task ids you've decided on this week. */
  settled: Set<string>;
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

  const found = free((t) => mine(t) && isTop(t)).flatMap((task): Messy[] => {
    const wrong = isRecurring(task) || isSettled(task, s.reviews, today) ? null : wrongDate(task, today);
    const old = isOwn(task) && !isFine(task) && isLingering(task, inbox, s.reviews, today) && `${ageOf(task, today)} days old with nothing coming up`;
    // What's put aside for someday needs nothing yet, and what's for someone else is theirs to plan.
    const isExempt = isParked(task) || isForSomeone(task) || isFine(task) || isSettled(task, s.reviews, today);
    const gap = isExempt ? null : missing(task.minutes, task.deadline, isRecurring(task));
    const problem = [wrong || old, gap].filter(Boolean).join(", ");
    return problem ? [{ task, kind: wrong ? "wrong" : old ? "old" : "gap", problem }] : [];
  });
  const [wrong, old, gaps] = (["wrong", "old", "gap"] as const).map((kind) => found.filter((m) => m.kind === kind));
  old.sort((a, b) => ageOf(b.task, today) - ageOf(a.task, today));
  gaps.sort((a, b) => order(a.task, b.task));
  // Taking turns, so a batch has some of each.
  const messy = found.flatMap((_, i) => [wrong[i], old[i], gaps[i]]).filter((m) => m !== undefined);
  const batch = s.reviews.batch?.monday === s.monday ? s.reviews.batch : null;
  const tidy = Object.entries(batch?.picked ?? {}).flatMap(([id, title]) => messy.filter((m) => m.task.id === id && !(m.kind === "old" && m.task.title !== title)));
  take(tidy.map((m) => m.task));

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

  // What's planned this week gets what it's missing there.
  const planned = new Set(week);
  const isPickable = (m: Messy) => (batch ? !(m.task.id in batch.picked) && !planned.has(m.task) : m.kind !== "gap" || !planned.has(m.task));
  return { pairs, suggested, inbox: inboxed, tidy, week, messy: messy.filter((m) => isPickable(m) || (batch && m.task.id in batch.picked)), pickable: messy.filter(isPickable) };
}

/** Labeled Someday, in your own spelling, without a date. */
const toSomeday = (t: PlanTask, known: string[]): Change => ({ addLabels: [known.find((l) => sameName(l, "Someday")) ?? "Someday"], ...(t.day && { day: null }) });

const FIELDS: Record<"suggested" | "inbox" | "tidy" | "week", (keyof Proposal)[]> = {
  suggested: ["place", "priority", "labels", "title", "minutes", "day", "deadline"],
  inbox: ["place", "priority", "labels", "title", "minutes", "day", "deadline", "remove"],
  tidy: ["place", "priority", "labels", "title", "minutes", "day", "deadline", "remove"],
  week: ["minutes", "day", "deadline"],
};

/** What a proposal really changes about a task. An estimate or deadline you set stays, and labels are only added. */
function changeOf(t: PlanTask, group: keyof typeof FIELDS, proposal: Proposal, labels: string[], today: string): Change {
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
  if (p.remove === "someday") {
    const { place, title, minutes } = change;
    return { ...(place && { place }), ...(title && { title }), ...(minutes && { minutes }), ...toSomeday(t, labels) };
  }
  const day = change.day === undefined ? t.day : change.day;
  const canHave = p.deadline && !isRecurring(t) && (!t.deadline || t.deadline < today) && !(day && day > p.deadline);
  return canHave ? { ...change, deadline: p.deadline } : change;
}

function chipsOf(t: PlanTask, c: Change, data: PlanData, monday: string, isNew = t.suggested): Chip[] {
  const place = c.place ?? (t.suggested ? suggestedPlace(data, t.task) : undefined);
  const project = data.projects.find((p) => p.id === place?.projectId)?.name;
  const section = data.sections.find((s) => s.id === place?.sectionId)?.name;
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
    c.deadline && { text: `deadline ${dayName(c.deadline, monday)}` },
    phrase && { text: `due ${phrase}` },
  ];
  return chips.filter((x): x is Chip => Boolean(x));
}

/** A task that still misses something afterwards would come right back, so a comment lets it rest. */
function withRest(t: PlanTask, act: Act & { kind: "change" }): Act {
  const { title, minutes, deadline, addLabels } = act.change;
  const parks = addLabels?.some(isSomedayLabel) ?? false;
  const rests = parks ? isSomeday(t) : missing(minutes ?? t.minutes, deadline ?? t.deadline, isRecurring(t)) !== null;
  return rests ? { ...act, note: reviewNote(title ? `rewritten from “${t.title}”.` : parks ? "still Someday." : "tidied up.") } : act;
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
    const change = changeOf(t, group, proposal, labels, today);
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
    return { ...p, ...(p.day && p.day < today && { day: undefined }), ...(p.deadline && p.deadline < today && { deadline: undefined }) };
  };

  const cards: Card[] = [];
  for (const group of ["suggested", "inbox"] as const)
    for (const t of targets[group]) if (!isWaiting(t.id)) cards.push(changeCard(t, group, proposed(t.id)));

  for (const pair of targets.pairs) {
    const other = { keep: pair.drop, drop: pair.keep };
    cards.push({ kind: "merge", key: pairKey(pair.keep.id, pair.drop.id), group: "tidy", task: pair.keep, why: null, pair, other: mergeBlock(data, other) ?? other });
  }
  for (const { task, problem } of targets.tidy) {
    if (isWaiting(task.id)) continue;
    const card = changeCard(task, "tidy", proposed(task.id));
    cards.push({ ...card, act: card.act?.kind === "change" ? withRest(task, card.act) : card.act, problem });
  }

  for (const t of targets.week) {
    if (isWaiting(t.id)) continue;
    const proposal = proposed(t.id);
    const late = isDeadline(t, today, addDaysIso(s.monday, 7));
    const fits = typeof proposal.day === "string" && (!t.deadline || proposal.day <= t.deadline);
    // What has a deadline this week gets a day, whether or not Claude found one.
    if (late && !fits) cards.push(changeCard(t, "week", { ...proposal, day: dayBefore(t, ctx, tasks) }, `The deadline is ${weekday(t.deadline!)}.`));
    else {
      const card = changeCard(t, "week", fits ? proposal : { ...proposal, day: undefined });
      if (card.act) cards.push(card);
    }
  }

  for (const { id, goalId, title, day, deadline, why, place, priority, minutes, labels: addLabels } of ideas) {
    if (s.settled.has(id)) continue;
    const [t] = planTasks({ ...data, tasks: [{ ...blankTask(id), content: title }] });
    const change: Change = { place, priority, minutes, addLabels, ...(day && day >= today && { day }), ...(deadline && deadline >= (day ?? today) && { deadline }) };
    const chips = [...chipsOf(t, change, data, s.monday, true), ...goalChip(goalId)];
    cards.push({ kind: "change", key: id, group: "ideas", task: t, why: why ?? null, act: { kind: "add", id, change: { ...change, title } }, chips, day: change.day ?? null, minutes: change.day ? (minutes ?? DEFAULT_MINUTES) : 0 });
  }
  return cards;
}

export function exitAct({ task }: Card, exit: Exit, labels: string[]): Act {
  if (exit === "delete") return { kind: "delete", id: task.id };
  return { kind: "change", id: task.id, change: toSomeday(task, labels), note: reviewNote(isSomeday(task) ? "still Someday." : "moved to Someday.") };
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
  return card.group === "tidy" ? { kind: "change", id, change: {}, note: IGNORE_NOTE } : null;
}

export const chipText = (chips: Chip[]) => chips.filter((c) => c.kind !== "goal").map((c) => (c.kind === "place" ? `#${c.text}` : c.text)).join(" · ");
