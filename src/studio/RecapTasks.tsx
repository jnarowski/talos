import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { type Task, fetchCompleted, isoDay } from "../widgets/todoist";
import type { WeekData } from "../widgets/week";
import { type Loaded, editStore, loadTasks, readStore } from "./planStore";
import { barButton, linkButton } from "./planUi";
import { faint, ruled, textLink } from "./RecapView";
import { type GoalRow, addDaysIso, doneOutsideGoals, inWords } from "./recapUtils";
import { type PlanDraft, addNew, clearDate, duration, emptyDraft, inWeek, isRecurring, plainTitle, planByFriday, planGoals, planTasks, weekToPlan } from "./weekPlan";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Todoist as it is now, read again when you come back to the window. */
function useFresh<T>(load: () => Promise<T>) {
  const [state, setState] = useState<{ data: T | null; error: string | null }>({ data: null, error: null });
  const refresh = useCallback(
    () =>
      load().then(
        (data) => setState({ data, error: null }),
        (e) => setState((s) => ({ ...s, error: message(e) })),
      ),
    [load],
  );
  useEffect(() => {
    void refresh();
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refresh]);
  return { ...state, refresh };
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

type Choice = "next" | "backlog" | "drop";
const CHOICES: { id: Choice; label: string }[] = [
  { id: "next", label: "Next week" },
  { id: "backlog", label: "Backlog" },
  { id: "drop", label: "Drop" },
];
const SHOWN = 5;

const without = <T,>(record: Record<string, T>, id: string) => Object.fromEntries(Object.entries(record).filter(([k]) => k !== id));

/** What the unsaved plan says about a task, whether you decided it here or in Plan. */
function choiceFor(draft: PlanDraft, id: string, planWeek: string): Choice | null {
  if (draft.outcomes[id] === "deleted") return "drop";
  const place = draft.places[id];
  if (!place) return null;
  if (!place.day) return "backlog";
  return inWeek(place.day, planWeek) ? "next" : null;
}

/** Counts as tidied up, so Claude still drafts the rest of the week. */
const decided = (draft: PlanDraft, id: string): PlanDraft => ({ ...draft, tidied: { ...draft.tidied, [id]: draft.places[id] ?? true } });

function decide(draft: PlanDraft, id: string, choice: Choice | null, planWeek: string): PlanDraft {
  const open = { ...draft, places: without(draft.places, id), tidied: without(draft.tidied, id), outcomes: without(draft.outcomes, id) };
  if (choice === "next") return decided(planByFriday(open, id, planWeek), id);
  if (choice === "backlog") return decided(clearDate(open, id), id);
  if (choice === "drop") return { ...open, outcomes: { ...open.outcomes, [id]: "deleted" } };
  return open;
}

/** The loose ends of the week. Nothing reaches Todoist until you save the plan. */
export function RecapNext({ week, onPlan, children }: { week: WeekData; onPlan: () => void; children: ReactNode }) {
  const today = isoDay(new Date());
  const planWeek = weekToPlan(today);
  const { data, error, refresh } = useFresh<Loaded>(loadTasks);
  const [, setEdits] = useState(0);
  const [all, setAll] = useState(false);
  const { draft, notNow } = readStore(planWeek);
  const edit = (change: Parameters<typeof editStore>[1]) => {
    editStore(planWeek, change);
    setEdits((n) => n + 1);
  };

  const known = (week.goals ?? week.effortByWeek ?? []).map(({ id, title }) => ({ id, title }));
  const tasks = data ? planTasks({ ...data, comments: {}, events: [], goals: planGoals(data.projects, data.sections, known) }, emptyDraft()) : [];
  const left = tasks.filter((t) => inWeek(t.dueDay, week.period.start) && t.dueDay! <= today && !isRecurring(t) && !t.suggested && !t.agent);
  const goalTitle = (id: string | null) => known.find((g) => g.id === id)?.title;

  const suggestion = week.recap?.suggestion;
  const added = suggestion && Object.values(draft.added).find((n) => n.title === suggestion.title);
  // Once it's a task in Todoist there's nothing left to suggest.
  const suggests = suggestion && data && !tasks.some((t) => t.title === suggestion.title);
  const declined = suggestion ? notNow.includes(suggestion.title) : false;
  const suggest = (add: boolean) =>
    edit((s) => {
      const title = suggestion!.title;
      const kept = { ...s, notNow: s.notNow.filter((x) => x !== title) };
      if (added) kept.draft = { ...decide(s.draft, added.id, null, planWeek), added: without(s.draft.added, added.id), minutes: without(s.draft.minutes, added.id) };
      if (add && !added) {
        const next = addNew(kept.draft, { title, goalId: suggestion!.goalId }, suggestion!.minutes);
        return { ...kept, draft: decide(next.draft, next.id, "next", planWeek) };
      }
      return !add && !declined ? { ...kept, notNow: [...kept.notNow, title] } : kept;
    });

  const open = left.filter((t) => !choiceFor(draft, t.id, planWeek)).length + (suggests && !added && !declined ? 1 : 0);
  const shown = all ? left : left.slice(0, SHOWN);

  return (
    <>
      <p className={cn("recap-left m-0 mt-1", faint)}>
        {!data ? (
          error ? (
            <>
              <span className="text-[#e5674e]">Couldn’t load your tasks: {error}</span>{" "}
              <button type="button" className={linkButton} onClick={() => void refresh()}>
                Try again
              </button>
            </>
          ) : (
            "Checking Todoist for what’s left…"
          )
        ) : left.length ? (
          `${left.length === 1 ? "One task" : `${inWords(left.length)[0].toUpperCase()}${inWords(left.length).slice(1)} tasks`} didn’t get done. Decide now, or later in Plan.`
        ) : (
          "Nothing due this week is left over."
        )}
      </p>
      <div className="mt-4">
        {shown.map((t) => (
          <Row key={t.id} id={t.id} title={t.title} detail={[goalTitle(t.goalId) ?? t.project, t.minutes && duration(t.minutes)].filter(Boolean).join(", ")}>
            {CHOICES.map((c) => {
              const on = choiceFor(draft, t.id, planWeek) === c.id;
              return (
                <ChoiceButton key={c.id} on={on} onClick={() => edit((s) => ({ ...s, draft: decide(s.draft, t.id, on ? null : c.id, planWeek) }))}>
                  {c.label}
                </ChoiceButton>
              );
            })}
          </Row>
        ))}
        {left.length > SHOWN && (
          <div className={cn(ruled, "py-3")}>
            <button type="button" className={textLink} aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? "Show less" : `Show ${left.length - SHOWN} more`}
            </button>
          </div>
        )}
        {suggests && (
          <Row
            id="suggestion"
            title={suggestion.title}
            detail={
              <>
                <span className="text-[#e09a5e]">Suggested</span>
                {goalTitle(suggestion.goalId) && `, to get ${goalTitle(suggestion.goalId)} going again`}
              </>
            }
          >
            <ChoiceButton on={Boolean(added)} onClick={() => suggest(true)}>
              Add to next week
            </ChoiceButton>
            <ChoiceButton on={declined} onClick={() => suggest(false)}>
              Not now
            </ChoiceButton>
          </Row>
        )}
      </div>
      {children}
      <div className="mt-6 flex flex-wrap items-center gap-x-[18px] gap-y-3">
        <Button className={cn("recap-plan", barButton, "h-10 bg-[#d6aa5b] px-4 text-[14px] font-semibold text-[#1b160c] hover:bg-[#e0b86f]")} onClick={onPlan}>
          Plan next week
        </Button>
        {data && (
          <span role="status" className={faint}>
            {open ? `${open} still to decide` : left.length || suggests ? "All decided. Save the plan to update Todoist." : ""}
          </span>
        )}
      </div>
    </>
  );
}

function Row({ id, title, detail, children }: { id: string; title: string; detail: ReactNode; children: ReactNode }) {
  return (
    <div data-left={id} className={cn(ruled, "flex flex-wrap items-center gap-x-4 gap-y-2.5 py-3.5")}>
      <div className="min-w-0 flex-[1_1_230px]">
        <p className="m-0 font-semibold wrap-anywhere">{title}</p>
        {detail && <p className={cn("m-0", faint)}>{detail}</p>}
      </div>
      <div className="flex gap-1.5">{children}</div>
    </div>
  );
}

function ChoiceButton({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      className={cn(
        "cursor-pointer appearance-none rounded-lg border border-solid bg-transparent px-[11px] py-[5px] text-[13px] leading-normal whitespace-nowrap [font-family:inherit]",
        on ? "border-[#d6aa5b] text-[#d6aa5b]" : "border-white/[0.09] text-[#aca69c] hover:border-[#4a453d] hover:text-[#efece6]",
      )}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
