import { cn } from "@/lib/utils";
import { type Pair, mergeBlock, mergeGains } from "./merge";
import { PlanTaskLine, TaskWhen } from "./TaskItem";
import { plainButton } from "./planUi";
import { type PlanData, type PlanDraft, type PlanTask, plainTitle } from "./weekPlan";

type Props = { task: PlanTask; pair: Pair; data: PlanData; draft: PlanDraft; today: string; colors: Record<string, string>; onKeep: (id: string) => void; /** The task is open, so say which of the two it is. */ open?: boolean };

/** Two tasks that say the same: which one stays, which one goes, and what the one that stays gets from it. */
export function MergeChoice({ task, pair, data, draft, today, colors, onKeep, open }: Props) {
  const blocked = mergeBlock(data, { keep: pair.drop, drop: pair.keep });
  const gains = mergeGains(draft, pair);
  const other = pair.keep.id === task.id ? pair.drop : pair.keep;
  return (
    <div className="tidy-merge @container text-[12px]">
      <div role="radiogroup" aria-label="Which one to keep" className="grid gap-1.5 @min-[400px]:grid-cols-2">
        {/* This task first, so choosing the other one doesn't move them. */}
        {[task, other].map((t) => {
          const kept = t.id === pair.keep.id;
          return (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={kept}
              data-merge={kept ? "keep" : "drop"}
              disabled={!kept && blocked !== null}
              className={cn(plainButton, "flex w-full flex-col items-start gap-0.5 rounded-lg border! border-solid! border-white/10! px-3! py-2! enabled:hover:bg-white/[0.05] disabled:cursor-default", kept && "border-[#c9a45c]/50! bg-white/[0.06]")}
              onClick={() => !kept && onKeep(t.id)}
            >
              <span className={cn("font-semibold", kept ? "text-[#c9a45c]" : "text-[#ec8678]")}>{kept ? "Keep" : t.suggested ? "Dismiss" : "Delete"}</span>
              <span className="flex w-full items-start gap-2.5 text-[13px] leading-[1.35]">
                <PlanTaskLine
                  task={t}
                  title={<span className={cn("wrap-anywhere", kept ? "text-[#f4f2ec]" : "text-[#a09e97]")}>{t.title}</span>}
                  today={today}
                  colors={colors}
                  facts={
                    <>
                      {(t.task?.priority ?? 1) > 1 && <span>P{5 - t.task!.priority}</span>}
                      {open && <span>{t.id === task.id ? "This task" : "The other one"}</span>}
                    </>
                  }
                  end={<TaskWhen task={t} today={today} />}
                >
                  {!t.suggested && t.task?.description && <span className="line-clamp-2 text-[12px] wrap-anywhere text-[#807e77]">{plainTitle(t.task.description)}</span>}
                </PlanTaskLine>
              </span>
            </button>
          );
        })}
      </div>
      <p className="m-0 pt-1.5 text-[#a09e97]">
        {gains.length ? `Carried over: ${gains.join(", ")}.` : "Nothing to carry over."} {blocked ? `You can’t switch them, because ${blocked}.` : "Click the other one to keep it instead."}
      </p>
    </div>
  );
}
