import {
  resolveWorkHours,
  type WeekData,
  type WeekFeed,
  type WeekGoalEffort,
  type WeekGoalEffortWeek,
  type WeekGoalHealth,
  type WeekPriority,
  type WeekRecapDay,
} from "../widgets/week";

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
  score: number;
};

export type RidgeGeometry = {
  viewWidth: number;
  viewHeight: number;
  baselineY: number;
  points: RidgePoint[];
  peakIndex: number;
  dipIndex: number;
  linePath: string;
  areaPath: string;
};

const FALLBACK_CONTOUR = [0.46, 0.72, 0.94, 0.34, 0.64, 0.56, 0.5];

/**
 * Computes a calm editorial Mountain Ridge SVG contour from real day signals
 * (focusHours, meetingHours, highlights), falling back to a quiet contour when absent.
 */
export function buildRidgeGeometry(days: WeekRecapDay[]): RidgeGeometry {
  const viewWidth = 720;
  const viewHeight = 156;
  const padX = 42;
  const topY = 28;
  const bottomY = 96;
  const baselineY = 128;

  if (days.length === 0) {
    return {
      viewWidth,
      viewHeight,
      baselineY,
      points: [],
      peakIndex: -1,
      dipIndex: -1,
      linePath: "",
      areaPath: "",
    };
  }

  const hasHours = days.some((d) => typeof d.focusHours === "number" || typeof d.meetingHours === "number");
  const rawScores = days.map((d, i) => {
    if (hasHours) {
      return (d.focusHours ?? 0) * 1.4 - (d.meetingHours ?? 0) * 0.45 + (d.highlights?.length ?? 0) * 0.4;
    }
    const highlightBoost = (d.highlights?.length ?? 0) * 0.15;
    return (FALLBACK_CONTOUR[i % FALLBACK_CONTOUR.length] ?? 0.5) + highlightBoost;
  });

  const min = Math.min(...rawScores);
  const max = Math.max(...rawScores);
  const span = max - min;

  const normalized = rawScores.map((s, i) => {
    if (span < 0.001) return FALLBACK_CONTOUR[i % FALLBACK_CONTOUR.length] ?? 0.5;
    return (s - min) / span;
  });

  const stepX = days.length > 1 ? (viewWidth - padX * 2) / (days.length - 1) : 0;
  const points: RidgePoint[] = days.map((day, i) => {
    const x = days.length > 1 ? padX + i * stepX : viewWidth / 2;
    const norm = normalized[i];
    const y = bottomY - norm * (bottomY - topY);
    return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)), day, score: rawScores[i] };
  });

  let peakIndex = 0;
  let dipIndex = 0;
  for (let i = 1; i < points.length; i++) {
    if (points[i].y < points[peakIndex].y) peakIndex = i;
    if (points[i].y > points[dipIndex].y) dipIndex = i;
  }
  if (points.length > 1 && dipIndex === peakIndex) {
    dipIndex = peakIndex === 0 ? 1 : 0;
  }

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
    points,
    peakIndex,
    dipIndex,
    linePath,
    areaPath,
  };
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

export type DirectionDraft = {
  priorities: WeekPriority[];
  practice: string;
  letGo: string;
};

/**
 * Produces a schema-compliant WeekData with updated Next Week direction fields,
 * preserving every other section, plan.status, confirmedAt, focusBlocks, capacity,
 * and existing metadata on edited priorities.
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

  const practice = draft.practice.trim() || null;
  const letGo = draft.letGo.trim() || null;

  const workHours = resolveWorkHours(week.workHours);
  const existingPlan = week.plan;
  const nextPlan = existingPlan
    ? {
        ...existingPlan,
        priorities: cleanedPriorities,
        practice,
        letGo,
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
