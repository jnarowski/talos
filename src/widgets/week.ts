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
  capacity?: WeekCapacity | null;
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

export type WeekRecap = {
  headline: string;
  lede?: string | null;
  days: WeekRecapDay[];
  high?: string | null;
  low?: string | null;
  moved: WeekRecapItem[];
  stuck: WeekRecapItem[];
  practice?: string | null;
  letGo?: string | null;
};

export type WeekCoachMoment = {
  date: string;
  measure: string;
  hit: boolean;
  whatHappened: string;
};

export type WeekCoach = {
  slug: string;
  label: string;
  hits: number;
  chances: number;
  rubricVersion: string | number;
  trend?: "up" | "down" | "flat" | null;
  best?: string | null;
  miss?: string | null;
  moments?: WeekCoachMoment[];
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
    todoist?: number;
    obsidian?: number;
    linear?: number;
    meeting?: number;
    [source: string]: number | undefined;
  };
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

export type WeekPersonalNoteItem = string | { date?: string; text: string; url?: string | null };

export type WeekPersonal = {
  energy?: string | number | null;
  shifts?: WeekPersonalNoteItem[];
  themeMoments?: WeekPersonalNoteItem[];
  planningNote?: string | null;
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
  personal?: WeekPersonal | null;
};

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
  const planPractice = week?.plan?.practice?.trim();
  if (planPractice) return planPractice;
  const recapPractice = week?.recap?.practice?.trim();
  return recapPractice || null;
}

/** Parse week.json, returning null when missing, malformed, or an incompatible version. */
export function parseWeek(text: string | null | undefined): WeekData | null {
  if (!text) return null;
  try {
    const data = JSON.parse(text);
    if (
      !data ||
      typeof data !== "object" ||
      data.version !== WEEK_VERSION ||
      typeof data.updatedAt !== "string" ||
      typeof data.period?.start !== "string" ||
      typeof data.period?.end !== "string"
    ) {
      return null;
    }
    return data as WeekData;
  } catch {
    return null;
  }
}
