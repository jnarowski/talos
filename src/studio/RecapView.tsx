import { ArrowDownRight, ArrowRight, ArrowUpRight, Check, Minus } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import type { WeekCoach, WeekData, WeekProtectedTime } from "../widgets/week";
import { saveWeekChange, weekChange } from "../widgets/weekChange";
import { plainButton } from "./planUi";
import { RecapDone, RecapNext } from "./RecapTasks";
import { type GoalRow, addDaysIso, formatMinutes, goalRows, goalsHeadline, journalNotes, protectedMinutes, quarterWeeks } from "./recapUtils";

export const textLink = cn(
  plainButton,
  "text-[13px] text-[#aca69c] underline decoration-[#4a453d] underline-offset-[3px] hover:text-[#efece6]",
);
export const heading = "m-0 font-serif text-[23px] leading-[1.25] font-normal tracking-tight text-balance text-[#f4f2ec]";
/** Rows are divided by a line above each. */
export const ruled = "border-0 border-t border-solid border-white/[0.09]";
const muted = "text-[#aca69c]";
export const faint = "text-[13px] text-[#8f897f]";

const monthOf = (monday: string) => new Date(`${addDaysIso(monday, 4)}T12:00`).toLocaleDateString("en-US", { month: "short" });
const dayOf = (iso: string) => new Date(`${iso}T12:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });

type Props = {
  week: WeekData;
  personalHidden: boolean;
  onPersonalHiddenChange: (hidden: boolean) => void;
  onPlan: () => void;
};

export default function RecapView({ week, personalHidden, onPersonalHiddenChange, onPlan }: Props) {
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

        {goals.length > 0 && (
          <section className="recap-goals">
            <h2 className={heading}>{goalsHeadline(goals)}</h2>
            <GoalDots rows={goals} weeks={weeks} current={week.period.start} />
            <RecapDone week={week} goals={goals} />
          </section>
        )}

        <Journal notes={journalNotes(week)} hidden={personalHidden} onHiddenChange={onPersonalHiddenChange} />

        {week.protectedTime && <ProtectedTime data={week.protectedTime} />}

        <Insight week={week} personalHidden={personalHidden} />

        <Coaches week={week} />

        <section className="recap-next">
          <h2 className={heading}>Before you plan next week</h2>
          <RecapNext week={week} onPlan={onPlan}>
            <Change key={week.period.start} week={week} />
          </RecapNext>
        </section>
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
        <div key={g.id} data-goal={g.id} className={cn(grid, ruled, "items-center py-[15px]")}>
          <div className="min-w-0">
            <p className="m-0 font-semibold">{g.title}</p>
            <p className={cn("recap-goal-line m-0 wrap-anywhere", g.state === "quiet" ? "text-[#e09a5e]" : muted)}>{g.line}</p>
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

function ProtectedTime({ data }: { data: WeekProtectedTime }) {
  const weeks = data.weeks.slice(-12);
  const current = weeks[weeks.length - 1];
  const total = protectedMinutes(current);
  const change = weeks.length > 1 ? total - protectedMinutes(weeks[weeks.length - 2]) : null;
  const most = Math.max(1, ...weeks.map(protectedMinutes));
  return (
    <section className="recap-protected-time">
      <h2 className={heading}>{data.title}</h2>
      <div className="mt-4 flex flex-wrap items-end justify-between gap-x-8 gap-y-5">
        <div>
          <p className="m-0 font-serif text-[34px] leading-none text-[#f4f2ec] tabular-nums">{formatMinutes(total)}</p>
          {change !== null && (
            <p className={cn("recap-protected-change m-0 mt-2", change < 0 ? "text-[#d6aa5b]" : muted)}>
              {change === 0 ? "Same as last week" : `${formatMinutes(Math.abs(change))} ${change < 0 ? "less" : "more"} than last week`}
            </p>
          )}
        </div>
        <div className="flex h-16 items-end gap-1.5">
          {weeks.map((w) => {
            const label = `${w.week}: ${formatMinutes(protectedMinutes(w))}`;
            return (
              <div
                key={w.week}
                role="img"
                aria-label={label}
                title={label}
                className={cn("recap-protected-bar w-3.5 rounded-t-[2px]", w === current ? "bg-[#d6aa5b]" : "bg-[#6b5c3f]")}
                style={{ height: `${Math.max(3, (protectedMinutes(w) / most) * 100)}%` }}
              />
            );
          })}
        </div>
      </div>
      <p className={cn("m-0 mt-4", faint)}>
        Mornings {formatMinutes(current.morning)} · Evenings {formatMinutes(current.evening)} · Sunday {formatMinutes(current.sunday)}
      </p>
      {data.note && <p className={cn("m-0 mt-1", faint)}>{data.note}</p>}
    </section>
  );
}

function Insight({ week, personalHidden }: { week: WeekData; personalHidden: boolean }) {
  const insight = (!personalHidden && week.personal?.insight) || week.recap?.insight;
  if (!insight) return null;
  return (
    <section className="recap-insight">
      <h2 className={heading}>{insight.title}</h2>
      <p className={cn("m-0 mt-2 max-w-[58ch]", muted)}>{insight.detail}</p>
    </section>
  );
}

function Coaches({ week }: { week: WeekData }) {
  const coaches = week.coaches ?? [];
  if (!coaches.length) return null;
  return (
    <section className="recap-coaches">
      <h2 className={heading}>What your AI coaches saw</h2>
      <div className={cn("recap-coaches-grid mt-5 grid grid-cols-1 items-start gap-4", coaches.length > 1 && "md:grid-cols-2")}>
        {coaches.map((c) => (
          <CoachCard key={c.slug} coach={c} />
        ))}
      </div>
    </section>
  );
}

function CoachTrendIndicator({ trend }: { trend: WeekCoach["trend"] }) {
  if (trend !== "up" && trend !== "down" && trend !== "flat") return null;
  const config =
    trend === "up"
      ? { Icon: ArrowUpRight, label: "Trending up", cls: "text-emerald-300/85" }
      : trend === "down"
        ? { Icon: ArrowDownRight, label: "Trending down", cls: "text-[#e6b566]" }
        : { Icon: ArrowRight, label: "Steady", cls: "text-[#eeece6]/50" };
  const { Icon } = config;
  return (
    <span
      className={cn("recap-coach-trend inline-flex items-center gap-0.5 text-[11.5px]", config.cls)}
      title={config.label}
      aria-label={config.label}
    >
      <Icon className="size-3.5 shrink-0" />
    </span>
  );
}

function CoachCard({ coach }: { coach: WeekCoach }) {
  const [open, setOpen] = useState(false);
  const moments = coach.moments ?? [];
  return (
    <article data-coach={coach.slug} className="recap-coach-card rounded-xl border border-solid border-white/[0.065] bg-[#171614] p-5">
      <div className="flex items-center justify-between gap-3">
        <h3 className="m-0 min-w-0 font-serif text-[18px] leading-snug font-normal text-[#f3f1eb]">{coach.label}</h3>
        {coach.chances > 0 && (
          <div className="flex shrink-0 items-center gap-2">
            <span className="font-serif text-[22px] leading-none text-[#f3f1eb] tabular-nums">
              {coach.hits}
              <span className="text-[#8f897f]">/</span>
              {coach.chances}
            </span>
            <CoachTrendIndicator trend={coach.trend} />
          </div>
        )}
      </div>
      {coach.tip && <p className="m-0 mt-2.5">{coach.tip}</p>}
      {coach.best && <CoachNote label="Best" text={coach.best} line="border-[#c9a45c]/70" />}
      {coach.miss && <CoachNote label="Miss" text={coach.miss} line="border-white/[0.18]" />}
      {open && (
        <ul className={cn(ruled, "m-0 mt-4 list-none space-y-3 p-0 pt-4")}>
          {moments.map((m, i) => (
            <li key={`${m.date}-${m.measure}-${i}`} className="recap-coach-moment flex items-start gap-2.5 text-[13px] leading-snug">
              <span
                role="img"
                aria-label={m.hit ? "Hit" : "Miss"}
                className={cn(
                  "flex size-4 shrink-0 items-center justify-center rounded-full",
                  m.hit ? "bg-[#c9a45c]/15 text-[#c9a45c]" : "bg-white/[0.06] text-[#8f897f]",
                )}
              >
                {m.hit ? <Check className="size-2.5" /> : <Minus className="size-2.5" />}
              </span>
              <div className="min-w-0 flex-1">
                <span className="font-medium">{m.measure}</span> <span className="text-[12px] text-[#8f897f]">{dayOf(m.date)}</span>
                <p className={cn("m-0 mt-0.5", muted)}>{m.whatHappened}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
      {moments.length > 0 && (
        <button type="button" className={cn(textLink, "mt-4")} aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Hide moments" : `See ${moments.length} ${moments.length === 1 ? "moment" : "moments"}`}
        </button>
      )}
    </article>
  );
}

function CoachNote({ label, text, line }: { label: string; text: string; line: string }) {
  return (
    <p className={cn("m-0 mt-3 border-0 border-l-2 border-solid pl-3 text-[13.5px]", line, muted)}>
      <span className="font-semibold text-[#efece6]">{label}</span> {text}
    </p>
  );
}

function Change({ week }: { week: WeekData }) {
  const [text, setText] = useState(() => weekChange(week));
  return (
    <label className="mt-7 block font-semibold">
      One change to try
      <textarea
        rows={2}
        value={text}
        placeholder="Leave it empty to skip"
        className="recap-change mt-2.5 box-border block field-sizing-content min-h-[76px] w-full resize-none rounded-[10px] border border-solid border-white/[0.09] bg-[#1b1916] px-4 py-3.5 text-[16px] leading-normal font-normal text-[#efece6] [font-family:inherit] placeholder:text-[#8f897f] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#d6aa5b]"
        onChange={(e) => {
          setText(e.target.value);
          saveWeekChange(week, e.target.value);
        }}
      />
      <span className={cn("mt-2 block font-normal", faint)}>Shows at the top of Plan and under your theme.</span>
    </label>
  );
}
