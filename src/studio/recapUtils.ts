import type { YearGoal } from "../widgets/quarterlyFocus";
import {
  resolveWorkHours,
  type WeekCoachWeek,
  type WeekData,
  type WeekFeed,
  type WeekProtectedWeek,
  type WeekGoalEffort,
  type WeekGoalEffortWeek,
  type WeekGoalHealth,
  type WeekPriority,
  type WeekRecapDay,
} from "../widgets/week";

export const plainButton =
  "cursor-pointer appearance-none border-0 bg-transparent p-0 text-left [font-family:inherit]";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const DAY_MS = 24 * 60 * 60 * 1000;

function parseIsoUtcMs(isoDate: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

export function formatShortDate(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!m) return isoDate;
  const monthIdx = Number(m[2]) - 1;
  const day = Number(m[3]);
  const month = MONTHS[monthIdx];
  return month ? `${month} ${day}` : isoDate;
}

export function formatWeekday(day: WeekRecapDay): string {
  if (day.weekday) return day.weekday;
  const ms = parseIsoUtcMs(day.date);
  if (ms === null) return "";
  return WEEKDAYS[new Date(ms).getUTCDay()] ?? "";
}

export function addDaysIso(isoDate: string, deltaDays: number): string {
  const ms = parseIsoUtcMs(isoDate);
  if (ms === null) return isoDate;
  const d = new Date(ms + deltaDays * DAY_MS);
  const y = d.getUTCFullYear();
  const mo = String(d.getUTCMonth() + 1).padStart(2, "0");
  const da = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${mo}-${da}`;
}

/**
 * Strictly sanitizes optional `yearGoals` from quarterly-focus.json so malformed
 * entries (e.g. `null`, primitives, or missing titles) are omitted cleanly.
 */
export function sanitizeYearGoals(raw: unknown): YearGoal[] {
  if (!Array.isArray(raw)) return [];
  const clean: YearGoal[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    if (typeof record.title !== "string" || record.title.trim().length === 0) continue;
    clean.push({
      id: typeof record.id === "string" && record.id.trim().length > 0 ? record.id.trim() : undefined,
      title: record.title.trim(),
      success:
        typeof record.success === "string" && record.success.trim().length > 0 ? record.success.trim() : null,
      done: typeof record.done === "boolean" ? record.done : false,
    });
  }
  return clean;
}

export type QuarterWeekSlot = {
  week: string;
  total: number;
  entry: WeekGoalEffortWeek | null;
  isCurrent: boolean;
};

/**
 * Builds a 13-week timeline ending on the latest week between the current period start
 * and the goal's recorded weeks, mapping real weekly entries to their exact slots.
 */
export function buildQuarterWeeks(goal: WeekGoalEffort, currentPeriodStart: string, windowSize = 13): QuarterWeekSlot[] {
  let anchor = currentPeriodStart;
  for (const w of goal.weeks) {
    if (w.week > anchor) anchor = w.week;
  }

  const anchorMs = parseIsoUtcMs(anchor);
  if (anchorMs === null) {
    return goal.weeks.slice(-windowSize).map((entry) => ({
      week: entry.week,
      total: entry.total,
      entry,
      isCurrent: entry.week === currentPeriodStart,
    }));
  }

  const byWeek = new Map<string, WeekGoalEffortWeek>();
  for (const w of goal.weeks) {
    byWeek.set(w.week, w);
  }

  const slots: QuarterWeekSlot[] = [];
  for (let i = windowSize - 1; i >= 0; i--) {
    const slotWeek = addDaysIso(anchor, -i * 7);
    const entry = byWeek.get(slotWeek) ?? null;
    slots.push({
      week: slotWeek,
      total: entry?.total ?? 0,
      entry,
      isCurrent: slotWeek === currentPeriodStart,
    });
  }
  return slots;
}

export type RidgePoint = {
  x: number;
  y: number;
  day: WeekRecapDay;
};

export type RidgeGeometry = {
  viewWidth: number;
  viewHeight: number;
  baselineY: number;
  hasSignal: boolean;
  source: "hours" | "highlights" | "neutral";
  points: RidgePoint[];
  linePath: string;
  areaPath: string;
};

/**
 * Computes a calm editorial Mountain Ridge SVG contour solely from real daily signals
 * (`focusHours` / `meetingHours`, or varying `highlights` counts). When no distinguishing
 * daily metrics exist, draws a neutral flat horizon without inventing weekday extrema.
 */
export function buildRidgeGeometry(days: WeekRecapDay[]): RidgeGeometry {
  const viewWidth = 720;
  const viewHeight = 148;
  const padX = 42;
  const topY = 26;
  const bottomY = 98;
  const neutralY = 74;
  const baselineY = 122;

  if (days.length === 0) {
    return {
      viewWidth,
      viewHeight,
      baselineY,
      hasSignal: false,
      source: "neutral",
      points: [],
      linePath: "",
      areaPath: "",
    };
  }

  const hasHours = days.some((d) => typeof d.focusHours === "number" || typeof d.meetingHours === "number");
  const rawSignals = hasHours
    ? days.map((d) => (d.focusHours ?? 0) - (d.meetingHours ?? 0))
    : days.map((d) => d.highlights?.length ?? 0);

  const min = Math.min(...rawSignals);
  const max = Math.max(...rawSignals);
  const span = max - min;
  const hasSignal = span > 0.001;

  const stepX = days.length > 1 ? (viewWidth - padX * 2) / (days.length - 1) : 0;
  const points: RidgePoint[] = days.map((day, i) => {
    const x = days.length > 1 ? padX + i * stepX : viewWidth / 2;
    const y = hasSignal ? bottomY - ((rawSignals[i] - min) / span) * (bottomY - topY) : neutralY;
    return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)), day };
  });

  let linePath = `M ${points[0].x} ${points[0].y}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const dx = Number(((p1.x - p0.x) * 0.44).toFixed(1));
    linePath += ` C ${(p0.x + dx).toFixed(1)} ${p0.y}, ${(p1.x - dx).toFixed(1)} ${p1.y}, ${p1.x} ${p1.y}`;
  }

  const first = points[0];
  const last = points[points.length - 1];
  const areaPath = `${linePath} L ${last.x} ${baselineY} L ${first.x} ${baselineY} Z`;

  return {
    viewWidth,
    viewHeight,
    baselineY,
    hasSignal,
    source: !hasSignal ? "neutral" : hasHours ? "hours" : "highlights",
    points,
    linePath,
    areaPath,
  };
}

