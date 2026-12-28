import { useCallback, useEffect, useMemo, useState } from "react";
import { cn } from "@/lib/utils";
import { type Task, fetchCompleted } from "../widgets/todoist";
import type { WeekData } from "../widgets/week";
import { faint, ruled, textLink } from "./RecapView";
import { type GoalRow, addDaysIso, doneOutsideGoals } from "./recapUtils";
import { plainTitle } from "./weekPlan";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Todoist as it is now, read again when you come back to the window. */
function useFresh<T>(load: () => Promise<T>) {
  const [state, setState] = useState<{ data: T | null; error: string | null }>({ data: null, error: null });
  useEffect(() => {
    const refresh = () =>
      void load().then(
        (data) => setState({ data, error: null }),
        (e) => setState((s) => ({ ...s, error: message(e) })),
      );
    refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [load]);
  return state;
}

/** Everything done this week, folded away: the goals above already tell the story. */
export function RecapDone({ week, goals }: { week: WeekData; goals: GoalRow[] }) {
  const { start } = week.period;
  const { data, error } = useFresh(useCallback(() => fetchCompleted(start, addDaysIso(start, 7)), [start]));
  const [open, setOpen] = useState(false);
  const other = useMemo(() => doneOutsideGoals(data ?? [], goals), [data, goals]);
  const groups = [
    ...goals.map((g) => ({ id: g.id, title: g.title, items: g.actions.map((a) => a.title) })),
    { id: "other", title: "Everything else", items: other.map((t: Task) => plainTitle(t.content)) },
  ].filter((g) => g.items.length);
  const total = groups.reduce((sum, g) => sum + g.items.length, 0);
  if (!total && !error) return <div className={ruled} />;
  return (
    <div className={cn(ruled, "recap-done pt-3.5")}>
      <div className="flex flex-wrap items-center gap-x-[18px] gap-y-1.5">
        {error && !data ? (
          <span className={faint}>Couldn’t load what else you finished: {error}</span>
        ) : (
          other.length > 0 && (
            <span className={faint}>
              {other.length} more {other.length === 1 ? "thing" : "things"} done outside your goals.
            </span>
          )
        )}
        {total > 0 && (
          <button type="button" className={textLink} aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? "Show less" : `See all ${total}`}
          </button>
        )}
      </div>
      {open && (
        <div className="mt-5 grid gap-x-10 gap-y-6 text-[13.5px] sm:grid-cols-2">
          {groups.map((g) => (
            <div key={g.id} className="min-w-0">
              <p className="m-0 mb-1.5 font-semibold">{g.title}</p>
              <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[#aca69c]">
                {g.items.map((title, i) => (
                  <li key={i} className="wrap-anywhere">{title}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
