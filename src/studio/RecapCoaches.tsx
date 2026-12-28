import { ArrowDownRight, ArrowRight, ArrowUpRight, ChevronDown, ChevronRight, Info } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import type { WeekCoach, WeekCoachActivity, WeekCoachWeek, WeekProtectedTime } from "../widgets/week";
import { plainButton } from "./planUi";
import { faint, heading, textLink } from "./RecapView";
import { addDaysIso, dayOf, formatMinutes, formatPercent, measureStats, mondayOfWeek, monthOf, protectedMinutes, type MeasureStats } from "./recapUtils";

const eyebrow = "text-[10.5px] tracking-wider uppercase";

function CoachTrendIndicator({ trend }: { trend: WeekCoach["trend"] }) {
  if (trend !== "up" && trend !== "down" && trend !== "flat") return null;
  const { Icon, label, cls } =
    trend === "up"
      ? { Icon: ArrowUpRight, label: "Trending up", cls: "text-emerald-300/85" }
      : trend === "down"
        ? { Icon: ArrowDownRight, label: "Trending down", cls: "text-[#e6b566]" }
        : { Icon: ArrowRight, label: "Steady", cls: "text-[#eeece6]/50" };
  return (
    <span className={cn("recap-coach-trend inline-flex", cls)} role="img" title={label} aria-label={label}>
      <Icon className="size-4 shrink-0" />
    </span>
  );
}

function protectedStats(data: WeekProtectedTime) {
  const weeks = data.weeks.slice(-52);
  const current = weeks[weeks.length - 1];
  const total = protectedMinutes(current);
  const change = weeks.length > 1 ? total - protectedMinutes(weeks[weeks.length - 2]) : null;
  return { weeks, current, total, change };
}

type RowProps = {
  id: string;
  title: string;
  /** The number the row leads with. */
  score: ReactNode;
  /** Short facts beside the title. */
  facts: ReactNode;
  /** One sentence that stays visible while the row is closed. */
  note?: string | null;
  children: ReactNode;
};

function Row({ id, title, score, facts, note, children }: RowProps) {
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <article
      data-coach={id}
      className="recap-coach-row rounded-xl border border-solid border-white/[0.065] bg-[#171614] transition-colors hover:border-white/[0.11]"
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((prev) => !prev)}
        className={cn(plainButton, "recap-coach-toggle flex w-full items-center gap-5 px-5 py-4")}
      >
        <span className="flex w-28 shrink-0 items-center gap-1.5 font-serif text-[28px] leading-none text-[#f3f1eb] tabular-nums">
          {score}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
            <span className="font-serif text-[17px] leading-snug text-[#f3f1eb]">{title}</span>
            <span className="text-[12.5px] text-[#eeece6]/65 tabular-nums">{facts}</span>
          </span>
          {note && <span className="mt-1 block text-[13px] leading-snug text-[#eeece6]/60">{note}</span>}
        </span>
        <Chevron className="size-4 shrink-0 text-[#eeece6]/45" aria-hidden="true" />
      </button>
      {open && (
        <div id={panelId} className="recap-coach-panel border-0 border-t border-solid border-white/[0.065] px-5 py-5">
          {children}
        </div>
      )}
    </article>
  );
}

/** "2026-W52" reads as "week 52". */
const weekText = (week: string) => `week of ${dayOf(mondayOfWeek(week))}`;

const outOf = "text-[16px] text-[#eeece6]/45";

const fractionOf = (value: ReactNode, whole: number) => (
  <span>
    {value}
    <span className={outOf}>/{whole}</span>
  </span>
);

const weeksText = (n: number) => (n === 1 ? "in its one scored week" : `over ${n} scored weeks`);

/** The latest week's measures, weakest first over recent weeks. */
function weakestFirst(history: WeekCoachWeek[]) {
  const rate = (label: string) => measureStats(history, label)?.rate ?? Infinity;
  return [...(history[history.length - 1]?.measures ?? [])].sort((a, b) => (rate(a.label) < rate(b.label) ? -1 : rate(a.label) > rate(b.label) ? 1 : 0));
}

