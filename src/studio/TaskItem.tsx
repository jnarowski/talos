import { Check, MessageSquare, Repeat, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import { Labels } from "../widgets/TaskList";
import { fromTask } from "../widgets/pendingTasks";
import { dayLabel, deadlineInfo, dueTime } from "../widgets/todoist";
import { plainButton } from "./planUi";
import { type PlanTask, clock, isRecurring, shortDay, shownLabels as labelsOf, weekday } from "./weekPlan";

/** One task as the Agenda widget shows it, for the list and the day: title, then what Todoist knows about it. */

export type TaskLook = {
  /** YYYY-MM-DD */
  today: string;
  /** Label name to its Todoist color. */
  colors: Record<string, string>;
  goalTitle: (id: string) => string | undefined;
};

export const shownLabels = (t: PlanTask) => (t.task ? labelsOf(t.task) : []);

/** "Mon 9:00", or the date for another week. */
export function placeLabel(t: PlanTask, inThisWeek: boolean): string {
  if (!t.place.day) return "No date";
  if (!inThisWeek) return shortDay(t.place.day);
  return `${weekday(t.place.day)}${t.place.start === null ? "" : ` ${clock(t.place.start)}`}`;
}

/** `waits` when checking it off is only saved later, with everything else. */
export function TaskCheck({ task: t, waits, onComplete }: { task: PlanTask; waits?: boolean; onComplete: (id: string) => void }) {
  const why = waits ? null : !t.task ? "Save the plan first" : t.suggested ? "Add it to the plan first" : null;
  return (
    <span className={cn("todoist-check todoist-prio h-[1.5em]!", `p${5 - (t.task?.priority ?? 1)}`, why && "opacity-40 [&_input]:cursor-default!")}>
      <input type="checkbox" checked={false} disabled={why !== null} aria-label={`Complete ${t.title}`} title={why ?? (waits ? "Already done" : "Complete in Todoist")} onChange={() => onComplete(t.id)} />
    </span>
  );
}

type MetaProps = { task: PlanTask; place?: string | null; heading?: string | null; planned?: boolean; hideDue?: boolean };

/**
 * What Todoist knows about a task, the same everywhere: date, deadline, project, labels and notes.
 * `place` is where it's planned, when the surroundings don't already say so, and `heading` is the title it's under.
 * `planned` tasks aren't late anymore. `hideDue` when the day it's shown on is its due date, and `unfiled` when
 * its project and labels are being picked right there.
 */
export function TaskMeta({ task: t, place, heading, planned, hideDue, unfiled, today, colors, children }: MetaProps & Pick<TaskLook, "today" | "colors"> & { unfiled?: boolean; children?: React.ReactNode }) {
  const now = new Date(`${today}T12:00`);
  const deadline = t.task && deadlineInfo(t.task, now);
  const due = t.dueDay && !hideDue && !(place && t.dueDay === t.place.day) ? t.dueDay : null;
  const from = t.suggested && t.task ? `From ${fromTask(t.task).meeting}` : t.project ? `# ${[t.project, t.section !== heading && t.section].filter(Boolean).join(" / ")}` : "Not in Todoist yet";
  const notes = Math.max(t.comments.length, t.task?.note_count ?? 0);
  return (
    <span className="todoist-meta text-[#a09e97]">
      {place && (
        <span className="plan-where inline-flex items-center gap-1 font-semibold text-[#c9a45c]">
          <Check className="size-3" />
          {place}
        </span>
      )}
      {due && (
        <span className={cn("task-due inline-flex items-center gap-1 tabular-nums", due < today && !planned && "text-[#ec8678]")}>
          {isRecurring(t) && <Repeat aria-label="Repeats" className="size-3" />}
          due {dayLabel(due, now)} {t.task && dueTime(t.task)}
        </span>
      )}
      {deadline && (
        <span title="Deadline" className={cn("todoist-deadline", deadline.state)}>
          ⚑ {deadline.label}
        </span>
      )}
      {(!unfiled || t.suggested) && <span className="task-project">{from}</span>}
      {t.parent && <span>Part of {t.parent}</span>}
      {!unfiled && <Labels labels={shownLabels(t)} colors={colors} />}
      {notes > 0 && (
        <span title="Notes" className="inline-flex items-center gap-1">
          <MessageSquare className="size-3" /> {notes}
        </span>
      )}
      {children}
    </span>
  );
}

export function TaskBody({ task: t, today, colors, goalTitle, onOpen, children, ...meta }: TaskLook & MetaProps & { onOpen: () => void; children?: React.ReactNode }) {
  const goal = t.goalGuessed && t.goalId ? goalTitle(t.goalId) : undefined;
  // A suggestion comes with its own reasoning, in the description.
  const claude = [goal, t.why ?? (t.suggested && t.task && fromTask(t.task).context)].filter(Boolean).join(": ");
  return (
    <button type="button" className={cn(plainButton, "task-body min-w-0 flex-1")} onClick={onOpen}>
      <span className="block wrap-anywhere">{t.title}</span>
      <TaskMeta task={t} {...meta} today={today} colors={colors} />
      {claude && (
        <span title={`Claude: ${claude}`} className="task-why mt-1 flex items-start gap-1.5 text-[12px] text-[#a09e97] italic">
          <Sparkles aria-label="Claude" className="mt-[3px] size-3 shrink-0 text-[#c9a45c]" />
          <span className="line-clamp-2 min-w-0 wrap-anywhere">{claude}</span>
        </span>
      )}
      {children}
    </button>
  );
}
