import { useState } from "react";
import { cn } from "@/lib/utils";
import type { WeekData } from "../widgets/week";
import RecapCoaches from "./RecapCoaches";
import { RecapDone } from "./RecapTasks";
import { type GoalRow, dayOf, goalRows, goalsHeadline, journalNotes, monthOf, quarterWeeks } from "./recapUtils";

/** Without a CSS reset, a plain button needs its browser styles taken off. */
export const plainButton =
  "cursor-pointer appearance-none border-0 bg-transparent p-0 text-left text-inherit [font-family:inherit] [font-size:inherit] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#c9a45c]";

export const textLink = cn(
  plainButton,
  "text-[13px] text-[#aca69c] underline decoration-[#4a453d] underline-offset-[3px] hover:text-[#efece6]",
);
export const heading = "m-0 font-serif text-[23px] leading-[1.25] font-normal tracking-tight text-balance text-[#f4f2ec]";
/** Rows are divided by a line above each. */
export const ruled = "border-0 border-t border-solid border-white/[0.09]";
const muted = "text-[#aca69c]";
export const faint = "text-[13px] text-[#8f897f]";

type Props = {
  week: WeekData;
  personalHidden: boolean;
  onPersonalHiddenChange: (hidden: boolean) => void;
};

export default function RecapView({ week, personalHidden, onPersonalHiddenChange }: Props) {
  const { recap } = week;
  const weeks = quarterWeeks(week.period.start);
  const goals = goalRows(week, weeks);

  return (
    <div className="recap-scroll h-full overflow-y-auto bg-[#111110] text-[14.5px] leading-[1.55] text-[#efece6]">
      <article className="mx-auto box-border flex w-full max-w-[776px] flex-col gap-16 px-7 pt-14 pb-20 sm:px-12">
        <header>
          <h1 className="recap-headline m-0 font-serif text-[34px] leading-[1.12] font-normal tracking-tight text-balance text-[#f4f2ec] sm:text-[42px]">
            {recap?.headline ?? "No recap written for this week yet"}
          </h1>
          {recap?.lede && <p className={cn("m-0 mt-4 max-w-[56ch] text-[16.5px] leading-[1.6]", muted)}>{recap.lede}</p>}
        </header>

        <RecapCoaches coaches={week.coaches ?? []} protectedTime={week.protectedTime} />

        {goals.length > 0 && (
          <section className="recap-goals">
            <h2 className={heading}>{goalsHeadline(goals)}</h2>
            <GoalDots rows={goals} weeks={weeks} current={week.period.start} />
            <RecapDone week={week} goals={goals} />
          </section>
        )}

        <Patterns week={week} personalHidden={personalHidden} />

        <Journal notes={journalNotes(week)} hidden={personalHidden} onHiddenChange={onPersonalHiddenChange} />
      </article>
    </div>
  );
}

