import type { QuarterlyFocus } from "../widgets/quarterlyFocus";
import { dayLabel, isoDay } from "../widgets/todoist";
import type { WeekData } from "../widgets/week";
import guide from "./planning-guide.md?raw";
import type { Proposal, Targets } from "./queue";
import { addDaysIso } from "./recapUtils";
import { isReviewNote } from "./review";
import type { Place } from "./saveCard";
import { type Goal, type PlanContext, type PlanData, type PlanTask, isParked, isRecurring, openDay, sameName, weekDays } from "./weekPlan";

/** What Claude reads about your week, and how its answer becomes proposals. */

export const planThreadId = (monday: string) => `plan-${monday}`;

const time = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
const clip = (text: string, max: number) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max)}…` : line;
};
const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

function taskLine(t: PlanTask, today: string): string {
  const { task } = t;
  const facts = [
    t.goalId && `goal ${t.goalId}`,
    t.parent ? `subtask of "${t.parent}"` : [t.project, t.section].filter(Boolean).join(" / "),
    t.minutes && `${t.minutes}m`,
    t.day && `due ${t.day}${t.start === null ? "" : ` ${time(t.start)}`}${t.day < today ? ` (${daysBetween(t.day, today)} days late)` : ""}`,
    t.deadline && `deadline ${t.deadline}`,
    task.added_at && `added ${isoDay(new Date(task.added_at))}`,
    `p${5 - task.priority}`,
    isRecurring(t) && `repeats ${task.due!.string ?? ""}`.trim(),
    task.labels?.length && `labels ${task.labels.join(", ")}`,
  ].filter(Boolean);
  const lines = [`- [${t.id}] ${t.title} · ${facts.join(" · ")}`];
  if (task.description) lines.push(`  description: ${clip(task.description, 300)}`);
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

/** Every place a task can go, by id. Not the Agent board: starting an agent is up to you, not Claude. */
const places = (data: PlanData): (Place & { id: string; name: string })[] =>
  data.projects
    .filter((p) => !p.inbox_project && !sameName(p.name, "Agent"))
    .flatMap((p) => [
      { id: p.id, projectId: p.id, sectionId: null, name: p.name },
      ...data.sections.filter((s) => s.project_id === p.id).map((s) => ({ id: s.id, projectId: p.id, sectionId: s.id, name: `${p.name} / ${s.name}` })),
    ]);

export type ContextOptions = {
  monday: string;
  personalHidden: boolean;
  /** Your Todoist labels. */
  labels: string[];
  targets: Targets;
  /** The tasks to answer about now. */
  asked: Set<string>;
  /** The quarter's plan, for what each goal means. */
  focus: QuarterlyFocus | null;
  /** What you turned down this week. */
  rejected: string[];
  calendarError: string | null;
};

export function planContext(ctx: PlanContext, tasks: PlanTask[], week: WeekData | null, o: ContextOptions): string {
  const { data, hours, now } = ctx;
  const today = isoDay(now);
  const out = [`Today: ${dayLabel(today, now)}, ${today}`, `Planning the week of ${o.monday}`, `Work hours: ${hours.start}:00-${hours.end}:00`];
  if (o.calendarError) out.push("\n## Missing data", `- The calendar didn't load, so open time is unknown: ${o.calendarError}`);

  out.push("\n## The user's planning guide", guide.trim());

  out.push("\n## Goals", ...(data.goals.length ? data.goals.flatMap((g) => [`- [${g.id}] ${g.title}`, ...(g.success ?? []).map((s) => `  success: ${clip(s, 200)}`)]) : ["- None. Plan from due dates and notes."]));
  const ended = o.focus?.quarter.end_date;
  if (ended && ended < o.monday) out.push(`These goals are from a quarter that ended on ${ended}.`);

  const priorities = (week?.plan?.priorities ?? []).map((p) => p.title.trim()).filter(Boolean);
  if (priorities.length) out.push("\n## Priorities for the week", ...priorities.map((p) => `- ${p}`));
  // What last week's recap said to practice.
  const practice = (week && addDaysIso(week.period.start, 7) === o.monday && week.recap?.practice?.trim()) || week?.plan?.practice?.trim();
  if (practice) out.push(`Practice: ${practice}`);
  const note = o.personalHidden ? "" : week?.personal?.planningNote?.trim();
  if (note) out.push("\n## Personal Planning Note", note);

  out.push("\n## Days");
  for (const day of weekDays(o.monday, hours.includeWeekend, tasks)) {
    const d = openDay(day, data.events, hours, now);
    const name = new Date(`${day}T12:00`).toLocaleDateString("en-US", { weekday: "long" });
    out.push(`${name} ${day}: ${d.closed ? "closed, no work" : day < today ? "past" : o.calendarError ? "open time unknown" : `open ${d.gaps.map((g) => `${time(g.start)}-${time(g.end)}`).join(", ") || "none"}`}`);
    for (const m of d.meetings) out.push(`  ${time(m.start)}-${time(m.end)} ${m.title}${m.optional ? " (optional, doesn't block)" : ""}`);
  }

  out.push("\n## Places a task can go", ...places(data).map((p) => `- [${p.id}] ${p.name}`));
  if (o.labels.length) out.push("\n## Labels", o.labels.join(", "));

  const list = (title: string, items: PlanTask[], extra: (t: PlanTask) => string = () => "") =>
    items.length && out.push(`\n## ${title}`, ...items.map((t) => taskLine(t, today) + extra(t)));
  const asked = (items: PlanTask[]) => items.filter((t) => o.asked.has(t.id));
  const reasons = new Map(o.targets.tidy.map((x) => [x.task.id, x.reason]));
  list("Propose: suggestions", asked(o.targets.suggested));
  list("Propose: inbox", asked(o.targets.inbox));
  list("Propose: tidy up", asked(o.targets.tidy.map((x) => x.task)), (t) => `\n  problem: ${reasons.get(t.id)}`);
  list("Propose: lingering", asked(o.targets.linger));
  list("Propose: this week, the most important first", asked(o.targets.week));
  list("Other open tasks", tasks.filter((t) => !o.asked.has(t.id) && !t.suggested && !t.agent && !isParked(t)));
  if (o.rejected.length) out.push("\n## Turned down this week, so don't propose it again", ...o.rejected.map((r) => `- ${r}`));
  return out.join("\n");
}

