import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Check, Repeat, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import { TaskLine } from "../widgets/TaskLine";
import { fromTask } from "../widgets/pendingTasks";
import { dayLabel, dueTime } from "../widgets/todoist";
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
    <span className={cn("todoist-check todoist-prio", `p${5 - (t.task?.priority ?? 1)}`, why && "opacity-40 [&_input]:cursor-default!")}>
      <input type="checkbox" checked={false} disabled={why !== null} aria-label={`Complete ${t.title}`} title={why ?? (waits ? "Already done" : "Complete in Todoist")} onChange={() => onComplete(t.id)} />
    </span>
  );
}

/** The day at the end of a row, where the Agenda has the time: where it's planned, or else when it's due. */
export function TaskWhen({ task: t, place, today }: { task: PlanTask; place?: string | null; today: string }) {
  const due = t.dueDay && dayLabel(t.dueDay, new Date(`${today}T12:00`));
  if (place)
    return (
      <span title={due && t.dueDay !== t.place.day ? `Planned. It was due ${due}.` : "Planned"} className="plan-where todoist-time inline-flex items-center gap-1 font-semibold text-[#c9a45c]!">
        <Check className="size-3" />
        {place}
      </span>
    );
  if (!t.dueDay) return null;
  const late = t.dueDay < today;
  return (
    <span title="Due" className={cn("task-due todoist-time inline-flex items-center gap-1 text-[#a09e97]!", late && "text-[#ec8678]!")}>
      {isRecurring(t) && <Repeat aria-label="Repeats" className="size-3" />}
      {[due, t.task && dueTime(t.task)].filter(Boolean).join(" ")}
    </span>
  );
}

type LineProps = Pick<TaskLook, "today" | "colors"> & {
  task: PlanTask;
  title?: ReactNode;
  /** The title it's under. */
  heading?: string | null;
  /** Its project and labels are being picked right there. */
  unfiled?: boolean;
  check?: ReactNode;
  facts?: ReactNode;
  end?: ReactNode;
  onOpen?: () => void;
  children?: ReactNode;
};

/** A planner task drawn as every other Todoist task. */
export function PlanTaskLine({ task: t, title, heading, unfiled, today, colors, facts, ...line }: LineProps) {
  const from = t.suggested && t.task ? `From ${fromTask(t.task).meeting}` : t.project ? `# ${[t.project, t.section !== heading && t.section].filter(Boolean).join(" / ")}` : "Not in Todoist yet";
  return (
    <TaskLine
      title={title ?? t.title}
      deadline={t.task?.deadline}
      labels={unfiled ? [] : shownLabels(t)}
      colors={colors}
      now={new Date(`${today}T12:00`)}
      project={(!unfiled || t.suggested) && from}
      facts={
        (t.parent || facts) && (
          <>
            {t.parent && <span>Part of {t.parent}</span>}
            {facts}
          </>
        )
      }
      {...line}
    />
  );
}

/** Why Claude picked it, for the list and the day. */
export function TaskWhy({ task: t, goalTitle }: Pick<TaskLook, "goalTitle"> & { task: PlanTask }) {
  const goal = t.goalGuessed && t.goalId ? goalTitle(t.goalId) : undefined;
  // A suggestion comes with its own reasoning, in the description.
  const claude = [goal, t.why ?? (t.suggested && t.task && fromTask(t.task).context)].filter(Boolean).join(": ");
  if (!claude) return null;
  return (
    <span title={`Claude: ${claude}`} className="task-why mt-1 flex items-start gap-1.5 text-[12px] text-[#a09e97] italic">
      <Sparkles aria-label="Claude" className="mt-[2px] size-3 shrink-0 text-[#c9a45c]" />
      <span className="line-clamp-2 min-w-0 wrap-anywhere">{claude}</span>
    </span>
  );
}

/** A title that opens the task, also from the keyboard. The click goes to what it's in. */
export const TitleButton = ({ children, className, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) => (
  <button type="button" className={cn(plainButton, "block w-full wrap-anywhere", className)} {...props}>
    {children}
  </button>
);