function GoalDots({ rows, weeks, current }: { rows: GoalRow[]; weeks: string[]; current: string }) {
  const most = Math.max(1, ...rows.flatMap((r) => r.counts.map((c) => c ?? 0)));
  const columns = { gridTemplateColumns: `repeat(${weeks.length}, minmax(0, 21px))` };
  const grid = "grid grid-cols-1 gap-x-7 gap-y-2.5 sm:grid-cols-[minmax(0,1fr)_auto]";
  return (
    <>
      <div className={cn(grid, "mt-5 mb-2.5 items-end")}>
        <p className={cn("m-0", faint)}>
          Week {weeks.indexOf(current) + 1} of {weeks.length}. Bigger dots mean more done.
        </p>
        <div className="grid text-[12px] text-[#8f897f]" style={columns} aria-hidden="true">
          {weeks.map((w, i) => (
            <span key={w} className="overflow-visible whitespace-nowrap">
              {i === 0 || monthOf(w) !== monthOf(weeks[i - 1]) ? monthOf(w) : ""}
            </span>
          ))}
        </div>
      </div>
      {rows.map((g) => (
        <div key={g.id} data-goal={g.id} className={cn(grid, ruled, "items-start py-[15px]")}>
          <div className="min-w-0">
            <p className="m-0 font-semibold">{g.title}</p>
            <p className={cn("recap-goal-line m-0 wrap-anywhere", g.state === "quiet" ? "text-[#e09a5e]" : muted)}>{g.line}</p>
            <EarlierWeeks weeks={g.earlier} />
          </div>
          <div
            className="grid h-[22px] items-center justify-items-center"
            style={columns}
            role="img"
            aria-label={`Done each week: ${g.counts.filter((c) => c !== null).join(", ")}`}
          >
            {g.counts.map((count, i) => {
              const now = weeks[i] === current;
              const label = count === null ? undefined : `Week of ${dayOf(weeks[i])}: ${count} done`;
              if (!count) {
                return (
                  <span
                    key={weeks[i]}
                    title={label}
                    className={cn(
                      count === null ? "size-[3px] rounded-full bg-[#37332d]" : "h-0.5 w-[7px] rounded-full bg-[#5a544a]",
                      count === 0 && now && g.state === "quiet" && "bg-[#e09a5e]",
                    )}
                  />
                );
              }
              const size = 5 + Math.sqrt(count / most) * 15;
              return (
                <span key={weeks[i]} title={label} className={cn("rounded-full", now ? "bg-[#d6aa5b]" : "bg-[#6b5c3f]")} style={{ width: size, height: size }} />
              );
            })}
          </div>
        </div>
      ))}
    </>
  );
}

function EarlierWeeks({ weeks }: { weeks: GoalRow["earlier"] }) {
  const [open, setOpen] = useState(false);
  if (!weeks.length) return null;
  return (
    <>
      {open && (
        <ul className="recap-goal-earlier m-0 mt-3 list-none space-y-2.5 p-0 text-[13.5px]">
          {weeks.map((w) => (
            <li key={w.week}>
              <span className={faint}>Week of {dayOf(w.week)}</span>
              <p className={cn("m-0", muted)}>{w.summary}</p>
            </li>
          ))}
        </ul>
      )}
      <button type="button" className={cn(textLink, "mt-1.5")} aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? "Hide earlier weeks" : "Earlier weeks"}
      </button>
    </>
  );
}

function Journal({ notes, hidden, onHiddenChange }: { notes: string[]; hidden: boolean; onHiddenChange: (hidden: boolean) => void }) {
  const [all, setAll] = useState(false);
  if (!notes.length) return null;
  const [first, ...rest] = notes;
  return (
    <section className="recap-journal" aria-label="From your journal">
      {!hidden && (
        <>
          <p className="m-0 font-serif text-[24px] leading-[1.32] tracking-tight text-balance text-[#f4f2ec] sm:text-[30px]">{first}</p>
          {all && rest.map((n) => <p key={n} className="m-0 mt-3 font-serif text-[18px] leading-normal text-[#efece6]">{n}</p>)}
        </>
      )}
      <div className={cn("flex flex-wrap items-center gap-x-[18px] gap-y-1.5", !hidden && "mt-3.5")}>
        <span className={faint}>From your journal, only on this Mac</span>
        {!hidden && rest.length > 0 && (
          <button type="button" className={textLink} aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? "Show less" : `${rest.length} more`}
          </button>
        )}
        <button type="button" className={textLink} onClick={() => onHiddenChange(!hidden)}>
          {hidden ? "Show" : "Hide"}
        </button>
      </div>
    </section>
  );
}

/** What only shows across several weeks. One from your journal comes first, and goes when personal is hidden. */
function Patterns({ week, personalHidden }: { week: WeekData; personalHidden: boolean }) {
  const personal = personalHidden ? null : week.personal?.insight;
  const patterns = [...(personal ? [personal] : []), ...(week.recap?.patterns ?? [])];
  if (!patterns.length) return null;
  return (
    <section className="recap-patterns">
      <h2 className={heading}>Across the weeks</h2>
      <ul className="m-0 mt-5 list-none p-0">
        {patterns.map((p) => (
          <li key={p.title} className={cn(ruled, "py-[15px]")}>
            <p className="m-0 max-w-[62ch] font-semibold">{p.title}</p>
            {p.detail && <p className={cn("m-0 mt-1 max-w-[62ch]", muted)}>{p.detail}</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}