const FENCE = /```talos-plan-patch\s*\n([\s\S]*?)```/;

const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const REMOVALS = ["done", "someday", "delete"] as const;

/** Read Claude's proposals. Whatever isn't valid is left out. Null when the answer can't be read at all. */
export function readProposals(reply: string, ctx: PlanContext, tasks: PlanTask[], monday: string, labels: string[]): Record<string, Proposal> | null {
  let items: unknown;
  try {
    items = JSON.parse(FENCE.exec(reply)?.[1] ?? "").proposals;
  } catch {
    return null;
  }
  if (!Array.isArray(items)) return null;
  const today = isoDay(ctx.now);
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const all = places(ctx.data);
  const isDay = (v: unknown): v is string =>
    typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && v >= today && v < addDaysIso(monday, 14) && !openDay(v, ctx.data.events, ctx.hours, ctx.now).closed;
  const out: Record<string, Proposal> = {};
  for (const item of items as Record<string, unknown>[]) {
    const t = byId.get(String(item?.id));
    if (!t || t.agent) continue;
    const place = all.find((p) => p.id === item.place);
    const [priority, minutes] = [Number(item.priority), Number(item.minutes)];
    const wanted = Array.isArray(item.labels) ? (item.labels as unknown[]).filter((l) => typeof l === "string") : [];
    const known = labels.filter((l) => wanted.some((w) => sameName(w, l)));
    const twin = byId.get(String(item.duplicateOf));
    const proposal: Proposal = {
      place: place && { projectId: place.projectId, sectionId: place.sectionId },
      priority: [1, 2, 3, 4].includes(priority) ? 5 - priority : undefined,
      minutes: minutes >= 5 && minutes <= 480 ? Math.round(minutes) : undefined,
      labels: known.length ? known : undefined,
      // Claude reads titles without their links, so a rewrite would lose them.
      title: /\]\(/.test(t.task.content) ? undefined : text(item.title),
      day: item.day === null ? null : isDay(item.day) ? item.day : undefined,
      remove: REMOVALS.find((r) => r === item.remove),
      duplicateOf: twin && twin !== t ? twin.id : undefined,
      why: text(item.why),
    };
    out[t.id] = Object.fromEntries(Object.entries(proposal).filter(([, v]) => v !== undefined));
  }
  return out;
}
