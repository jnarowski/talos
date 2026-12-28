// Types and parser for ~/.config/talos/week.json. contracts/week.schema.json is the source of truth;
// src/widgets/contracts.test.ts keeps the fixtures, these types, and the schema in step.

export const WEEK_VERSION = 1;

export type WorkHours = {
  start: number;
  end: number;
  includeWeekend?: boolean;
};

export const DEFAULT_WORK_HOURS: Required<WorkHours> = {
  start: 9,
  end: 15,
  includeWeekend: false,
};

export type WeekPeriod = {
  start: string;
  end: string;
  label?: string;
  week?: string;
};

export type WeekPriority = {
  id?: string;
  title: string;
  goalId?: string | null;
  projectId?: string | null;
  note?: string | null;
  done?: boolean;
  url?: string | null;
};

export type WeekFocusBlock = {
  id: string;
  title: string;
  date: string;
  start: string;
  end: string;
  goalId?: string | null;
  priorityId?: string | null;
  calendarId?: string | null;
  calendarEventId?: string | null;
  notes?: string | null;
};

export type WeekCapacity = {
  workHours: number;
  meetingHours: number;
  focusHours: number;
  openHours?: number;
  load?: "light" | "balanced" | "heavy" | "overloaded" | null;
  note?: string | null;
};

export type WeekPlan = {
  status: "draft" | "confirmed";
  confirmedAt?: string | null;
  priorities: WeekPriority[];
  practice?: string | null;
  letGo?: string | null;
  focusBlocks: WeekFocusBlock[];
  capacity: WeekCapacity;
};

export type WeekRecapDay = {
  date: string;
  weekday?: string;
  summary: string;
  highlights?: string[];
  meetingHours?: number;
  focusHours?: number;
};

export type WeekRecapItem = {
  title: string;
  goalId?: string | null;
  detail?: string | null;
  url?: string | null;
};

export type WeekInsight = { title: string; detail: string };

export type WeekRecap = {
  headline: string;
  lede: string | null;
  /** What only shows across several weeks. */
  patterns?: WeekRecapItem[];
  days: WeekRecapDay[];
  high?: string | null;
  low?: string | null;
  moved: WeekRecapItem[];
  stuck: WeekRecapItem[];
  practice?: string | null;
  letGo?: string | null;
  /** One small task to get a quiet goal going again. */
  suggestion?: { title: string; goalId: string; minutes?: number } | null;
};

export type WeekCoachMoment = {
  date: string;
  measure: string;
  hit: boolean;
  whatHappened: string;
};

/** Where the person sits on a coach's 1 to 10 scale. `week` is this week alone. */
export type WeekCoachLevel = {
  score: number;
  name?: string;
  week?: number;
  /** One line on what the score means. */
  about?: string;
};

export type WeekCoachMeasure = {
  label: string;
  hits: number;
  chances: number;
  /** One line on what it counts. Only the latest week needs it. */
  about?: string;
};

/** One scored week. `level` is the level that week ended on. */
export type WeekCoachWeek = {
  week: string;
  level?: number;
  measures: WeekCoachMeasure[];
};

/** How much of something there was each week, oldest first. The last one is this week. */
export type WeekCoachActivity = {
  label: string;
  about?: string;
  weeks: { week: string; count: number }[];
};

export type WeekCoach = {
  slug: string;
  label: string;
  hits: number;
  chances: number;
  rubricVersion: string | number;
  trend?: "up" | "down" | "flat" | null;
  level?: WeekCoachLevel | null;
  /** Scored weeks on this rubric, oldest first. */
  history?: WeekCoachWeek[];
  best?: string | null;
  miss?: string | null;
  /** One line to take into next week. */
  tip?: string | null;
  moments?: WeekCoachMoment[];
  activity?: WeekCoachActivity;
};

export type WeekEffortAction = {
  date: string;
  source: string;
  title: string;
  url?: string | null;
};

