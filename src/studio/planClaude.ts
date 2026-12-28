import { isReviewNote } from "./notes";
import type { QuarterlyFocus } from "../widgets/quarterlyFocus";
import { dayLabel, isoDay } from "../widgets/todoist";
import type { WeekData } from "../widgets/week";
import guide from "./planning-guide.md?raw";
import { addDaysIso } from "./recapUtils";
import { applyIdeas, tidyContext } from "./tidy";
import {
  type Goal,
  type PlanContext,
  type PlanDraft,
  type PlanTask,
  addNew,
  clearDate,
  firstGap,
  isLeftOver,
  isParked,
  isRecurring,
  planByFriday,
  planDay,
  planOnDay,
  planTasks,
  sameName,
  unplan,
  weekDays,
} from "./weekPlan";

/** What Claude reads about the plan, and how its answer changes the draft. */

export const planThreadId = (monday: string) => `plan-${monday}`;

const time = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
const clip = (text: string, max: number) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max)}…` : line;
};

const daysBetween = (from: string, to: string) => Math.round((new Date(`${to}T12:00`).getTime() - new Date(`${from}T12:00`).getTime()) / 86_400_000);

function taskLine(t: PlanTask, monday: string, today: string): string {
  const facts = [
    t.goalId && `goal ${t.goalId}`,
    t.parent ? `subtask of "${t.parent}"` : [t.project, t.section].filter(Boolean).join(" / "),
    t.minutes && `${t.minutes}m${t.guessed ? " (your estimate)" : " (agreed)"}`,
    t.dueDay && `due ${t.dueDay}${t.dueDay < today ? ` (${daysBetween(t.dueDay, today)} days late)` : ""}`,
    t.deadline && `deadline ${t.deadline}`,
    t.task?.added_at && `added ${isoDay(new Date(t.task.added_at))}`,
    (t.task?.priority ?? 1) > 1 && `p${5 - t.task!.priority}`,
    isRecurring(t) && `repeats ${t.task!.due!.string ?? ""}`.trim(),
    t.task?.labels?.length && `labels ${t.task.labels.join(", ")}`,
    isLeftOver(t, monday) && "left from last week",
    t.place.day && `planned ${t.place.day}${t.place.start === null ? "" : ` ${time(t.place.start)}`}`,
  ].filter(Boolean);
  const lines = [`- [${t.id}] ${t.title} · ${facts.join(" · ")}`];
  if (t.task?.description) lines.push(`  description: ${clip(t.task.description, 300)}`);
  const past = t.comments.filter((c) => isReviewNote(c.content)).slice(-1);
  const notes = t.comments.filter((c) => !isReviewNote(c.content)).slice(-3);
  for (const c of [...notes, ...past]) lines.push(`  note ${c.posted_at.slice(0, 10)}: ${clip(c.content, 300)}`);
  return lines.join("\n");
}

/** Your goals with what's still open of their success criteria. */
export const withSuccess = (goals: Goal[], focus: QuarterlyFocus | null): Goal[] =>
  goals.map((goal) => {
    const plan = focus?.goals.find((g) => g.id === goal.id || sameName(g.title, goal.title));
    const success = [...(plan?.success ?? []).filter((s) => !s.done).map((s) => s.text), ...(plan?.projects ?? []).flatMap((p) => (p.success ? [`${p.label}: ${p.success}`] : []))];
    return success.length ? { ...goal, success } : goal;
  });

/** What last week's recap said to practice. */
export const changeToTry = (week: WeekData | null, monday: string) => (week && addDaysIso(week.period.start, 7) === monday ? (week.recap?.practice ?? "").trim() : "");

export function planContext(
  ctx: PlanContext,
  draft: PlanDraft,
  week: WeekData | null,
  options: {
    monday: string;
    includeWeekend: boolean;
    personalHidden: boolean;
    /** Your Todoist labels, and the tasks still to tidy up. */
    labels: string[];
    waiting: PlanTask[];
    /** Which of those you're deciding whether to keep. */
    review?: Set<string>;
    /** The quarter's plan, for what each goal means. */
    focus?: QuarterlyFocus | null;
    /** What couldn't be loaded. */
    problems: string[];
  },
): string {
  const { data, hours, now } = ctx;
  const { monday } = options;
  const tasks = planTasks(data, draft);
  const today = isoDay(now);
  const out = [`Today: ${dayLabel(today, now)}, ${today}`, `Planning the week of ${monday}`, `Work hours: ${hours.start}:00-${hours.end}:00`];
  if (options.problems.length) out.push("\n## Missing data", ...options.problems.map((p) => `- ${p}`));

  out.push("\n## The user's planning guide", guide.trim());

  out.push("\n## Goals", ...(data.goals.length ? data.goals.flatMap((g) => [`- [${g.id}] ${g.title}`, ...(g.success ?? []).map((s) => `  success: ${clip(s, 200)}`)]) : ["- None. Plan from due dates and notes, and say so."]));

  const ended = options.focus?.quarter.end_date;
  if (ended && ended < monday) out.push(`These goals are from a quarter that ended on ${ended}. Say so once.`);

  const priorities = week?.plan?.priorities.map((p) => p.title) ?? [];
  const practice = changeToTry(week, monday) || week?.plan?.practice;
  if (priorities.some((p) => p.trim())) out.push("\n## Priorities for the week", ...priorities.filter((p) => p.trim()).map((p) => `- ${p}`));
  if (practice?.trim()) out.push(`Practice: ${practice.trim()}`);
  const note = options.personalHidden ? "" : week?.personal?.planningNote?.trim();
  if (note) out.push("\n## Personal Planning Note", note);

  out.push("\n## Days");
  for (const day of weekDays(monday, options.includeWeekend, tasks)) {
    const p = planDay(day, data.events, tasks, hours, now);
    const name = new Date(`${day}T12:00`).toLocaleDateString("en-US", { weekday: "long" });
    if (p.closed) out.push(`${name} ${day}: closed, no work`);
    else if (day < today) out.push(`${name} ${day}: past`);
    else out.push(`${name} ${day}: open ${p.gaps.map((g) => `${time(g.start)}-${time(g.end)}`).join(", ") || "none"}`);
    for (const r of p.rows) if (r.kind === "event") out.push(`  ${time(r.start)}-${time(r.end)} ${r.title}${r.optional ? " (optional, doesn't block)" : ""}`);
  }

  const own = tasks.filter((t) => !t.suggested && !t.agent);
  const list = (title: string, items: PlanTask[]) => items.length && out.push(`\n## ${title}`, ...items.map((t) => taskLine(t, monday, today)));
  list("Open tasks", own.filter((t) => !isParked(t)));
  list("Suggested from meetings, not accepted yet", tasks.filter((t) => t.suggested));
  out.push(...tidyContext(data, options.labels, options.waiting, options.review));
  const parked = own.filter(isParked).length;
  if (parked) out.push(`\n${parked} parked tasks (someday) are left out.`);
  return out.join("\n");
}

