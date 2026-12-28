import { isoDay } from "../widgets/todoist";
import { addDaysIso } from "./recapUtils";
import { accept, isFiled, markTidied } from "./tidy";
import {
  DEFAULT_MINUTES,
  type Placement,
  type PlanContext,
  type PlanDraft,
  type PlanTask,
  firstGap,
  isRecurring,
  moveToNextWeek,
  planDay,
  planOnDay,
} from "./weekPlan";

/** Finding time for what can't wait: deadlines this week first, then the P1s picked for the week. */

export type SlotNeed = {
  task: PlanTask;
  /** The day it has to be done. Null for a P1 without a deadline. */
  by: string | null;
  minutes: number;
  /** The suggested time. Null when nothing fits or the calendar isn't there. */
  slot: Placement | null;
  /** The first open time on each day it could go. */
  options: Placement[];
  /** Nothing fits, but it would without this task, which can wait. */
  bump: { task: PlanTask; slot: Placement } | null;
};

const isWeekend = (iso: string) => [0, 6].includes(new Date(`${iso}T12:00`).getDay());

/** Has a deadline before the week is over, and no day before it. */
function isDueSoon(t: PlanTask, today: string, weekEnd: string) {
  if (!t.task || t.suggested || t.agent || isRecurring(t) || !t.deadline || t.deadline < today || t.deadline >= weekEnd) return false;
  return !(t.place.day && t.place.day >= today && t.place.day <= t.deadline);
}

/**
 * The tasks that need a time, most pressing first, each with its own gap. `calendar` is false when meetings
 * didn't load: open time is unknown then, so no time is suggested.
 */
export function findSlots(ctx: PlanContext, draft: PlanDraft, tasks: PlanTask[], monday: string, p1: string[], calendar: boolean): SlotNeed[] {
  const today = isoDay(ctx.now);
  const weekEnd = addDaysIso(monday, 7);
  const open = tasks.filter((t) => !(t.id in draft.tidied));
  const priority = (t: PlanTask) => t.task?.priority ?? 1;
  const deadlines = open.filter((t) => isDueSoon(t, today, weekEnd)).sort((a, b) => a.deadline!.localeCompare(b.deadline!) || priority(b) - priority(a));
  const urgent = p1.flatMap((id) => open.find((t) => t.id === id && !t.deadline && !(t.place.day && t.place.day >= today)) ?? []);

  // Each one found takes its time, so the next can't have it too.
  let taken = tasks;
  const plan = (day: string, others: PlanTask[]) => planDay(day, ctx.data.events, others, ctx.hours, ctx.now);
  const daysTo = (last: string) => {
    const days: string[] = [];
    for (let d = today; d <= last; d = addDaysIso(d, 1)) if (ctx.hours.includeWeekend || !isWeekend(d)) days.push(d);
    return days;
  };

  return [...deadlines, ...urgent].map((task) => {
    const by = task.deadline;
    const minutes = task.minutes ?? draft.ideas[task.id]?.minutes ?? DEFAULT_MINUTES;
    const none = { task, by, minutes, slot: null, options: [], bump: null };
    if (!calendar) return none;
    const others = taken.filter((t) => t.id !== task.id);
    // A P1 can wait for next week, so it leaves room in the day for what comes up.
    const hasRoom = (day: string) => by !== null || plan(day, others).taskMinutes + minutes <= (total(plan(day, []).gaps) * 2) / 3;
    const days = daysTo(by ?? addDaysIso(weekEnd, -1));
    const fits = (from: PlanTask[]): Placement[] =>
      days.flatMap((day) => {
        const start = firstGap(plan(day, from), minutes);
        return start !== null && hasRoom(day) ? [{ day, start }] : [];
      });
    const options = fits(others);
    const slot = options[0] ?? null;
    if (slot) {
      taken = taken.map((t) => (t.id === task.id ? { ...t, place: slot, minutes } : t));
      return { ...none, slot, options };
    }
    if (!by) return none;
    for (const t of others.filter((o) => o.task && !o.deadline && !isRecurring(o) && !o.agent && o.place.start !== null && days.includes(o.place.day!) && priority(o) <= priority(task)).sort((a, b) => priority(a) - priority(b))) {
      const [room] = fits(others.filter((o) => o !== t));
      if (room) return { ...none, bump: { task: t, slot: room } };
    }
    return none;
  });
}

const total = (spans: { start: number; end: number }[]) => spans.reduce((sum, s) => sum + s.end - s.start, 0);

/** Plan a task at `slot` and tick it off. `bump` moves to next week to make room. */
export function takeSlot(draft: PlanDraft, ctx: PlanContext, t: PlanTask, slot: Placement, monday: string, bump?: PlanTask): PlanDraft {
  const minutes = t.minutes === null || t.guessed ? (t.minutes ?? draft.ideas[t.id]?.minutes) : undefined;
  // A filed task only gets its time and estimate: the row doesn't show Claude's other ideas.
  let next = !isFiled(t, ctx.data) ? accept(draft, ctx.data, t, monday) : minutes ? { ...draft, minutes: { ...draft.minutes, [t.id]: { value: minutes, by: "you" as const } } } : draft;
  if (bump) next = markTidied(moveToNextWeek(next, bump.id, monday), bump.id);
  next = slot.start === null ? { ...next, places: { ...next.places, [t.id]: slot } } : planOnDay(next, ctx, t.id, slot.day!, slot.start);
  return markTidied(next, t.id);
}