export type WeekGoalEffortWeek = {
  week: string;
  total: number;
  bySource: {
    todoist: number;
    obsidian: number;
    linear: number;
    meeting: number;
    [source: string]: number;
  };
  /** What happened on the goal that week, in a few sentences. */
  summary?: string | null;
  actions: WeekEffortAction[];
};

export type WeekGoalHealth =
  | "onTrack"
  | "atRisk"
  | "offTrack"
  | "moving"
  | "slow"
  | "stalled"
  | "quiet"
  | "paused"
  | "none"
  | null;

export type WeekGoalEffort = {
  id: string;
  title: string;
  milestones: { done: number; total: number } | null;
  health: WeekGoalHealth;
  weeks: WeekGoalEffortWeek[];
};

export type WeekFeedItem = {
  title: string;
  subtitle?: string | null;
  date?: string | null;
  url?: string | null;
};

export type WeekFeed = {
  id: string;
  title: string;
  placement?: "recap" | "plan" | "both";
  items: WeekFeedItem[];
};

/** Minutes an activity took out of protected time in one week. */
export type WeekProtectedWeek = {
  week: string;
  morning: number;
  evening: number;
  sunday: number;
};

/** Weeks are oldest first and the last one is this week. Lower is better. */
export type WeekProtectedTime = {
  title: string;
  note?: string;
  weeks: WeekProtectedWeek[];
};

export type WeekPersonalNoteItem = string | { date?: string; text: string; url?: string | null };

export type WeekPersonal = {
  energy?: string | number | null;
  shifts?: WeekPersonalNoteItem[];
  themeMoments?: WeekPersonalNoteItem[];
  planningNote?: string | null;
  /** A pattern that draws on journals or health data, so it stays local. Shown above `recap.patterns`. */
  insight?: WeekInsight | null;
};

/** ~/.config/talos/week.json, read by Weekly Studio and ThemeWidget. */
export type WeekData = {
  version: number;
  period: WeekPeriod;
  updatedAt: string;
  workHours?: WorkHours;
  plan?: WeekPlan | null;
  recap?: WeekRecap | null;
  coaches?: WeekCoach[];
  goals?: WeekGoalEffort[];
  effortByWeek?: WeekGoalEffort[];
  feeds?: WeekFeed[];
  protectedTime?: WeekProtectedTime;
  personal?: WeekPersonal | null;
};

const ID_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const ISO_WEEK_RE = /^\d{4}-W\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const URL_RE = /^(https?|obsidian|todoist|x-fantastical3):\/\//;
const LOAD_VALUES = new Set(["light", "balanced", "heavy", "overloaded"]);
const TREND_VALUES = new Set(["up", "down", "flat"]);
const PLACEMENT_VALUES = new Set(["recap", "plan", "both"]);
const HEALTH_VALUES = new Set(["onTrack", "atRisk", "offTrack", "moving", "slow", "stalled", "quiet", "paused", "none"]);
const TOP_KEYS = new Set([
  "version",
  "period",
  "updatedAt",
  "workHours",
  "plan",
  "recap",
  "coaches",
  "goals",
  "effortByWeek",
  "feeds",
  "protectedTime",
  "personal",
]);

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const hasOnlyKeys = (o: Obj, allowed: Set<string>) => Object.keys(o).every((k) => allowed.has(k));
const isNonEmptyStr = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const isOptNullableStr = (v: unknown): boolean => v === undefined || v === null || typeof v === "string";
const isOptNullableUrl = (v: unknown): boolean => v === undefined || v === null || (typeof v === "string" && URL_RE.test(v));
const isNonNegInt = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;
const isNonNegNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;