/** How the level moved since the last scored week and what holds it back, or null with no earlier level. */
function levelFacts(score: number, history: WeekCoachWeek[]): string[] | null {
  const before = history[history.length - 2];
  if (before?.level === undefined) return null;
  const gap = Math.round((score - before.level) * 10) / 10;
  const since = mondayOfWeek(before.week) === addDaysIso(mondayOfWeek(history[history.length - 1].week), -7) ? "the week before" : "the last score";
  const weakest = weakestFirst(history).find((m) => measureStats(history, m.label));
  return [
    gap === 0 ? `Same as ${since}` : `${Math.abs(gap)} ${gap > 0 ? "higher" : "lower"} than ${since}`,
    ...(weakest ? [`most room: ${weakest.label.toLowerCase()}`] : []),
  ];
}

/** A level leads when there is one, then the coach's first measure over recent weeks, then this week's hits. */
function coachHeadline(coach: WeekCoach): { score: ReactNode; facts: (string | false)[] } {
  const { level, hits, chances } = coach;
  const history = coach.history ?? [];
  const thisWeek = chances > 0 && `${hits}/${chances} hits this week`;
  if (level) {
    return {
      score: fractionOf(level.score, 10),
      facts: [
        ...(levelFacts(level.score, history) ?? [`Level ${Math.floor(level.score)}${level.name ? ` · ${level.name}` : ""}`]),
        level.week !== undefined && `scored ${level.week} this week`,
        thisWeek,
      ],
    };
  }
  const label = history[history.length - 1]?.measures[0]?.label;
  const stats = label ? measureStats(history, label) : null;
  if (stats) {
    return {
      score: <span>{formatPercent(stats.rate)}</span>,
      facts: [
        `${label} ${weeksText(stats.weeks)}`,
        stats.before !== null && `${formatPercent(stats.before)} in the ${stats.weeks} before`,
        thisWeek || "nothing to score this week",
      ],
    };
  }
  return {
    score: chances > 0 ? fractionOf(hits, chances) : <span>—</span>,
    facts: [chances > 0 ? "hits this week" : "Nothing to score this week"],
  };
}

function CoachRow({ coach }: { coach: WeekCoach }) {
  const { score, facts } = coachHeadline(coach);
  return (
    <Row
      id={coach.slug}
      title={coach.label}
      score={
        <>
          {score}
          {!coach.history?.length && <CoachTrendIndicator trend={coach.trend} />}
        </>
      }
      facts={facts.filter(Boolean).join(" · ")}
      note={coach.tip ? `Next week: ${coach.tip}` : coach.best}
    >
      <CoachDetail coach={coach} />
    </Row>
  );
}

const CHANGE_TEXT = { up: "clearly up", down: "clearly down", none: "no clear change" };

function statsText({ weeks, rate, before, change }: MeasureStats): string {
  const now = `${formatPercent(rate)} ${weeksText(weeks)}`;
  if (before === null) return now;
  return `${now}, ${formatPercent(before)} before: ${change ? CHANGE_TEXT[change] : "too few to compare"}`;
}

function About({ label, text }: { label: string; text: string }) {
  return (
    <Tooltip>
      <TooltipTrigger
        aria-label={`What ${label} means`}
        className={cn(plainButton, "recap-coach-about inline-flex text-[#eeece6]/40 hover:text-[#eeece6]/85 focus-visible:text-[#eeece6]/85")}
      >
        <Info className="size-3.5" aria-hidden="true" />
      </TooltipTrigger>
      <TooltipContent side="right">{text}</TooltipContent>
    </Tooltip>
  );
}

type HistoryBar = { week: string; ratio: number | null; text: string };