export const protectedMinutes = (w: WeekProtectedWeek) => w.morning + w.evening + w.sunday;

/** 45 -> "45 min", 120 -> "2 h", 585 -> "9 h 45 min". */
export function formatMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** Strictly returns feeds whose placement is "recap" or "both" (schema default "both"), excluding "plan". */
export function filterRecapFeeds(feeds: WeekFeed[] | undefined): WeekFeed[] {
  return (feeds ?? []).filter((f) => {
    const placement = f.placement ?? "both";
    return placement === "recap" || placement === "both";
  });
}

export function formatSourceLabel(source: string): string {
  switch (source.toLowerCase()) {
    case "todoist":
      return "Todoist";
    case "obsidian":
      return "Obsidian";
    case "linear":
      return "Linear";
    case "meeting":
      return "Meeting";
    default:
      return source.length > 0 ? source[0].toUpperCase() + source.slice(1) : source;
  }
}

export type HealthDisplay = {
  label: string;
  dotClass: string;
  textClass: string;
};

export function formatHealth(health: WeekGoalHealth): HealthDisplay | null {
  switch (health) {
    case "onTrack":
      return { label: "On track", dotClass: "bg-emerald-400/80", textClass: "text-emerald-200/80" };
    case "moving":
      return { label: "Moving", dotClass: "bg-emerald-400/75", textClass: "text-emerald-200/80" };
    case "atRisk":
      return { label: "At risk", dotClass: "bg-[#e6b566]", textClass: "text-[#e6b566]" };
    case "slow":
      return { label: "Slow", dotClass: "bg-[#e6b566]/85", textClass: "text-[#e6b566]/90" };
    case "offTrack":
      return { label: "Off track", dotClass: "bg-[#e5674e]", textClass: "text-[#e5674e]" };
    case "stalled":
      return { label: "Stalled", dotClass: "bg-[#e5674e]/90", textClass: "text-[#e5674e]/90" };
    case "quiet":
      return { label: "Quiet", dotClass: "bg-[#eeece6]/35", textClass: "text-[#eeece6]/50" };
    case "paused":
      return { label: "Paused", dotClass: "bg-[#eeece6]/35", textClass: "text-[#eeece6]/50" };
    case "none":
    case null:
    default:
      return null;
  }
}

export type DraftPriorityRow = {
  key: string;
  raw: WeekPriority;
};

export type DirectionDraftState = {
  priorities: DraftPriorityRow[];
  practice: string;
  letGo: string;
};

export type DirectionDraft = {
  priorities: WeekPriority[];
  practice: string;
  letGo: string;
};