export function isValidCalendarDate(s: unknown): s is string {
  if (typeof s !== "string") return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

export function isValidDateTime(s: unknown): s is string {
  return typeof s === "string" && /^\d{4}-\d{2}-\d{2}T/.test(s) && isValidCalendarDate(s.slice(0, 10)) && !Number.isNaN(Date.parse(s));
}

const PERIOD_KEYS = new Set(["start", "end", "label", "week"]);
const WORK_HOURS_KEYS = new Set(["start", "end", "includeWeekend"]);
const PRIORITY_KEYS = new Set(["id", "title", "goalId", "projectId", "note", "done", "url"]);
const FOCUS_BLOCK_KEYS = new Set(["id", "title", "date", "start", "end", "goalId", "priorityId", "calendarId", "calendarEventId", "notes"]);
const CAPACITY_KEYS = new Set(["workHours", "meetingHours", "focusHours", "openHours", "load", "note"]);
const PLAN_KEYS = new Set(["status", "confirmedAt", "priorities", "practice", "letGo", "focusBlocks", "capacity"]);
const RECAP_DAY_KEYS = new Set(["date", "weekday", "summary", "highlights", "meetingHours", "focusHours"]);
const RECAP_ITEM_KEYS = new Set(["title", "goalId", "detail", "url"]);
const RECAP_KEYS = new Set(["headline", "lede", "patterns", "days", "high", "low", "moved", "stuck", "practice", "letGo", "suggestion"]);
const COACH_MOMENT_KEYS = new Set(["date", "measure", "hit", "whatHappened"]);
const COACH_KEYS = new Set(["slug", "label", "hits", "chances", "rubricVersion", "trend", "level", "history", "best", "miss", "tip", "moments", "activity"]);
const COACH_ACTIVITY_KEYS = new Set(["label", "about", "weeks"]);
const COACH_ACTIVITY_WEEK_KEYS = new Set(["week", "count"]);
const COACH_LEVEL_KEYS = new Set(["score", "name", "week", "about"]);
const COACH_WEEK_KEYS = new Set(["week", "level", "measures"]);
const COACH_MEASURE_KEYS = new Set(["label", "hits", "chances", "about"]);
const ACTION_KEYS = new Set(["date", "source", "title", "url"]);
const GOAL_WEEK_KEYS = new Set(["week", "total", "bySource", "summary", "actions"]);
const GOAL_KEYS = new Set(["id", "title", "milestones", "health", "weeks"]);
const INSIGHT_KEYS = new Set(["title", "detail"]);
const SUGGESTION_KEYS = new Set(["title", "goalId", "minutes"]);
const FEED_ITEM_KEYS = new Set(["title", "subtitle", "date", "url"]);
const FEED_KEYS = new Set(["id", "title", "placement", "items"]);
const PROTECTED_TIME_KEYS = new Set(["title", "note", "weeks"]);
const PROTECTED_WEEK_KEYS = new Set(["week", "morning", "evening", "sunday"]);
const PERSONAL_ITEM_KEYS = new Set(["date", "text", "url"]);
const PERSONAL_KEYS = new Set(["energy", "shifts", "themeMoments", "planningNote", "insight"]);

function validPeriod(v: unknown): boolean {
  if (!isObj(v) || !hasOnlyKeys(v, PERIOD_KEYS)) return false;
  if (!isValidCalendarDate(v.start) || !isValidCalendarDate(v.end) || v.start > v.end) return false;
  if (v.label !== undefined && !isNonEmptyStr(v.label)) return false;
  if (v.week !== undefined && (typeof v.week !== "string" || !ISO_WEEK_RE.test(v.week))) return false;
  return true;
}

function validWorkHours(v: unknown): boolean {
  if (!isObj(v) || !hasOnlyKeys(v, WORK_HOURS_KEYS)) return false;
  if (!isNonNegInt(v.start) || v.start > 23) return false;
  if (!isNonNegInt(v.end) || v.end < 1 || v.end > 24) return false;
  if (v.end <= v.start) return false;
  if (v.includeWeekend !== undefined && typeof v.includeWeekend !== "boolean") return false;
  return true;
}

function validPriority(v: unknown): boolean {
  if (!isObj(v) || !hasOnlyKeys(v, PRIORITY_KEYS)) return false;
  if (!isNonEmptyStr(v.title)) return false;
  if (v.id !== undefined && !isNonEmptyStr(v.id)) return false;
  if (!isOptNullableStr(v.goalId) || !isOptNullableStr(v.projectId) || !isOptNullableStr(v.note)) return false;
  if (v.done !== undefined && typeof v.done !== "boolean") return false;
  return isOptNullableUrl(v.url);
}

function validFocusBlock(v: unknown): boolean {
  if (!isObj(v) || !hasOnlyKeys(v, FOCUS_BLOCK_KEYS)) return false;
  if (!isNonEmptyStr(v.id) || !isNonEmptyStr(v.title) || !isValidCalendarDate(v.date)) return false;
  if (typeof v.start !== "string" || typeof v.end !== "string" || !TIME_RE.test(v.start) || !TIME_RE.test(v.end)) return false;
  if (v.end <= v.start) return false;
  return (
    isOptNullableStr(v.goalId) &&
    isOptNullableStr(v.priorityId) &&
    isOptNullableStr(v.calendarId) &&
    isOptNullableStr(v.calendarEventId) &&
    isOptNullableStr(v.notes)
  );
}

function validCapacity(v: unknown): boolean {
  if (!isObj(v) || !hasOnlyKeys(v, CAPACITY_KEYS)) return false;
  if (!isNonNegNum(v.workHours) || !isNonNegNum(v.meetingHours) || !isNonNegNum(v.focusHours)) return false;
  if (v.openHours !== undefined && !isNonNegNum(v.openHours)) return false;
  if (v.load !== undefined && v.load !== null && (typeof v.load !== "string" || !LOAD_VALUES.has(v.load))) return false;
  return isOptNullableStr(v.note);
}

function validPlan(v: unknown): boolean {
  if (!isObj(v) || !hasOnlyKeys(v, PLAN_KEYS)) return false;
  if (v.status !== "draft" && v.status !== "confirmed") return false;
  if (v.confirmedAt !== undefined && v.confirmedAt !== null && !isValidDateTime(v.confirmedAt)) return false;
  if (!Array.isArray(v.priorities) || !v.priorities.every(validPriority)) return false;
  if (!isOptNullableStr(v.practice) || !isOptNullableStr(v.letGo)) return false;
  if (!Array.isArray(v.focusBlocks) || !v.focusBlocks.every(validFocusBlock)) return false;
  return validCapacity(v.capacity);
}

function validRecapDay(v: unknown): boolean {
  if (!isObj(v) || !hasOnlyKeys(v, RECAP_DAY_KEYS)) return false;
  if (!isValidCalendarDate(v.date) || !isNonEmptyStr(v.summary)) return false;
  if (v.weekday !== undefined && !isNonEmptyStr(v.weekday)) return false;
  if (v.highlights !== undefined && (!Array.isArray(v.highlights) || !v.highlights.every(isNonEmptyStr))) return false;
  if (v.meetingHours !== undefined && !isNonNegNum(v.meetingHours)) return false;
  if (v.focusHours !== undefined && !isNonNegNum(v.focusHours)) return false;
  return true;
}

function validRecapItem(v: unknown): boolean {
  if (!isObj(v) || !hasOnlyKeys(v, RECAP_ITEM_KEYS)) return false;
  return isNonEmptyStr(v.title) && isOptNullableStr(v.goalId) && isOptNullableStr(v.detail) && isOptNullableUrl(v.url);
}

function validInsight(v: unknown): boolean {
  if (v === undefined || v === null) return true;
  return isObj(v) && hasOnlyKeys(v, INSIGHT_KEYS) && isNonEmptyStr(v.title) && isNonEmptyStr(v.detail);
}

function validRecap(v: unknown, includeWeekend: boolean): boolean {
  if (!isObj(v) || !hasOnlyKeys(v, RECAP_KEYS)) return false;
  if (!isNonEmptyStr(v.headline)) return false;
  if (!("lede" in v) || (v.lede !== null && typeof v.lede !== "string")) return false;
  if (!Array.isArray(v.days) || !v.days.every(validRecapDay)) return false;
  const validDayCount = includeWeekend ? v.days.length === 5 || v.days.length === 7 : v.days.length === 5;
  if (!validDayCount) return false;
  if (v.patterns !== undefined && (!Array.isArray(v.patterns) || !v.patterns.every(validRecapItem))) return false;
  if (!Array.isArray(v.moved) || !v.moved.every(validRecapItem)) return false;
  if (!Array.isArray(v.stuck) || !v.stuck.every(validRecapItem)) return false;
  if (v.suggestion !== undefined && v.suggestion !== null) {
    const s = v.suggestion;
    if (!isObj(s) || !hasOnlyKeys(s, SUGGESTION_KEYS) || !isNonEmptyStr(s.title) || !isNonEmptyStr(s.goalId)) return false;
    if (s.minutes !== undefined && (!isNonNegInt(s.minutes) || s.minutes < 1)) return false;
  }
  return isOptNullableStr(v.high) && isOptNullableStr(v.low) && isOptNullableStr(v.practice) && isOptNullableStr(v.letGo);
}

function validCoachMoment(v: unknown): boolean {
  if (!isObj(v) || !hasOnlyKeys(v, COACH_MOMENT_KEYS)) return false;
  return isValidCalendarDate(v.date) && isNonEmptyStr(v.measure) && typeof v.hit === "boolean" && isNonEmptyStr(v.whatHappened);
}

const isLevelScore = (v: unknown): boolean => typeof v === "number" && v >= 1 && v <= 10;

function validCoachLevel(v: unknown): boolean {
  if (!isObj(v) || !hasOnlyKeys(v, COACH_LEVEL_KEYS)) return false;
  return isLevelScore(v.score) && (v.name === undefined || isNonEmptyStr(v.name)) && (v.week === undefined || isLevelScore(v.week)) && (v.about === undefined || isNonEmptyStr(v.about));
}

function validCoachMeasure(v: unknown): boolean {
  if (!isObj(v) || !hasOnlyKeys(v, COACH_MEASURE_KEYS)) return false;
  return isNonEmptyStr(v.label) && isNonNegInt(v.hits) && isNonNegInt(v.chances) && v.hits <= v.chances && (v.about === undefined || isNonEmptyStr(v.about));
}

function validCoachWeek(v: unknown): boolean {
  if (!isObj(v) || !hasOnlyKeys(v, COACH_WEEK_KEYS)) return false;
  if (typeof v.week !== "string" || !ISO_WEEK_RE.test(v.week) || (v.level !== undefined && !isLevelScore(v.level))) return false;
  return Array.isArray(v.measures) && v.measures.every(validCoachMeasure);
}

function validCoachActivity(v: unknown): boolean {
  if (!isObj(v) || !hasOnlyKeys(v, COACH_ACTIVITY_KEYS) || !isNonEmptyStr(v.label) || (v.about !== undefined && !isNonEmptyStr(v.about))) return false;
  if (!Array.isArray(v.weeks) || v.weeks.length === 0) return false;
  return v.weeks.every((w) => isObj(w) && hasOnlyKeys(w, COACH_ACTIVITY_WEEK_KEYS) && typeof w.week === "string" && ISO_WEEK_RE.test(w.week) && isNonNegInt(w.count));
}

function validCoach(v: unknown): boolean {
  if (!isObj(v) || !hasOnlyKeys(v, COACH_KEYS)) return false;
  if (typeof v.slug !== "string" || !ID_RE.test(v.slug) || !isNonEmptyStr(v.label)) return false;
  if (!isNonNegInt(v.hits) || !isNonNegInt(v.chances) || v.hits > v.chances) return false;
  const validRubric = isNonEmptyStr(v.rubricVersion) || (typeof v.rubricVersion === "number" && Number.isInteger(v.rubricVersion) && v.rubricVersion >= 1);
  if (!validRubric) return false;
  if (v.trend !== undefined && v.trend !== null && (typeof v.trend !== "string" || !TREND_VALUES.has(v.trend))) return false;
  if (v.level !== undefined && v.level !== null && !validCoachLevel(v.level)) return false;
  if (v.history !== undefined && (!Array.isArray(v.history) || !v.history.every(validCoachWeek))) return false;
  if (!isOptNullableStr(v.best) || !isOptNullableStr(v.miss) || !isOptNullableStr(v.tip)) return false;
  if (v.moments !== undefined && (!Array.isArray(v.moments) || !v.moments.every(validCoachMoment))) return false;
  if (v.activity !== undefined && !validCoachActivity(v.activity)) return false;
  return true;
}

function validGoalEffort(v: unknown): boolean {
  if (!isObj(v) || !hasOnlyKeys(v, GOAL_KEYS)) return false;
  if (!isNonEmptyStr(v.id) || !isNonEmptyStr(v.title)) return false;
  if (v.milestones !== null) {
    if (!isObj(v.milestones) || Object.keys(v.milestones).length !== 2) return false;
    if (!isNonNegInt(v.milestones.done) || !isNonNegInt(v.milestones.total) || v.milestones.done > v.milestones.total) return false;
  }
  if (v.health !== null && (typeof v.health !== "string" || !HEALTH_VALUES.has(v.health))) return false;
  if (!Array.isArray(v.weeks)) return false;
  return v.weeks.every((w) => {
    if (!isObj(w) || !hasOnlyKeys(w, GOAL_WEEK_KEYS)) return false;
    if (!isValidCalendarDate(w.week) || !isNonNegInt(w.total)) return false;
    if (!isOptNullableStr(w.summary) || !isObj(w.bySource)) return false;
    for (const k of ["todoist", "obsidian", "linear", "meeting"]) {
      if (!isNonNegInt(w.bySource[k])) return false;
    }
    if (!Object.values(w.bySource).every(isNonNegInt)) return false;
    if (!Array.isArray(w.actions)) return false;
    return w.actions.every(
      (a) => isObj(a) && hasOnlyKeys(a, ACTION_KEYS) && isValidCalendarDate(a.date) && isNonEmptyStr(a.source) && isNonEmptyStr(a.title) && isOptNullableUrl(a.url),
    );
  });
}

function validFeed(v: unknown): boolean {
  if (!isObj(v) || !hasOnlyKeys(v, FEED_KEYS)) return false;
  if (typeof v.id !== "string" || !ID_RE.test(v.id) || !isNonEmptyStr(v.title)) return false;
  if (v.placement !== undefined && (typeof v.placement !== "string" || !PLACEMENT_VALUES.has(v.placement))) return false;
  if (!Array.isArray(v.items)) return false;
  return v.items.every((item) => {
    if (!isObj(item) || !hasOnlyKeys(item, FEED_ITEM_KEYS)) return false;
    if (!isNonEmptyStr(item.title) || !isOptNullableStr(item.subtitle)) return false;
    if (item.date !== undefined && item.date !== null && !isValidCalendarDate(item.date)) return false;
    return isOptNullableUrl(item.url);
  });
}

function validProtectedTime(v: unknown): boolean {
  if (!isObj(v) || !hasOnlyKeys(v, PROTECTED_TIME_KEYS) || !isNonEmptyStr(v.title)) return false;
  if (v.note !== undefined && !isNonEmptyStr(v.note)) return false;
  if (!Array.isArray(v.weeks) || v.weeks.length === 0) return false;
  return v.weeks.every(
    (w) =>
      isObj(w) &&
      hasOnlyKeys(w, PROTECTED_WEEK_KEYS) &&
      typeof w.week === "string" &&
      ISO_WEEK_RE.test(w.week) &&
      isNonNegInt(w.morning) &&
      isNonNegInt(w.evening) &&
      isNonNegInt(w.sunday),
  );
}

function validPersonalNoteItem(v: unknown): boolean {
  if (isNonEmptyStr(v)) return true;
  if (!isObj(v) || !hasOnlyKeys(v, PERSONAL_ITEM_KEYS)) return false;
  if (v.date !== undefined && !isValidCalendarDate(v.date)) return false;
  return isNonEmptyStr(v.text) && isOptNullableUrl(v.url);
}

function validPersonal(v: unknown): boolean {
  if (!isObj(v) || !hasOnlyKeys(v, PERSONAL_KEYS)) return false;
  if (v.energy !== undefined && v.energy !== null && typeof v.energy !== "string" && (typeof v.energy !== "number" || !Number.isFinite(v.energy))) {
    return false;
  }
  if (v.shifts !== undefined && (!Array.isArray(v.shifts) || !v.shifts.every(validPersonalNoteItem))) return false;
  if (v.themeMoments !== undefined && (!Array.isArray(v.themeMoments) || !v.themeMoments.every(validPersonalNoteItem))) return false;
  return isOptNullableStr(v.planningNote) && validInsight(v.insight);
}

/** Resolve configured work hours with safe defaults (9..15, weekdays only). */
export function resolveWorkHours(workHours?: WorkHours | null): Required<WorkHours> {
  if (
    !workHours ||
    typeof workHours.start !== "number" ||
    typeof workHours.end !== "number" ||
    workHours.end <= workHours.start
  ) {
    return DEFAULT_WORK_HOURS;
  }
  return {
    start: workHours.start,
    end: workHours.end,
    includeWeekend: Boolean(workHours.includeWeekend),
  };
}

/** Quiet single-line weekly practice string from plan first, falling back to recap. */
export function weeklyPractice(week: WeekData | null | undefined): string | null {
  const planPractice = typeof week?.plan?.practice === "string" ? week.plan.practice.trim() : "";
  if (planPractice) return planPractice;
  const recapPractice = typeof week?.recap?.practice === "string" ? week.recap.practice.trim() : "";
  return recapPractice || null;
}

/** Strictly parse and validate week.json, returning null when missing, malformed, or incompatible. */
export function parseWeek(text: string | null | undefined): WeekData | null {
  if (!text) return null;
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObj(data) || !hasOnlyKeys(data, TOP_KEYS)) return null;
  if (data.version !== WEEK_VERSION) return null;
  if (!validPeriod(data.period) || !isValidDateTime(data.updatedAt)) return null;
  if (data.workHours !== undefined && !validWorkHours(data.workHours)) return null;
  const includeWeekend = isObj(data.workHours) && data.workHours.includeWeekend === true;
  if (data.plan !== undefined && data.plan !== null && !validPlan(data.plan)) return null;
  if (data.recap !== undefined && data.recap !== null && !validRecap(data.recap, includeWeekend)) return null;
  if (data.coaches !== undefined && (!Array.isArray(data.coaches) || !data.coaches.every(validCoach))) return null;
  if (data.goals !== undefined && (!Array.isArray(data.goals) || !data.goals.every(validGoalEffort))) return null;
  if (data.effortByWeek !== undefined && (!Array.isArray(data.effortByWeek) || !data.effortByWeek.every(validGoalEffort))) return null;
  if (data.feeds !== undefined && (!Array.isArray(data.feeds) || !data.feeds.every(validFeed))) return null;
  if (data.protectedTime !== undefined && !validProtectedTime(data.protectedTime)) return null;
  if (data.personal !== undefined && data.personal !== null && !validPersonal(data.personal)) return null;
  return data as WeekData;
}