function HistoryRow({ label, about, value, detail, bars }: { label: string; about?: string; value: string; detail?: string; bars: HistoryBar[] }) {
  return (
    <li className="recap-coach-measure flex items-end gap-5">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 text-[13px] text-[#eeece6]/85">
          {label}
          {about && <About label={label} text={about} />}
        </div>
        {detail && <div className="mt-0.5 text-[12px] leading-snug text-[#eeece6]/55 tabular-nums">{detail}</div>}
      </div>
      <div className="flex h-9 shrink-0 items-end gap-1">
        {bars.map((bar, idx) => {
          const text = `${bar.week}: ${bar.text}`;
          return (
            <span
              key={bar.week}
              role="img"
              aria-label={text}
              title={text}
              className={cn(
                "w-3 rounded-t-[2px]",
                bar.ratio === null ? "bg-white/[0.07]" : idx === bars.length - 1 ? "bg-[#c9a45c]" : "bg-[#c9a45c]/45",
              )}
              style={{ height: bar.ratio === null ? 2 : `${Math.max(8, bar.ratio * 100)}%` }}
            />
          );
        })}
      </div>
      <div className="w-12 shrink-0 text-right text-[13px] text-[#eeece6]/90 tabular-nums">{value}</div>
    </li>
  );
}

function CoachHistory({ history, levelAbout }: { history: WeekCoachWeek[]; levelAbout?: string }) {
  const latest = history[history.length - 1];
  const levels = history.filter((h) => h.level !== undefined);
  // Without a level the first measure is the headline, so the coach's own order stays.
  const measures = levels.length > 0 ? weakestFirst(history) : latest.measures;
  return (
    <div className="recap-coach-history">
      <div className={cn(eyebrow, "text-[#eeece6]/48")}>
        {history.length === 1 ? "First scored week" : `Last ${history.length} scored weeks`}, through {weekText(latest.week)}
      </div>
      <ul className="m-0 mt-3 list-none space-y-3.5 p-0">
        {levels.length > 0 && (
          <HistoryRow
            label="Level"
            about={levelAbout}
            value={String(levels[levels.length - 1].level)}
            bars={history.map((h) => ({
              week: h.week,
              ratio: h.level === undefined ? null : h.level / 10,
              text: h.level === undefined ? "no level" : `${h.level} of 10`,
            }))}
          />
        )}
        {measures.map(({ label, hits, chances, about }) => {
          const stats = measureStats(history, label);
          return (
            <HistoryRow
              key={label}
              label={label}
              about={about}
              value={chances > 0 ? `${hits}/${chances}` : "—"}
              detail={stats ? statsText(stats) : undefined}
              bars={history.map((h) => {
                const m = h.measures.find((x) => x.label === label);
                return m && m.chances > 0
                  ? { week: h.week, ratio: m.hits / m.chances, text: `${m.hits}/${m.chances}` }
                  : { week: h.week, ratio: null, text: "no chances" };
              })}
            />
          );
        })}
      </ul>
    </div>
  );
}

function Point({ label, text, accent = false }: { label: string; text: string; accent?: boolean }) {
  return (
    <div className={cn("border-0 border-l-2 border-solid pl-3", accent ? "border-[#c9a45c]/70" : "border-white/[0.18]")}>
      <div className={cn(eyebrow, accent ? "text-[#c9a45c]/85" : "text-[#eeece6]/48")}>{label}</div>
      <p className="m-0 mt-0.5 text-[13px] leading-relaxed text-[#eeece6]/82">{text}</p>
    </div>
  );
}

type Moment = NonNullable<WeekCoach["moments"]>[number];

/** One event is often scored on several measures; show it once with all of them. Events with a miss come first. */
function groupMoments(moments: Moment[]) {
  const groups = new Map<string, { date: string; whatHappened: string; scores: Moment[] }>();
  for (const m of moments) {
    const key = `${m.date}|${m.whatHappened}`;
    const group = groups.get(key);
    if (group) group.scores.push(m);
    else groups.set(key, { date: m.date, whatHappened: m.whatHappened, scores: [m] });
  }
  const missed = (g: { scores: Moment[] }) => g.scores.some((s) => !s.hit);
  return [...groups.values()].sort((a, b) => Number(missed(b)) - Number(missed(a)));
}

/** "Missed: Reused setup · Hit: Clear brief" */
function resultText(scores: Moment[]): string {
  const names = (hit: boolean) => [...new Set(scores.filter((s) => s.hit === hit).map((s) => s.measure))].join(", ");
  return [names(false) && `Missed: ${names(false)}`, names(true) && `Hit: ${names(true)}`].filter(Boolean).join(" · ");
}

/** A single week swings a lot, so the trend compares four-week averages. */
function CoachActivity({ activity }: { activity: WeekCoachActivity }) {
  const weeks = activity.weeks.slice(-52);
  const average = (part: typeof weeks) => Math.round(part.reduce((sum, w) => sum + w.count, 0) / part.length);
  const unit = activity.label.toLowerCase();
  return (
    <div className="recap-coach-activity mt-5 border-0 border-t border-solid border-white/[0.065] pt-3.5">
      <div className={cn(eyebrow, "flex items-center gap-1.5 text-[#eeece6]/48")}>
        {activity.label}
        {activity.about && <About label={activity.label} text={activity.about} />}
      </div>
      <div className="mt-2 mb-4 flex flex-wrap items-baseline gap-x-3 text-[12.5px] text-[#eeece6]/65 tabular-nums">
        <span className="font-serif text-[22px] leading-none text-[#f3f1eb]">{weeks[weeks.length - 1].count}</span>
        <span>
          this week
          {weeks.length >= 8 && ` · ${average(weeks.slice(-4))} a week over the last 4, ${average(weeks.slice(-8, -4))} in the 4 before`}
        </span>
      </div>
      <WeekBars className="recap-activity-bar" bars={weeks.map((w) => ({ week: w.week, value: w.count, text: `${w.count} ${unit}` }))} />
    </div>
  );
}

function CoachDetail({ coach }: { coach: WeekCoach }) {
  const [showAllMoments, setShowAllMoments] = useState(false);
  const moments = groupMoments(coach.moments ?? []);
  const visibleMoments = showAllMoments ? moments : moments.slice(0, 3);
  const hiddenCount = moments.length - visibleMoments.length;
  const history = coach.history ?? [];

  return (
    <>
      {history.length > 0 && <CoachHistory history={history} levelAbout={coach.level?.about} />}
      {(coach.best || coach.miss) && (
        <div className={cn("recap-coach-points space-y-3", history.length > 0 && "mt-5 border-0 border-t border-solid border-white/[0.065] pt-4")}>
          {coach.best && <Point label="Best moment" text={coach.best} accent />}
          {coach.miss && <Point label="Miss" text={coach.miss} />}
        </div>
      )}

      {moments.length > 0 && (
        <div className="mt-5 border-0 border-t border-solid border-white/[0.065] pt-3.5">
          <div className={cn(eyebrow, "text-[#eeece6]/48")}>Moments ({moments.length})</div>
          <ul className="m-0 mt-3 list-none space-y-3.5 p-0">
            {visibleMoments.map((m, idx) => (
              <li key={`${m.date}-${m.whatHappened}`} className="recap-coach-moment flex gap-4 text-[13px] leading-relaxed">
                <span className="w-12 shrink-0 whitespace-nowrap text-[12px] leading-[1.75] text-[#eeece6]/48 tabular-nums">
                  {/* A run of moments from one day says the day once. */}
                  <span className={cn(visibleMoments[idx - 1]?.date === m.date && "sr-only")}>{dayOf(m.date)}</span>
                </span>
                <div className="min-w-0 flex-1">
                  <p className="m-0 text-[#eeece6]/82">{m.whatHappened.replace(/`/g, "")}</p>
                  <div className="mt-0.5 text-[12px] text-[#eeece6]/48">{resultText(m.scores)}</div>
                </div>
              </li>
            ))}
          </ul>
          {moments.length > 3 && (
            <button
              type="button"
              className={cn(textLink, "recap-coach-moments-toggle mt-3")}
              onClick={() => setShowAllMoments((prev) => !prev)}
            >
              {showAllMoments ? "Show fewer moments" : `Show ${hiddenCount} more ${hiddenCount === 1 ? "moment" : "moments"}`}
            </button>
          )}
        </div>
      )}

      {coach.activity && <CoachActivity activity={coach.activity} />}

      <div className={cn("mt-4 tabular-nums", faint)}>Rubric v{String(coach.rubricVersion)}</div>
    </>
  );
}

/** Lower is better, so only a drop gets the accent colour. */
function ProtectedTimeRow({ data }: { data: WeekProtectedTime }) {
  const { total, change } = protectedStats(data);
  return (
    <Row
      id="protected-time"
      title={data.title}
      score={<span className="text-[22px]">{formatMinutes(total)}</span>}
      facts={
        change !== null && (
          <span className={cn("recap-protected-change", change < 0 && "text-[#c9a45c]")}>
            {change === 0 ? "Same as the week before" : `${formatMinutes(Math.abs(change))} ${change < 0 ? "less" : "more"} than the week before`}
          </span>
        )
      }
      note={data.note}
    >
      <ProtectedTimeDetail data={data} />
    </Row>
  );
}

/** One bar a week with the months under them. The last week stands out. */
function WeekBars({ bars, className }: { bars: { week: string; value: number; text: string }[]; className: string }) {
  const max = Math.max(1, ...bars.map((b) => b.value));
  const months = bars.map((b) => monthOf(mondayOfWeek(b.week)));
  return (
    <>
      <div className="flex h-20 items-end gap-[3px]">
        {bars.map((b, i) => {
          const label = `Week of ${dayOf(mondayOfWeek(b.week))}: ${b.text}`;
          return (
            <div
              key={b.week}
              role="img"
              aria-label={label}
              title={label}
              className={cn(className, "flex-1 rounded-t-[2px]", i === bars.length - 1 ? "bg-[#c9a45c]" : "bg-white/[0.16]")}
              style={{ height: `${Math.max(3, (b.value / max) * 100)}%` }}
            />
          );
        })}
      </div>
      <div className="mt-1.5 flex gap-[3px] text-[11px] text-[#eeece6]/48" aria-hidden="true">
        {bars.map((b, i) => (
          <span key={b.week} className="min-w-0 flex-1 overflow-visible whitespace-nowrap">
            {months[i] !== months[i - 1] && months[i]}
          </span>
        ))}
      </div>
    </>
  );
}

function ProtectedTimeDetail({ data }: { data: WeekProtectedTime }) {
  const { weeks, current } = protectedStats(data);
  return (
    <>
      <WeekBars className="recap-protected-bar" bars={weeks.map((w) => ({ week: w.week, value: protectedMinutes(w), text: formatMinutes(protectedMinutes(w)) }))} />
      <div className="mt-4 border-0 border-t border-solid border-white/[0.065] pt-3 text-[12.5px] text-[#eeece6]/65 tabular-nums">
        {`W${weekText(current.week).slice(1)}`}: mornings {formatMinutes(current.morning)} · evenings {formatMinutes(current.evening)} · Sunday {formatMinutes(current.sunday)}
      </div>
    </>
  );
}

/** The recap's coaches: one expandable row per coach, then protected time. */
export default function RecapCoaches({ coaches, protectedTime }: { coaches: WeekCoach[]; protectedTime?: WeekProtectedTime }) {
  if (coaches.length === 0 && !protectedTime) return null;
  return (
    <section className="recap-coaches space-y-3">
      <h2 className={cn(heading, "mb-5!")}>What your coaches saw</h2>
      {coaches.map((coach) => (
        <CoachRow key={coach.slug} coach={coach} />
      ))}
      {protectedTime && <ProtectedTimeRow data={protectedTime} />}
    </section>
  );
}