const FENCE = /```talos-plan-patch\s*\n([\s\S]*?)```/g;

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const list = (v: unknown) => (Array.isArray(v) ? v.filter(isObject) : []);

export function readPatches(reply: string): Json[] {
  return [...reply.matchAll(FENCE)].flatMap(([, body]) => {
    try {
      const patch: unknown = JSON.parse(body);
      return isObject(patch) ? [patch] : [];
    } catch {
      return [];
    }
  });
}

/** Only ideas for tidying up, so the plan stays as it is. */
export const isTidyOnly = (patch: Json) => Array.isArray(patch.tidy) && !list(patch.tasks).length && !list(patch.newTasks).length;

/** Claude's reply as shown in the chat, with each patch replaced by its summary. */
export const showReply = (reply: string, skipped: string[] = []) =>
  reply
    .replace(FENCE, (fence) => {
      const patch = readPatches(fence)[0];
      if (!patch) return "> Claude’s changes couldn’t be read. Ask it to try again.";
      return `> **${isTidyOnly(patch) ? "Suggestions added." : "Plan updated."}** ${text(patch.summary) ?? ""}${skipped.length ? `\n>\n> Skipped: ${skipped.join("; ")}` : ""}`;
    })
    .trim();

function minuteOf(v: unknown): number | null {
  const m = typeof v === "string" && /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(v);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

const readMinutes = (v: unknown) => (typeof v === "number" && v >= 5 && v <= 8 * 60 ? Math.round(v) : null);

/** Apply one patch. Anything invalid is skipped and named, and the rest still applies. */
export function applyPatch(draft: PlanDraft, ctx: PlanContext, patch: Json, monday: string, labels: string[] = []): { draft: PlanDraft; changed: number; tidied: number; skipped: string[] } {
  const skipped: string[] = [];
  const today = isoDay(ctx.now);
  const tasks = new Map(planTasks(ctx.data, draft).map((t) => [t.id, t]));
  const goals = new Set(ctx.data.goals.map((g) => g.id));
  let next: PlanDraft = { ...draft, minutes: { ...draft.minutes }, goals: { ...draft.goals }, picks: { ...draft.picks } };
  let changed = 0;
  const toPlace: { id: string; title: string; day: string; start: number | null }[] = [];

  /** A day it may plan on, or null with the reason noted. */
  const dayOf = (v: unknown, title: string): string | null => {
    if (v === "any") return "any";
    if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v) || v < monday || v >= addDaysIso(monday, 14)) skipped.push(`${title}: not a day in this plan`);
    else if (v < today) skipped.push(`${title}: that day has passed`);
    else if (planDay(v, ctx.data.events, [], ctx.hours, ctx.now).closed) skipped.push(`${title}: that day is closed`);
    else return v;
    return null;
  };

  for (const item of list(patch.tasks)) {
    const known = tasks.get(String(item.id));
    if (!known) {
      skipped.push(`unknown task ${String(item.id)}`);
      continue;
    }
    let id = known.id;
    const day = item.day === undefined || item.day === null ? item.day : dayOf(item.day, known.title);
    if (known.suggested && typeof day === "string") {
      // Planning a suggestion accepts it: a real task takes its place.
      const added = addNew(next, { title: known.title, goalId: known.goalId, suggestion: ctx.data.tasks.find((t) => t.id === known.id), edit: next.edits[known.id] });
      next = added.draft;
      id = added.id;
    }
    const minutes = readMinutes(item.minutes);
    // Times you set yourself only change when you agreed to it in the chat.
    const agreed = item.agreed === true;
    const yours = known.minutes !== null && !known.guessed;
    if (minutes && (agreed || !yours)) next.minutes[id] = { value: minutes, by: agreed ? "you" : "claude" };
    if (typeof item.goal === "string" && goals.has(item.goal)) next.goals[id] = item.goal;
    const why = text(item.why);
    if (why) next.picks[id] = why;
    changed++;

    if (item.day === null) {
      if (isRecurring(known) && !(id in next.places)) skipped.push(`${known.title}: it repeats, so it stays on its day`);
      else next = unplan(next, id, known.task, monday);
    } else if (typeof day === "string") toPlace.push({ id, title: known.title, day, start: minuteOf(item.start) });
  }

  for (const item of list(patch.newTasks)) {
    const title = text(item.title);
    if (!title) continue;
    const goalId = typeof item.goal === "string" && goals.has(item.goal) ? item.goal : null;
    const minutes = readMinutes(item.minutes);
    const day = dayOf(item.day ?? "any", title);
    if (!day) continue;
    const added = addNew(next, { title, goalId }, minutes);
    next = added.draft;
    toPlace.push({ id: added.id, title, day, start: minuteOf(item.start) });
    changed++;
  }

  // Lift everything that moves first, so tasks can trade places.
  for (const { id } of toPlace) next = clearDate(next, id);
  toPlace.sort((a, b) => Number(a.start === null) - Number(b.start === null) || (a.start ?? 0) - (b.start ?? 0));
  for (const { id, day, start } of toPlace) {
    if (day === "any") {
      next = planByFriday(next, id, monday);
      continue;
    }
    const all = planTasks(ctx.data, next);
    const length = all.find((t) => t.id === id)?.minutes ?? 30;
    const open = planDay(day, ctx.data.events, all, ctx.hours, ctx.now);
    // Its time only counts when it's really open; otherwise the first gap that fits.
    const fits = start !== null && open.gaps.some((g) => g.start <= start && start + length <= g.end);
    next = planOnDay(next, ctx, id, day, fits ? start : (firstGap(open, length) ?? undefined));
  }
  const tidy = applyIdeas(next, ctx.data, planTasks(ctx.data, next), list(patch.tidy), labels);
  return { draft: tidy.draft, changed, tidied: tidy.count, skipped };
}
