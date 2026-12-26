import { invoke } from "@tauri-apps/api/core";
import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  Circle,
  CircleCheck,
  Compass,
  ExternalLink,
  Eye,
  EyeOff,
  Minus,
  Plus,
  Sparkles,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { writeConfigFile } from "../widgets/configFiles";
import type { YearGoal } from "../widgets/quarterlyFocus";
import type { WeekCoach, WeekData, WeekGoalEffort, WeekPersonalNoteItem, WeekProtectedTime } from "../widgets/week";
import {
  MAX_WEEK_PRIORITIES,
  applyDirectionEdits,
  buildQuarterWeeks,
  buildRidgeGeometry,
  filterRecapFeeds,
  formatHealth,
  formatMinutes,
  formatShortDate,
  formatSourceLabel,
  formatWeekday,
  makeInitialDirectionDraft,
  protectedMinutes,
  sanitizeYearGoals,
  validateDirectionDraft,
  type DirectionDraftState,
} from "./recapUtils";
import type { StudioOperations } from "./useStudioOperations";

const CHAPTERS = [
  { id: "beat-the-week", num: "1", label: "The Week" },
  { id: "beat-bigger-picture", num: "2", label: "Bigger Picture & Effort" },
  { id: "beat-weekly-monitors", num: "3", label: "Weekly Monitors" },
  { id: "beat-next-week", num: "4", label: "Next Week's Direction" },
] as const;

type ChapterId = (typeof CHAPTERS)[number]["id"];

const RIDGE_LABELS = {
  hours: "Weekly rhythm mountain ridge derived from daily focus and meeting hours",
  highlights: "Weekly rhythm mountain ridge derived from daily highlight counts",
  neutral: "Weekly rhythm neutral horizon",
};

const MAX_RING_SEGMENTS = 24;

const plainButton =
  "cursor-pointer appearance-none border-0 bg-transparent p-0 text-left [font-family:inherit]";

const openExternal = (url: string) => {
  void invoke("open_external", { url }).catch(() => {});
};

function SegmentedMilestoneRing({ milestones }: { milestones: { done: number; total: number } | null }) {
  const size = 48;
  const cx = 24;
  const cy = 24;
  const r = 19;
  const circumference = 2 * Math.PI * r;
  const total = milestones?.total ?? 0;
  const done = Math.min(Math.max(milestones?.done ?? 0, 0), total);
  const useDiscreteSegments = total > 0 && total <= MAX_RING_SEGMENTS;

  const segments = useMemo(() => {
    if (!useDiscreteSegments) return [];
    if (total === 1) {
      return [{ full: true, d: "", filled: done >= 1 }];
    }
    const gapDeg = total > 8 ? 5 : 8;
    const sweepDeg = 360 / total - gapDeg;
    return Array.from({ length: total }, (_, idx) => {
      const startDeg = -90 + idx * (360 / total) + gapDeg / 2;
      const endDeg = startDeg + sweepDeg;
      const toRad = (deg: number) => (deg * Math.PI) / 180;
      const x1 = cx + r * Math.cos(toRad(startDeg));
      const y1 = cy + r * Math.sin(toRad(startDeg));
      const x2 = cx + r * Math.cos(toRad(endDeg));
      const y2 = cy + r * Math.sin(toRad(endDeg));
      const largeArc = sweepDeg > 180 ? 1 : 0;
      return {
        full: false,
        d: `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`,
        filled: idx < done,
      };
    });
  }, [done, total, useDiscreteSegments]);

  const readout = milestones && total > 0 ? `${done}/${total}` : "—";
  const ratio = total > 0 ? Math.min(1, Math.max(0, done / total)) : 0;
  const dashOffset = circumference * (1 - ratio);

  return (
    <div
      className="recap-milestone-ring relative flex size-12 shrink-0 items-center justify-center"
      title={milestones && total > 0 ? `${done}/${total} milestones` : undefined}
      aria-label={milestones ? `${done} of ${total} milestones done` : "No milestones recorded"}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="block" aria-hidden="true">
        {total <= 0 ? (
          <circle cx={cx} cy={cy} r={r} fill="none" stroke="rgba(255,255,255,0.09)" strokeWidth={3} />
        ) : useDiscreteSegments ? (
          segments.map((seg, i) =>
            seg.full ? (
              <circle
                key={i}
                cx={cx}
                cy={cy}
                r={r}
                fill="none"
                stroke={seg.filled ? "#c9a45c" : "rgba(255,255,255,0.11)"}
                strokeWidth={3.25}
              />
            ) : (
              <path
                key={i}
                d={seg.d}
                fill="none"
                stroke={seg.filled ? "#c9a45c" : "rgba(255,255,255,0.11)"}
                strokeWidth={3.25}
                strokeLinecap="round"
              />
            ),
          )
        ) : (
          <>
            <circle cx={cx} cy={cy} r={r} fill="none" stroke="rgba(255,255,255,0.11)" strokeWidth={3.25} />
            {done > 0 && (
              <circle
                cx={cx}
                cy={cy}
                r={r}
                fill="none"
                stroke="#c9a45c"
                strokeWidth={3.25}
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={dashOffset}
                transform={`rotate(-90 ${cx} ${cy})`}
              />
            )}
          </>
        )}
      </svg>
      <span
        className={cn(
          "absolute max-w-[38px] truncate font-medium text-[#eeece6]/85 tabular-nums",
          readout.length > 5 ? "text-[9px]" : "text-[11px]",
        )}
      >
        {readout}
      </span>
    </div>
  );
}