export function makeInitialDirectionDraft(week: WeekData): DirectionDraftState {
  const existing = week.plan?.priorities ?? [];
  const priorities: DraftPriorityRow[] =
    existing.length === 0
      ? [{ key: "p-draft-0", raw: { title: "" } }]
      : existing.map((p, i) => ({ key: p.id ?? `p-row-${i}`, raw: { ...p } }));
  const practice =
    week.plan != null && week.plan.practice !== undefined
      ? (week.plan.practice ?? "")
      : (week.recap?.practice ?? "");
  const letGo =
    week.plan != null && week.plan.letGo !== undefined
      ? (week.plan.letGo ?? "")
      : (week.recap?.letGo ?? "");
  return {
    priorities,
    practice,
    letGo,
  };
}

/**
 * Produces a schema-compliant WeekData with updated Next Week direction fields,
 * resetting plan.status to "draft" and confirmedAt to null so post-confirmation
 * edits must be re-confirmed and reach downstream sync, while preserving every
 * other section, capacity, existing metadata on edited priorities, and
 * reconciling any focusBlocks whose priorityId was removed.
 */
export function applyDirectionEdits(
  week: WeekData,
  draft: DirectionDraft,
  nowIso: string = new Date().toISOString(),
): WeekData {
  const cleanedPriorities: WeekPriority[] = [];
  for (const item of draft.priorities) {
    const title = item.title.trim();
    if (!title) continue;
    cleanedPriorities.push({ ...item, title });
  }

  const remainingPriorityIds = new Set<string>();
  for (const item of cleanedPriorities) {
    if (item.id) remainingPriorityIds.add(item.id);
  }

  const practice = draft.practice.trim() || null;
  const letGo = draft.letGo.trim() || null;

  const workHours = resolveWorkHours(week.workHours);
  const existingPlan = week.plan;
  const nextPlan = existingPlan
    ? {
        ...existingPlan,
        status: "draft" as const,
        confirmedAt: null,
        priorities: cleanedPriorities,
        practice,
        letGo,
        focusBlocks: existingPlan.focusBlocks.map((block) =>
          block.priorityId && !remainingPriorityIds.has(block.priorityId)
            ? { ...block, priorityId: null }
            : block,
        ),
      }
    : {
        status: "draft" as const,
        confirmedAt: null,
        priorities: cleanedPriorities,
        practice,
        letGo,
        focusBlocks: [],
        capacity: {
          workHours: (workHours.end - workHours.start) * (workHours.includeWeekend ? 7 : 5),
          meetingHours: 0,
          focusHours: 0,
        },
      };

  return {
    ...week,
    updatedAt: nowIso,
    plan: nextPlan,
  };
}

const COMPARE_WEEKS = 4;
const MIN_CHANCES = 25;
const CLEAR_CHANGE = 0.25;

export type MeasureStats = {
  weeks: number;
  rate: number;
  /** The rate over the weeks before those, or null when there aren't enough. */
  before: number | null;
  /** Null when either side has too few chances to compare. */
  change: "up" | "down" | "none" | null;
};

/**
 * One measure over its last four scored weeks against the four before. Single weeks are mostly
 * chance, so a change needs 25 chances on both sides and a 25 point gap.
 */
export function measureStats(history: WeekCoachWeek[], label: string): MeasureStats | null {
  const scored = history.flatMap((h) => h.measures.filter((m) => m.label === label && m.chances > 0));
  if (scored.length === 0) return null;
  const add = (weeks: typeof scored) => ({
    hits: weeks.reduce((sum, m) => sum + m.hits, 0),
    chances: weeks.reduce((sum, m) => sum + m.chances, 0),
  });
  const recentWeeks = scored.slice(-COMPARE_WEEKS);
  const recent = add(recentWeeks);
  const rate = recent.hits / recent.chances;
  if (scored.length < COMPARE_WEEKS * 2) return { weeks: recentWeeks.length, rate, before: null, change: null };
  const earlier = add(scored.slice(-COMPARE_WEEKS * 2, -COMPARE_WEEKS));
  const before = earlier.hits / earlier.chances;
  const enough = recent.chances >= MIN_CHANCES && earlier.chances >= MIN_CHANCES;
  const gap = rate - before;
  const change = !enough ? null : gap >= CLEAR_CHANGE ? "up" : gap <= -CLEAR_CHANGE ? "down" : "none";
  return { weeks: recentWeeks.length, rate, before, change };
}

export const formatPercent = (rate: number): string => `${Math.round(rate * 100)}%`;
