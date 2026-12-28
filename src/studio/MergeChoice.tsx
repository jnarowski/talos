import { cn } from "@/lib/utils";
import { type Pair, mergeBlock, mergeGains } from "./merge";
import { plainButton } from "./planUi";
import { type PlanData, type PlanDraft, type PlanTask, plainTitle, shortDay } from "./weekPlan";

type Props = { task: PlanTask; pair: Pair; data: PlanData; draft: PlanDraft; onKeep: (id: string) => void; /** The task is open, so say which of the two it is. */ open?: boolean };

/** Two tasks that say the same: which one stays, which one goes, and what the one that stays gets from it. */
export function MergeChoice({ task, pair, data, draft, onKeep, open }: Props) {
  const blocked = mergeBlock(data, { keep: pair.drop, drop: pair.keep });
  const gains = mergeGains(draft, pair);
  const facts = (t: PlanTask) =>
    [
      t.suggested ? "Suggestion" : [t.project, t.section].filter(Boolean).join(" / "),
      (t.task?.priority ?? 1) > 1 && `P${5 - t.task!.priority}`,
      t.dueDay && `due ${shortDay(t.dueDay)}`,
      t.deadline && `deadline ${shortDay(t.deadline)}`,
      t.comments.length > 0 && `${t.comments.length} ${t.comments.length === 1 ? "note" : "notes"}`,
    ].filter(Boolean).join(" · ");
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
              <span className="w-full min-w-0">
                <span className={cn("block text-[13px] wrap-anywhere", kept ? "text-[#f4f2ec]" : "text-[#a09e97]")}>{t.title}</span>
                <span className="block wrap-anywhere text-[#807e77]">{[open && (t.id === task.id ? "This task" : "The other one"), facts(t)].filter(Boolean).join(" · ")}</span>
                {!t.suggested && t.task?.description && <span className="line-clamp-2 wrap-anywhere text-[#807e77]">{plainTitle(t.task.description)}</span>}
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