function GoalEffortCard({
  goal,
  currentPeriodStart,
}: {
  goal: WeekGoalEffort;
  currentPeriodStart: string;
}) {
  const slots = useMemo(() => buildQuarterWeeks(goal, currentPeriodStart, 13), [goal, currentPeriodStart]);
  const maxWeekTotal = useMemo(() => Math.max(1, ...slots.map((s) => s.total)), [slots]);
  const quarterActions = useMemo(() => slots.reduce((sum, s) => sum + s.total, 0), [slots]);
  const activeWeeksCount = useMemo(() => slots.filter((s) => s.total > 0).length, [slots]);

  const defaultSelectedWeek = useMemo(() => {
    for (let i = slots.length - 1; i >= 0; i--) {
      if (slots[i].entry && slots[i].entry!.actions.length > 0) return slots[i].week;
    }
    for (let i = slots.length - 1; i >= 0; i--) {
      if (slots[i].total > 0) return slots[i].week;
    }
    return slots[slots.length - 1]?.week ?? currentPeriodStart;
  }, [slots, currentPeriodStart]);

  const [expanded, setExpanded] = useState(false);
  const [selectedWeek, setSelectedWeek] = useState<string>(defaultSelectedWeek);

  useEffect(() => {
    setSelectedWeek(defaultSelectedWeek);
  }, [defaultSelectedWeek]);

  const activeSlot = slots.find((s) => s.week === selectedWeek) ?? slots[slots.length - 1];
  const health = formatHealth(goal.health);

  const sourceBreakdown = useMemo(() => {
    const bySource = activeSlot?.entry?.bySource;
    if (!bySource) return [];
    return Object.entries(bySource).filter(([, count]) => count > 0);
  }, [activeSlot]);

  return (
    <article className="recap-goal-card rounded-xl border border-solid border-white/[0.065] bg-[#171614] transition-colors hover:border-white/[0.11]">
      <div className="p-5">
        <button
          type="button"
          className={cn(plainButton, "recap-goal-toggle flex w-full items-center gap-4")}
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
        >
          <SegmentedMilestoneRing milestones={goal.milestones} />

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h3 className="m-0 font-serif text-[18px] leading-snug font-normal tracking-tight text-[#f3f1eb]">
                {goal.title}
              </h3>
              {health && (
                <span className={cn("inline-flex items-center gap-1.5 text-[12px]", health.textClass)}>
                  <span className={cn("size-1.5 rounded-full", health.dotClass)} aria-hidden="true" />
                  {health.label}
                </span>
              )}
            </div>
            <div className="mt-1 text-[12px] text-[#eeece6]/48 tabular-nums">
              {quarterActions} {quarterActions === 1 ? "action" : "actions"} across {activeWeeksCount}{" "}
              {activeWeeksCount === 1 ? "week" : "weeks"} · click any bar for trace
            </div>
          </div>

          <span className="shrink-0 text-[#eeece6]/40">
            {expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
          </span>
        </button>

        {/* 13-week real activity bars */}
        <div className="recap-effort-bars mt-5">
          <div className="grid h-12 grid-cols-13 items-end gap-1.5">
            {slots.map((slot) => {
              const heightPct = slot.total > 0 ? Math.max(20, Math.round((slot.total / maxWeekTotal) * 100)) : 0;
              const isSelected = expanded && slot.week === selectedWeek;
              const sourceSummary = slot.entry
                ? Object.entries(slot.entry.bySource)
                    .filter(([, n]) => n > 0)
                    .map(([k, n]) => `${n} ${formatSourceLabel(k)}`)
                    .join(", ")
                : "";
              const barLabel = `Week of ${formatShortDate(slot.week)} · ${slot.total} ${slot.total === 1 ? "action" : "actions"}${sourceSummary ? ` (${sourceSummary})` : ""}`;

              return (
                <button
                  key={slot.week}
                  type="button"
                  data-week={slot.week}
                  title={barLabel}
                  aria-label={barLabel}
                  aria-pressed={isSelected}
                  onClick={() => {
                    setSelectedWeek(slot.week);
                    setExpanded(true);
                  }}
                  className={cn(
                    plainButton,
                    "recap-effort-bar group flex h-full w-full flex-col items-center justify-end rounded-sm px-0.5 py-0.5 transition-colors hover:bg-white/[0.04]",
                  )}
                >
                  <span
                    className={cn(
                      "block w-full rounded-[2px] transition-all",
                      slot.total === 0
                        ? isSelected
                          ? "h-[3px] bg-[#c9a45c]/70"
                          : "h-[2px] bg-white/[0.10] group-hover:bg-white/[0.22]"
                        : isSelected
                          ? "bg-[#c9a45c]"
                          : slot.isCurrent
                            ? "bg-[#c9a45c]/75 group-hover:bg-[#c9a45c]"
                            : "bg-[#c9a45c]/42 group-hover:bg-[#c9a45c]/75",
                    )}
                    style={slot.total > 0 ? { height: `${heightPct}%` } : undefined}
                  />
                </button>
              );
            })}
          </div>
          <div className="mt-2 flex items-center justify-between text-[10.5px] text-[#eeece6]/35 tabular-nums">
            <span>{slots[0] ? formatShortDate(slots[0].week) : ""}</span>
            <span>13-week effort</span>
            <span>{slots[slots.length - 1] ? formatShortDate(slots[slots.length - 1].week) : ""}</span>
          </div>
        </div>
      </div>

      {/* Exact actions[] trace drawer */}
      {expanded && activeSlot && (
        <div className="recap-goal-trace border-0 border-t border-solid border-white/[0.065] bg-[#131210] px-5 py-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="text-[12.5px] font-medium text-[#eeece6]/85 tabular-nums">
              Week of {formatShortDate(activeSlot.week)} · {activeSlot.total}{" "}
              {activeSlot.total === 1 ? "action" : "actions"}
            </div>
            {sourceBreakdown.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-[#eeece6]/48 tabular-nums">
                {sourceBreakdown.map(([source, count]) => (
                  <span key={source}>
                    {formatSourceLabel(source)} {count}
                  </span>
                ))}
              </div>
            )}
          </div>

          {activeSlot.entry && activeSlot.entry.actions.length > 0 ? (
            <ul className="m-0 mt-3 list-none space-y-2 p-0">
              {activeSlot.entry.actions.map((action, idx) => (
                <li
                  key={`${action.date}-${action.source}-${idx}`}
                  className="flex items-baseline gap-3 text-[13px] leading-snug"
                >
                  <span className="w-12 shrink-0 text-[11.5px] text-[#eeece6]/42 tabular-nums">
                    {formatShortDate(action.date)}
                  </span>
                  <span className="w-16 shrink-0 text-[11px] tracking-wide text-[#c9a45c]/80 uppercase">
                    {formatSourceLabel(action.source)}
                  </span>
                  <span className="min-w-0 flex-1 text-[#eeece6]/86">
                    {action.url ? (
                      <button
                        type="button"
                        className={cn(
                          plainButton,
                          "recap-action-link inline-flex items-baseline gap-1.5 text-[13px] text-[#eeece6]/88 underline-offset-4 hover:text-[#c9a45c] hover:underline",
                        )}
                        onClick={() => openExternal(action.url!)}
                      >
                        <span>{action.title}</span>
                        <ExternalLink className="size-3 shrink-0 self-center opacity-60" />
                      </button>
                    ) : (
                      action.title
                    )}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="m-0 mt-2.5 text-[12.5px] text-[#eeece6]/45">
              No logged actions for the week of {formatShortDate(activeSlot.week)}.
            </p>
          )}
        </div>
      )}
    </article>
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

/** Lower is better, so only a drop gets the accent colour. */
function ProtectedTimeCard({ data }: { data: WeekProtectedTime }) {
  const weeks = data.weeks.slice(-12);
  const current = weeks[weeks.length - 1];
  const total = protectedMinutes(current);
  const previous = weeks.length > 1 ? protectedMinutes(weeks[weeks.length - 2]) : null;
  const change = previous === null ? null : total - previous;
  const max = Math.max(1, ...weeks.map(protectedMinutes));

  return (
    <article className="recap-protected-time mt-6 rounded-xl border border-solid border-white/[0.065] bg-[#171614] p-5">
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
        <div>
          <h3 className="m-0 font-serif text-[18px] leading-snug font-normal text-[#f3f1eb]">{data.title}</h3>
          <div className="mt-2 font-serif text-[32px] leading-none text-[#f3f1eb] tabular-nums">{formatMinutes(total)}</div>
          {change !== null && (
            <div className={cn("recap-protected-change mt-2 text-[12.5px] tabular-nums", change < 0 ? "text-[#c9a45c]" : "text-[#eeece6]/60")}>
              {change === 0 ? "Same as last week" : `${formatMinutes(Math.abs(change))} ${change < 0 ? "less" : "more"} than last week`}
            </div>
          )}
        </div>
        <div className="flex h-16 items-end gap-1.5">
          {weeks.map((w) => {
            const minutes = protectedMinutes(w);
            const label = `${w.week}: ${formatMinutes(minutes)}`;
            return (
              <div
                key={w.week}
                role="img"
                aria-label={label}
                title={label}
                className={cn("recap-protected-bar w-3.5 rounded-t-[2px]", w === current ? "bg-[#c9a45c]" : "bg-white/[0.16]")}
                style={{ height: `${Math.max(3, (minutes / max) * 100)}%` }}
              />
            );
          })}
        </div>
      </div>
      <div className="mt-4 border-0 border-t border-solid border-white/[0.065] pt-3 text-[12px] text-[#eeece6]/55 tabular-nums">
        Mornings {formatMinutes(current.morning)} · Evenings {formatMinutes(current.evening)} · Sunday {formatMinutes(current.sunday)}
        {data.note && <div className="mt-1">{data.note}</div>}
      </div>
    </article>
  );
}

function CoachCard({ coach }: { coach: WeekCoach }) {
  const [showAllMoments, setShowAllMoments] = useState(false);
  const moments = coach.moments ?? [];
  const visibleMoments = showAllMoments ? moments : moments.slice(0, 3);
  const hiddenCount = Math.max(0, moments.length - visibleMoments.length);

  return (
    <article className="recap-coach-card flex flex-col rounded-xl border border-solid border-white/[0.065] bg-[#171614] p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="m-0 font-serif text-[18px] leading-snug font-normal text-[#f3f1eb]">{coach.label}</h3>
          <div className="mt-0.5 text-[11.5px] text-[#eeece6]/42 tabular-nums">
            Rubric v{String(coach.rubricVersion)}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="font-serif text-[24px] leading-none font-normal text-[#f3f1eb] tabular-nums">
            {coach.hits}
            <span className="text-[#eeece6]/35">/</span>
            {coach.chances}
          </span>
          <CoachTrendIndicator trend={coach.trend} />
        </div>
      </div>

      {(coach.best || coach.miss) && (
        <div className="mt-4 space-y-2.5">
          {coach.best && (
            <div className="border-0 border-l-2 border-solid border-[#c9a45c]/70 pl-3">
              <div className="text-[10.5px] tracking-wider text-[#c9a45c]/85 uppercase">Best moment</div>
              <p className="m-0 mt-0.5 text-[13px] leading-relaxed text-[#eeece6]/85">{coach.best}</p>
            </div>
          )}
          {coach.miss && (
            <div className="border-0 border-l-2 border-solid border-white/[0.18] pl-3">
              <div className="text-[10.5px] tracking-wider text-[#eeece6]/48 uppercase">Miss</div>
              <p className="m-0 mt-0.5 text-[13px] leading-relaxed text-[#eeece6]/74">{coach.miss}</p>
            </div>
          )}
        </div>
      )}

      {moments.length > 0 && (
        <div className="mt-4 border-0 border-t border-solid border-white/[0.065] pt-3.5">
          <div className="text-[10.5px] tracking-wider text-[#eeece6]/42 uppercase">
            Moments ({moments.length})
          </div>
          <ul className="m-0 mt-2.5 list-none space-y-2.5 p-0">
            {visibleMoments.map((m, idx) => (
              <li key={`${m.date}-${m.measure}-${idx}`} className="recap-coach-moment flex items-start gap-2.5 text-[12.5px]">
                <span
                  className={cn(
                    "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full",
                    m.hit ? "bg-[#c9a45c]/15 text-[#c9a45c]" : "bg-white/[0.06] text-[#eeece6]/45",
                  )}
                  aria-label={m.hit ? "Hit" : "Miss"}
                >
                  {m.hit ? <Check className="size-2.5" /> : <Minus className="size-2.5" />}
                </span>
                <div className="min-w-0 flex-1 leading-snug">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <span className="text-[11px] text-[#eeece6]/42 tabular-nums">{formatShortDate(m.date)}</span>
                    <span className="font-medium text-[#eeece6]/82">{m.measure}</span>
                  </div>
                  <p className="m-0 mt-0.5 text-[#eeece6]/68">{m.whatHappened}</p>
                </div>
              </li>
            ))}
          </ul>

          {moments.length > 3 && (
            <button
              type="button"
              className={cn(
                plainButton,
                "recap-coach-moments-toggle mt-3 text-[12px] text-[#c9a45c]/85 hover:text-[#c9a45c]",
              )}
              onClick={() => setShowAllMoments((prev) => !prev)}
            >
              {showAllMoments ? "Show fewer moments" : `Show ${hiddenCount} more ${hiddenCount === 1 ? "moment" : "moments"}`}
            </button>
          )}
        </div>
      )}
    </article>
  );
}

function PersonalNoteList({ title, items }: { title: string; items: WeekPersonalNoteItem[] }) {
  if (items.length === 0) return null;
  return (
    <div>
      <div className="text-[10.5px] tracking-wider text-[#eeece6]/42 uppercase">{title}</div>
      <ul className="m-0 mt-2 list-none space-y-2 p-0">
        {items.map((item, idx) => {
          const text = typeof item === "string" ? item : item.text;
          const date = typeof item === "string" ? undefined : item.date;
          const url = typeof item === "string" ? undefined : item.url;
          return (
            <li key={`${date ?? "note"}-${idx}`} className="flex items-baseline gap-2.5 text-[13.5px] leading-relaxed text-[#eeece6]/82">
              {date && <span className="w-12 shrink-0 text-[11.5px] text-[#eeece6]/40 tabular-nums">{formatShortDate(date)}</span>}
              <span className="min-w-0 flex-1">
                {url ? (
                  <button
                    type="button"
                    className={cn(
                      plainButton,
                      "recap-personal-link inline-flex items-baseline gap-1 text-[#eeece6]/85 hover:text-[#c9a45c] hover:underline",
                    )}
                    onClick={() => openExternal(url)}
                  >
                    <span>{text}</span>
                    <ExternalLink className="size-3 shrink-0 self-center opacity-60" />
                  </button>
                ) : (
                  text
                )}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export type RecapViewProps = {
  week: WeekData;
  yearGoals?: YearGoal[];
  yearLabel?: string | null;
  weekMtime?: number;
  operations?: StudioOperations;
  onWeekSaved?: (nextWeek: WeekData, nextMtime: number) => void;
  personalHidden?: boolean;
  onPersonalHiddenChange?: (hidden: boolean) => void;
  draft?: DirectionDraftState;
  onDraftChange?: (next: DirectionDraftState) => void;
};

export default function RecapView({
  week,
  yearGoals = [],
  yearLabel,
  weekMtime,
  operations,
  onWeekSaved,
  personalHidden: controlledPersonalHidden,
  onPersonalHiddenChange,
  draft: controlledDraft,
  onDraftChange,
}: RecapViewProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [activeChapter, setActiveChapter] = useState<ChapterId>("beat-the-week");
  const [uncontrolledPersonalHidden, setUncontrolledPersonalHidden] = useState(false);

  const personalHidden = controlledPersonalHidden ?? uncontrolledPersonalHidden;
  const setPersonalHidden = (next: boolean) => {
    if (onPersonalHiddenChange) onPersonalHiddenChange(next);
    else setUncontrolledPersonalHidden(next);
  };

  // Beat 4 inline editable direction form state (controlled when lifted into WeeklyStudioApp)
  const [uncontrolledDraft, setUncontrolledDraft] = useState<DirectionDraftState>(() =>
    makeInitialDirectionDraft(week),
  );
  const draft = controlledDraft ?? uncontrolledDraft;
  const updateDraft = (updater: (prev: DirectionDraftState) => DirectionDraftState) => {
    const next = updater(draft);
    if (onDraftChange) onDraftChange(next);
    else setUncontrolledDraft(next);
  };

  const [saving, setSaving] = useState(false);
  const [saveStatus, setSaveStatus] = useState<"idle" | "saved">("idle");
  const [saveError, setSaveError] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [localMtime, setLocalMtime] = useState<number | undefined>(weekMtime);

  useEffect(() => {
    setLocalMtime(weekMtime);
  }, [weekMtime]);

  const isControlledDraft = controlledDraft !== undefined;

  useEffect(() => {
    if (!isControlledDraft) {
      setUncontrolledDraft(makeInitialDirectionDraft(week));
    }
    setSaveError(null);
    setValidationError(null);
  }, [week, isControlledDraft]);

  const { priorities, practice, letGo } = draft;

  const dirty = useMemo(() => {
    const savedTitles = (week.plan?.priorities ?? []).map((p) => p.title.trim()).filter(Boolean);
    const currentTitles = priorities.map((p) => p.raw.title.trim()).filter(Boolean);
    const titlesChanged =
      savedTitles.length !== currentTitles.length || savedTitles.some((t, i) => t !== currentTitles[i]);
    const practiceOmittedWithSuggestion =
      (week.plan == null || week.plan.practice === undefined) && Boolean(week.recap?.practice?.trim());
    const letGoOmittedWithSuggestion =
      (week.plan == null || week.plan.letGo === undefined) && Boolean(week.recap?.letGo?.trim());
    const practiceChanged =
      practiceOmittedWithSuggestion || (week.plan?.practice ?? "").trim() !== practice.trim();
    const letGoChanged =
      letGoOmittedWithSuggestion || (week.plan?.letGo ?? "").trim() !== letGo.trim();
    return titlesChanged || practiceChanged || letGoChanged;
  }, [week.plan, week.recap?.practice, week.recap?.letGo, priorities, practice, letGo]);

  const liveValidationError = useMemo(
    () =>
      validateDirectionDraft({
        priorities: priorities.map((p) => p.raw),
        practice,
        letGo,
      }),
    [priorities, practice, letGo],
  );

  const safeYearGoals = useMemo(() => sanitizeYearGoals(yearGoals), [yearGoals]);
  const recap = week.recap;
  const goals = week.goals ?? week.effortByWeek ?? [];
  const coaches = week.coaches ?? [];
  const recapFeeds = useMemo(() => filterRecapFeeds(week.feeds), [week.feeds]);
  const ridge = useMemo(() => buildRidgeGeometry(recap?.days ?? []), [recap?.days]);

  const personal = week.personal;
  const hasPersonal = Boolean(
    personal &&
      ((personal.energy !== undefined && personal.energy !== null && String(personal.energy).trim() !== "") ||
        (personal.shifts && personal.shifts.length > 0) ||
        (personal.themeMoments && personal.themeMoments.length > 0) ||
        (personal.planningNote && personal.planningNote.trim() !== "")),
  );

  const jumpToChapter = (id: ChapterId) => {
    setActiveChapter(id);
    const target = scrollRef.current?.querySelector<HTMLElement>(`#${id}`) ?? document.getElementById(id);
    target?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  };

  const handleScroll = () => {
    const container = scrollRef.current;
    if (!container) return;
    const containerTop = container.getBoundingClientRect().top;
    let current: ChapterId = CHAPTERS[0].id;
    for (const ch of CHAPTERS) {
      const el = container.querySelector<HTMLElement>(`#${ch.id}`);
      if (!el) continue;
      const offset = el.getBoundingClientRect().top - containerTop;
      if (offset <= 120) current = ch.id;
    }
    setActiveChapter(current);
  };

  const handleSaveDirection = async () => {
    const draftPayload = {
      priorities: priorities.map((p) => p.raw),
      practice,
      letGo,
    };
    const invalid = validateDirectionDraft(draftPayload);
    if (invalid) {
      setValidationError(invalid);
      setSaveStatus("idle");
      return;
    }

    if (operations && !operations.begin("direction")) return;
    setValidationError(null);
    setSaving(true);
    setSaveError(null);
    setSaveStatus("idle");
    try {
      const nextWeek = applyDirectionEdits(week, draftPayload);
      const serialized = `${JSON.stringify(nextWeek, null, 2)}\n`;
      const nextMtime = await writeConfigFile("week.json", serialized, localMtime);
      setLocalMtime(nextMtime);
      setSaveStatus("saved");
      onWeekSaved?.(nextWeek, nextMtime);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setSaveError(
        msg === "conflict"
          ? "week.json changed on disk since it was loaded. Reload the studio before saving."
          : `Could not save week.json: ${msg}`,
      );
    } finally {
      operations?.finish();
      setSaving(false);
    }
  };

  const doneYearGoals = safeYearGoals.filter((g) => g.done).length;
  const dayColumnsClass = (recap?.days.length ?? 5) > 5 ? "sm:grid-cols-7" : "sm:grid-cols-5";
  const displayedValidationError = validationError ?? (dirty ? liveValidationError : null);

  return (
    <div className="flex h-full min-h-0 w-full bg-[#111110] text-[#eeece6]">
      {/* Slim Left Chapter Rail */}
      <aside
        aria-label="Friday Recap chapters"
        className="recap-chapter-rail hidden w-60 shrink-0 flex-col justify-between border-0 border-r border-solid border-white/[0.065] bg-[#111110] px-6 py-10 lg:flex"
      >
        <div>
          <div className="text-[10.5px] font-medium tracking-[0.16em] text-[#c9a45c]/80 uppercase">
            Friday Recap
          </div>
          <div className="mt-1.5 text-[12.5px] text-[#eeece6]/48 tabular-nums">
            {week.period.label ?? `${formatShortDate(week.period.start)} – ${formatShortDate(week.period.end)}`}
          </div>

          <nav className="mt-8 space-y-1">
            {CHAPTERS.map((ch) => {
              const active = activeChapter === ch.id;
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => jumpToChapter(ch.id)}
                  aria-current={active ? "location" : undefined}
                  className={cn(
                    plainButton,
                    "group relative flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-[13px] transition-colors",
                    active
                      ? "bg-white/[0.04] font-medium text-[#f3f1eb]"
                      : "text-[#eeece6]/52 hover:bg-white/[0.025] hover:text-[#eeece6]/82",
                  )}
                >
                  <span
                    className={cn(
                      "absolute top-2 bottom-2 left-0 w-[2px] rounded-full transition-colors",
                      active ? "bg-[#c9a45c]" : "bg-transparent",
                    )}
                    aria-hidden="true"
                  />
                  <span className="truncate">
                    {ch.num}. {ch.label}
                  </span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="border-0 border-t border-solid border-white/[0.065] pt-4 text-[11.5px] leading-relaxed text-[#eeece6]/38 tabular-nums">
          <div>
            {recap ? `${recap.days.length} days` : "No recap"} · {goals.length}{" "}
            {goals.length === 1 ? "goal" : "goals"}
          </div>
          <div>
            {coaches.length} {coaches.length === 1 ? "coach" : "coaches"}
            {recapFeeds.length > 0 ? ` · ${recapFeeds.length} ${recapFeeds.length === 1 ? "feed" : "feeds"}` : ""}
          </div>
        </div>
      </aside>

      {/* Single Spacious Reading Column */}
      <div ref={scrollRef} onScroll={handleScroll} className="recap-scroll min-w-0 flex-1 overflow-y-auto bg-[#111110]">
        {/* Compact chapter bar for narrow widths */}
        <div className="sticky top-0 z-10 flex items-center gap-1 overflow-x-auto border-0 border-b border-solid border-white/[0.065] bg-[#111110]/95 px-5 py-2.5 backdrop-blur-sm lg:hidden">
          {CHAPTERS.map((ch) => {
            const active = activeChapter === ch.id;
            return (
              <button
                key={ch.id}
                type="button"
                onClick={() => jumpToChapter(ch.id)}
                className={cn(
                  plainButton,
                  "shrink-0 rounded-md px-2.5 py-1 text-[12px] transition-colors",
                  active ? "bg-white/[0.07] text-[#f3f1eb]" : "text-[#eeece6]/55 hover:text-[#eeece6]/85",
                )}
              >
                {ch.num}. {ch.label}
              </button>
            );
          })}
        </div>

        <div className="recap-reading-column mx-auto w-full max-w-[820px] space-y-16 px-7 py-10 sm:px-10 sm:py-12">
          {/* BEAT 1: THE WEEK */}
          <section id="beat-the-week" className="recap-beat-week scroll-mt-10">
            <div className="text-[11px] font-medium tracking-[0.16em] text-[#c9a45c]/80 uppercase">
              01 · The Week
            </div>

            {recap ? (
              <>
                <h2 className="m-0 mt-3 font-serif text-[30px] leading-[1.18] font-normal tracking-tight text-[#f4f2ec]">
                  {recap.headline}
                </h2>
                {recap.lede && (
                  <p className="m-0 mt-3.5 max-w-[66ch] text-[15px] leading-[1.68] text-[#eeece6]/72">
                    {recap.lede}
                  </p>
                )}

                {/* Editorial Mountain Ridge SVG + Authoritative Peak / Dip Callouts */}
                <div className="mt-7 overflow-hidden rounded-xl border border-solid border-white/[0.065] bg-[#171614]">
                  <div className="px-5 pt-5 pb-3">
                    <svg
                      viewBox={`0 0 ${ridge.viewWidth} ${ridge.viewHeight}`}
                      className="recap-ridge-svg block h-auto w-full"
                      data-has-signal={ridge.hasSignal ? "true" : "false"}
                      role="img"
                      aria-label={RIDGE_LABELS[ridge.source]}
                    >
                      <defs>
                        <linearGradient id="recap-ridge-fill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#c9a45c" stopOpacity={ridge.hasSignal ? "0.24" : "0.10"} />
                          <stop offset="68%" stopColor="#c9a45c" stopOpacity="0.04" />
                          <stop offset="100%" stopColor="#c9a45c" stopOpacity="0" />
                        </linearGradient>
                      </defs>

                      {/* Quiet horizontal guide hairlines */}
                      <line
                        x1="24"
                        y1={ridge.baselineY}
                        x2={ridge.viewWidth - 24}
                        y2={ridge.baselineY}
                        stroke="rgba(255,255,255,0.07)"
                        strokeWidth="1"
                      />
                      <line
                        x1="24"
                        y1="74"
                        x2={ridge.viewWidth - 24}
                        y2="74"
                        stroke="rgba(255,255,255,0.04)"
                        strokeDasharray="3 5"
                        strokeWidth="1"
                      />

                      {ridge.areaPath && <path d={ridge.areaPath} fill="url(#recap-ridge-fill)" />}
                      {ridge.linePath && (
                        <path
                          d={ridge.linePath}
                          fill="none"
                          stroke="#c9a45c"
                          strokeOpacity={ridge.hasSignal ? "0.95" : "0.55"}
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      )}

                      {ridge.points.map((pt) => (
                        <g key={pt.day.date}>
                          <circle
                            cx={pt.x}
                            cy={pt.y}
                            r="3"
                            fill="#c9a45c"
                            opacity={ridge.hasSignal ? "0.8" : "0.45"}
                          />
                          <text
                            x={pt.x}
                            y={ridge.viewHeight - 6}
                            textAnchor="middle"
                            fill="rgba(238,236,230,0.44)"
                            fontSize="11"
                          >
                            {formatWeekday(pt.day)}
                          </text>
                        </g>
                      ))}
                    </svg>
                  </div>

                  {(recap.high || recap.low) && (
                    <div className="grid grid-cols-1 border-0 border-t border-solid border-white/[0.065] sm:grid-cols-2">
                      {recap.high && (
                        <div className="recap-peak-callout px-5 py-4">
                          <div className="flex items-center gap-2 text-[11px] font-medium tracking-[0.12em] text-[#c9a45c] uppercase">
                            <span className="size-1.5 rounded-full bg-[#c9a45c]" aria-hidden="true" />
                            Peak
                          </div>
                          <p className="m-0 mt-1.5 text-[13.5px] leading-relaxed text-[#eeece6]/86">{recap.high}</p>
                        </div>
                      )}
                      {recap.low && (
                        <div className="recap-dip-callout border-0 border-t border-solid border-white/[0.065] px-5 py-4 sm:border-t-0 sm:border-l">
                          <div className="flex items-center gap-2 text-[11px] font-medium tracking-[0.12em] text-[#eeece6]/52 uppercase">
                            <span className="size-1.5 rounded-full bg-[#eeece6]/40" aria-hidden="true" />
                            Dip
                          </div>
                          <p className="m-0 mt-1.5 text-[13.5px] leading-relaxed text-[#eeece6]/72">{recap.low}</p>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Quiet 5-day (or 7-day) Whisper Strip */}
                <div className={cn("mt-5 grid grid-cols-1 gap-3", dayColumnsClass)}>
                  {recap.days.map((day) => {
                    const hasDayHours = typeof day.focusHours === "number" || typeof day.meetingHours === "number";
                    return (
                      <div
                        key={day.date}
                        className="recap-day-whisper rounded-lg border border-solid border-white/[0.055] bg-[#151412] px-3.5 py-3"
                      >
                        <div className="flex items-baseline justify-between gap-1 text-[11px] tabular-nums">
                          <span className="font-medium text-[#eeece6]/78">{formatWeekday(day)}</span>
                          <span className="text-[#eeece6]/38">{formatShortDate(day.date)}</span>
                        </div>
                        <p className="m-0 mt-1.5 text-[12px] leading-relaxed text-[#eeece6]/64">{day.summary}</p>
                        {hasDayHours && (
                          <div className="mt-2 text-[10.5px] text-[#eeece6]/38 tabular-nums">
                            {typeof day.focusHours === "number" ? `${day.focusHours}h focus` : ""}
                            {typeof day.focusHours === "number" && typeof day.meetingHours === "number" ? " · " : ""}
                            {typeof day.meetingHours === "number" ? `${day.meetingHours}h mtg` : ""}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Quiet Moved & Stuck summary */}
                {(recap.moved.length > 0 || recap.stuck.length > 0) && (
                  <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
                    {recap.moved.length > 0 && (
                      <div className="rounded-lg border border-solid border-white/[0.055] bg-[#151412]/70 px-4 py-3.5">
                        <div className="text-[10.5px] tracking-[0.12em] text-[#c9a45c]/80 uppercase">Moved</div>
                        <ul className="m-0 mt-2 list-none space-y-2 p-0">
                          {recap.moved.map((item, idx) => (
                            <li key={`${item.title}-${idx}`} className="text-[13px] leading-snug">
                              {item.url ? (
                                <button
                                  type="button"
                                  className={cn(
                                    plainButton,
                                    "inline-flex items-baseline gap-1 font-medium text-[#eeece6]/90 hover:text-[#c9a45c] hover:underline",
                                  )}
                                  onClick={() => openExternal(item.url!)}
                                >
                                  <span>{item.title}</span>
                                  <ExternalLink className="size-3 shrink-0 self-center opacity-55" />
                                </button>
                              ) : (
                                <span className="font-medium text-[#eeece6]/90">{item.title}</span>
                              )}
                              {item.detail && <div className="mt-0.5 text-[12px] text-[#eeece6]/58">{item.detail}</div>}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {recap.stuck.length > 0 && (
                      <div className="rounded-lg border border-solid border-white/[0.055] bg-[#151412]/70 px-4 py-3.5">
                        <div className="text-[10.5px] tracking-[0.12em] text-[#eeece6]/48 uppercase">Still Stuck</div>
                        <ul className="m-0 mt-2 list-none space-y-2 p-0">
                          {recap.stuck.map((item, idx) => (
                            <li key={`${item.title}-${idx}`} className="text-[13px] leading-snug">
                              {item.url ? (
                                <button
                                  type="button"
                                  className={cn(
                                    plainButton,
                                    "inline-flex items-baseline gap-1 font-medium text-[#eeece6]/85 hover:text-[#c9a45c] hover:underline",
                                  )}
                                  onClick={() => openExternal(item.url!)}
                                >
                                  <span>{item.title}</span>
                                  <ExternalLink className="size-3 shrink-0 self-center opacity-55" />
                                </button>
                              ) : (
                                <span className="font-medium text-[#eeece6]/85">{item.title}</span>
                              )}
                              {item.detail && <div className="mt-0.5 text-[12px] text-[#eeece6]/55">{item.detail}</div>}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </>
            ) : (
              <div className="mt-4 rounded-xl border border-solid border-white/[0.065] bg-[#171614] p-6 text-sm text-[#eeece6]/58">
                No weekly recap narrative recorded for this period yet.
              </div>
            )}
          </section>

          {/* BEAT 2: BIGGER PICTURE & EFFORT */}
          <section
            id="beat-bigger-picture"
            className="recap-beat-bigger-picture scroll-mt-10 border-0 border-t border-solid border-white/[0.065] pt-12"
          >
            <div className="text-[11px] font-medium tracking-[0.16em] text-[#c9a45c]/80 uppercase">
              02 · Bigger Picture & Effort
            </div>
            <h2 className="m-0 mt-2 font-serif text-[25px] leading-snug font-normal tracking-tight text-[#f4f2ec]">
              Where your effort actually went
            </h2>
            <p className="m-0 mt-1.5 text-[13.5px] text-[#eeece6]/54">
              Milestones completed and real actions traced across the quarter. Select any goal or week bar to inspect provenance.
            </p>

            {/* Compact Yearly Goals Compass (omitted gracefully when absent) */}
            {safeYearGoals.length > 0 && (
              <div className="recap-year-goals mt-6 rounded-xl border border-solid border-white/[0.065] bg-[#171614] p-5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-[11px] font-medium tracking-[0.14em] text-[#c9a45c]/85 uppercase">
                    <Compass className="size-3.5 shrink-0" />
                    <span>{yearLabel ? `${yearLabel} Yearly Compass` : "Yearly Compass"}</span>
                  </div>
                  <span className="text-[11.5px] text-[#eeece6]/45 tabular-nums">
                    {doneYearGoals}/{safeYearGoals.length} complete
                  </span>
                </div>
                <ul className="m-0 mt-3.5 grid list-none grid-cols-1 gap-3 p-0 sm:grid-cols-3">
                  {safeYearGoals.map((yg, idx) => (
                    <li
                      key={yg.id ?? `${yg.title}-${idx}`}
                      className="flex items-start gap-2.5 rounded-lg border border-solid border-white/[0.05] bg-[#131210] px-3.5 py-3"
                    >
                      {yg.done ? (
                        <CircleCheck className="mt-0.5 size-3.5 shrink-0 text-[#c9a45c]" aria-label="Done" />
                      ) : (
                        <Circle className="mt-0.5 size-3.5 shrink-0 text-[#eeece6]/32" aria-label="In progress" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div
                          className={cn(
                            "text-[13px] leading-snug font-medium",
                            yg.done ? "text-[#eeece6]/48 line-through" : "text-[#eeece6]/88",
                          )}
                        >
                          {yg.title}
                        </div>
                        {yg.success && (
                          <div className="mt-1 text-[11.5px] leading-snug text-[#eeece6]/48">{yg.success}</div>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Quarterly Goals & 13-week Effort Traces */}
            <div className="mt-6 space-y-4">
              {goals.length > 0 ? (
                goals.map((goal) => (
                  <GoalEffortCard key={goal.id} goal={goal} currentPeriodStart={week.period.start} />
                ))
              ) : (
                <div className="rounded-xl border border-solid border-white/[0.065] bg-[#171614] p-5 text-[13.5px] text-[#eeece6]/52">
                  No quarterly goals recorded in week.json yet.
                </div>
              )}
            </div>
          </section>

          {/* BEAT 3: WEEKLY MONITORS */}
          <section
            id="beat-weekly-monitors"
            className="recap-beat-monitors scroll-mt-10 border-0 border-t border-solid border-white/[0.065] pt-12"
          >
            <div className="text-[11px] font-medium tracking-[0.16em] text-[#c9a45c]/80 uppercase">
              03 · Weekly Monitors
            </div>
            <h2 className="m-0 mt-2 font-serif text-[25px] leading-snug font-normal tracking-tight text-[#f4f2ec]">
              Coaching moments & recurring signals
            </h2>
            <p className="m-0 mt-1.5 text-[13.5px] text-[#eeece6]/54">
              Exact hits over chances against each coach rubric. Trends appear only when backed by comparable weeks on the same rubric.
            </p>

            {week.protectedTime && <ProtectedTimeCard data={week.protectedTime} />}

            {coaches.length > 0 ? (
              <div
                className={cn(
                  "recap-coaches-grid mt-6 grid grid-cols-1 gap-4",
                  coaches.length > 1 && "md:grid-cols-2",
                )}
              >
                {coaches.map((coach) => (
                  <CoachCard key={coach.slug} coach={coach} />
                ))}
              </div>
            ) : (
              <div className="mt-6 rounded-xl border border-solid border-white/[0.065] bg-[#171614] p-5 text-[13.5px] text-[#eeece6]/52">
                No coaching monitors configured for this week.
              </div>
            )}

            {/* Pluggable week.feeds[] where placement is "recap" or "both" */}
            {recapFeeds.length > 0 && (
              <div className="recap-feeds mt-8 space-y-4">
                <div className="text-[11px] font-medium tracking-[0.14em] text-[#eeece6]/45 uppercase">
                  Weekly Feeds
                </div>
                <div
                  className={cn(
                    "grid grid-cols-1 gap-4",
                    recapFeeds.length > 1 && "md:grid-cols-2",
                  )}
                >
                  {recapFeeds.map((feed) => (
                    <article
                      key={feed.id}
                      className="recap-feed-card rounded-xl border border-solid border-white/[0.065] bg-[#171614] p-5"
                    >
                      <h3 className="m-0 font-serif text-[17px] font-normal text-[#f3f1eb]">{feed.title}</h3>
                      {feed.items.length > 0 ? (
                        <ul className="m-0 mt-3 list-none space-y-2.5 p-0">
                          {feed.items.map((item, idx) => (
                            <li
                              key={`${feed.id}-${idx}`}
                              className="border-0 border-t border-solid border-white/[0.05] pt-2.5 first:border-t-0 first:pt-0"
                            >
                              <div className="flex items-baseline justify-between gap-2">
                                {item.url ? (
                                  <button
                                    type="button"
                                    className={cn(
                                      plainButton,
                                      "inline-flex items-baseline gap-1 text-[13.5px] font-medium text-[#eeece6]/88 hover:text-[#c9a45c] hover:underline",
                                    )}
                                    onClick={() => openExternal(item.url!)}
                                  >
                                    <span>{item.title}</span>
                                    <ExternalLink className="size-3 shrink-0 self-center opacity-55" />
                                  </button>
                                ) : (
                                  <span className="text-[13.5px] font-medium text-[#eeece6]/88">{item.title}</span>
                                )}
                                {item.date && (
                                  <span className="shrink-0 text-[11px] text-[#eeece6]/40 tabular-nums">
                                    {formatShortDate(item.date)}
                                  </span>
                                )}
                              </div>
                              {item.subtitle && (
                                <div className="mt-0.5 text-[12px] text-[#eeece6]/55">{item.subtitle}</div>
                              )}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="m-0 mt-2 text-[12.5px] text-[#eeece6]/45">No items this week.</p>
                      )}
                    </article>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* BEAT 4: REFLECTION & NEXT WEEK'S DIRECTION */}
          <section
            id="beat-next-week"
            className="recap-beat-direction scroll-mt-10 border-0 border-t border-solid border-white/[0.065] pt-12 pb-10"
          >
            <div className="text-[11px] font-medium tracking-[0.16em] text-[#c9a45c]/80 uppercase">
              04 · Reflection & Next Week's Direction
            </div>
            <h2 className="m-0 mt-2 font-serif text-[25px] leading-snug font-normal tracking-tight text-[#f4f2ec]">
              Set the compass before Monday
            </h2>
            <p className="m-0 mt-1.5 text-[13.5px] text-[#eeece6]/54">
              Name next week's priorities, one practice to carry forward, and one thing to intentionally let go.
            </p>

            {/* Optional Local-Only Personal Context Whisper Card */}
            {hasPersonal && personal && (
              <div className="recap-personal-card mt-6 rounded-xl border border-solid border-white/[0.065] bg-[#171614] p-5">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Sparkles className="size-3.5 text-[#c9a45c]/80" />
                    <span className="text-[11px] font-medium tracking-[0.14em] text-[#eeece6]/70 uppercase">
                      Personal Context
                    </span>
                    <span className="text-[11px] text-[#eeece6]/38">· Local only</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPersonalHidden(!personalHidden)}
                    className={cn(
                      plainButton,
                      "recap-personal-toggle inline-flex items-center gap-1.5 rounded-md border border-solid border-white/[0.08] px-2.5 py-1 text-[11.5px] text-[#eeece6]/65 transition-colors hover:border-white/[0.16] hover:text-[#eeece6]",
                    )}
                    aria-pressed={personalHidden}
                  >
                    {personalHidden ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}
                    <span>{personalHidden ? "Show" : "Hide"}</span>
                  </button>
                </div>

                {personalHidden ? (
                  <div
                    data-blurred="true"
                    className="recap-personal-body relative mt-4 overflow-hidden rounded-lg bg-[#131210] px-4 py-6"
                  >
                    <div aria-hidden="true" className="space-y-2.5 opacity-25 blur-sm select-none">
                      <div className="h-3 w-2/5 rounded bg-white/15" />
                      <div className="h-3 w-4/5 rounded bg-white/10" />
                      <div className="h-3 w-3/5 rounded bg-white/10" />
                    </div>
                    <div className="absolute inset-0 flex items-center justify-center">
                      <span className="rounded-md border border-solid border-white/[0.08] bg-[#111110]/90 px-3 py-1.5 text-[12px] text-[#eeece6]/70">
                        Personal notes hidden
                      </span>
                    </div>
                  </div>
                ) : (
                  <div data-blurred="false" className="recap-personal-body mt-4 space-y-4">
                    {personal.energy !== undefined &&
                      personal.energy !== null &&
                      String(personal.energy).trim() !== "" && (
                        <div>
                          <div className="text-[10.5px] tracking-wider text-[#eeece6]/42 uppercase">Energy</div>
                          <div className="mt-1 text-[13.5px] text-[#eeece6]/85">{String(personal.energy)}</div>
                        </div>
                      )}
                    {personal.shifts && <PersonalNoteList title="Shifts" items={personal.shifts} />}
                    {personal.themeMoments && (
                      <PersonalNoteList title="Theme Moments" items={personal.themeMoments} />
                    )}
                    {personal.planningNote && (
                      <blockquote className="m-0 border-0 border-l-2 border-solid border-[#c9a45c]/60 pl-3.5 font-serif text-[14.5px] leading-relaxed text-[#eeece6]/78 italic">
                        {personal.planningNote}
                      </blockquote>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Editable Handoff Cards: Priorities, Practice, Let Go */}
            <form
              className="recap-handoff-form mt-6 space-y-6 rounded-xl border border-solid border-white/[0.065] bg-[#171614] p-6"
              onSubmit={(e) => {
                e.preventDefault();
                if (!saving) void handleSaveDirection();
              }}
            >
              {/* Next Week's 1–3 Priorities */}
              <div>
                <div className="flex items-baseline justify-between gap-2">
                  <label className="text-[12px] font-medium tracking-[0.12em] text-[#eeece6]/78 uppercase">
                    Next Week's 1–3 Priorities
                  </label>
                  {priorities.length < MAX_WEEK_PRIORITIES && (
                    <button
                      type="button"
                      className={cn(
                        plainButton,
                        "recap-add-priority inline-flex items-center gap-1 text-[12px] text-[#c9a45c]/85 hover:text-[#c9a45c]",
                      )}
                      onClick={() => {
                        setSaveStatus("idle");
                        setValidationError(null);
                        updateDraft((prev) => ({
                          ...prev,
                          priorities: [
                            ...prev.priorities,
                            { key: `p-new-${Date.now()}-${prev.priorities.length}`, raw: { title: "" } },
                          ],
                        }));
                      }}
                    >
                      <Plus className="size-3.5" />
                      <span>Add priority</span>
                    </button>
                  )}
                </div>

                <div className="mt-3 space-y-2.5">
                  {priorities.map((row, idx) => (
                    <div key={row.key} className="flex items-center gap-2.5">
                      <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-solid border-[#c9a45c]/35 bg-[#c9a45c]/10 text-[11px] font-medium text-[#c9a45c] tabular-nums">
                        {idx + 1}
                      </span>
                      <Input
                        value={row.raw.title}
                        aria-label={`Priority ${idx + 1}`}
                        placeholder={`Priority ${idx + 1} for next week…`}
                        onChange={(e) => {
                          const value = e.target.value;
                          setSaveStatus("idle");
                          setValidationError(null);
                          updateDraft((prev) => ({
                            ...prev,
                            priorities: prev.priorities.map((item, i) =>
                              i === idx ? { ...item, raw: { ...item.raw, title: value } } : item,
                            ),
                          }));
                        }}
                        className="box-border border-solid border-white/[0.09] bg-[#111110] [font-family:inherit] text-[13.5px] text-[#f3f1eb] placeholder:text-[#eeece6]/30 focus-visible:border-[#c9a45c]/70"
                      />
                      {priorities.length > 1 && (
                        <button
                          type="button"
                          aria-label={`Remove priority ${idx + 1}`}
                          onClick={() => {
                            setSaveStatus("idle");
                            setValidationError(null);
                            updateDraft((prev) => ({
                              ...prev,
                              priorities: prev.priorities.filter((_, i) => i !== idx),
                            }));
                          }}
                          className={cn(
                            plainButton,
                            "recap-remove-priority flex size-7 shrink-0 items-center justify-center rounded-md text-[#eeece6]/38 transition-colors hover:bg-white/[0.06] hover:text-[#eeece6]/80",
                          )}
                        >
                          <X className="size-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* One Thing to Practice + One Thing to Let Go */}
              <div className="grid grid-cols-1 gap-5 border-0 border-t border-solid border-white/[0.065] pt-5 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="recap-practice"
                    className="block text-[12px] font-medium tracking-[0.12em] text-[#eeece6]/78 uppercase"
                  >
                    One Thing to Practice
                  </label>
                  <p className="m-0 mt-1 text-[11.5px] text-[#eeece6]/42">
                    Whispered quietly in your desktop Theme widget.
                  </p>
                  <Textarea
                    id="recap-practice"
                    rows={3}
                    value={practice}
                    placeholder="One concrete habit or intention to practice next week…"
                    onChange={(e) => {
                      setSaveStatus("idle");
                      updateDraft((prev) => ({ ...prev, practice: e.target.value }));
                    }}
                    className="mt-2.5 box-border min-h-[82px] resize-y border-solid border-white/[0.09] bg-[#111110] [font-family:inherit] text-[13.5px] leading-relaxed text-[#f3f1eb] placeholder:text-[#eeece6]/30 focus-visible:border-[#c9a45c]/70"
                  />
                </div>

                <div>
                  <label
                    htmlFor="recap-let-go"
                    className="block text-[12px] font-medium tracking-[0.12em] text-[#eeece6]/78 uppercase"
                  >
                    One Thing to Let Go
                  </label>
                  <p className="m-0 mt-1 text-[11.5px] text-[#eeece6]/42">
                    Name what stays deliberately off next week's plate.
                  </p>
                  <Textarea
                    id="recap-let-go"
                    rows={3}
                    value={letGo}
                    placeholder="What you are intentionally deferring or dropping…"
                    onChange={(e) => {
                      setSaveStatus("idle");
                      updateDraft((prev) => ({ ...prev, letGo: e.target.value }));
                    }}
                    className="mt-2.5 box-border min-h-[82px] resize-y border-solid border-white/[0.09] bg-[#111110] [font-family:inherit] text-[13.5px] leading-relaxed text-[#f3f1eb] placeholder:text-[#eeece6]/30 focus-visible:border-[#c9a45c]/70"
                  />
                </div>
              </div>

              {/* Save status + button */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-0 border-t border-solid border-white/[0.065] pt-4">
                <div className="min-h-[20px] text-[12.5px]">
                  {displayedValidationError ? (
                    <span className="recap-validation-error text-[#e6b566]">{displayedValidationError}</span>
                  ) : saveError ? (
                    <span className="recap-save-error text-[#e5674e]">{saveError}</span>
                  ) : saveStatus === "saved" ? (
                    <span className="recap-save-status inline-flex items-center gap-1.5 text-[#c9a45c]">
                      <Check className="size-3.5" />
                      Saved to week.json
                    </span>
                  ) : dirty ? (
                    <span className="text-[#eeece6]/48">Unsaved changes</span>
                  ) : (
                    <span className="text-[#eeece6]/38">Synced with week.json</span>
                  )}
                </div>

                <Button
                  type="submit"
                  size="sm"
                  disabled={saving || Boolean(operations?.active) || !dirty}
                  className="recap-save-direction cursor-pointer border-0 bg-[#c9a45c] px-4 text-[#111110] hover:bg-[#d5b36d] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {saving ? "Saving…" : "Save direction"}
                </Button>
              </div>
            </form>
          </section>
        </div>
      </div>
    </div>
  );
}
