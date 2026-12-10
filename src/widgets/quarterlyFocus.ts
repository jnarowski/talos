// Types for the two files the quarterly focus widget reads. contracts/*.schema.json is the source of truth;
// src/widgets/contracts.test.ts keeps the fixtures, these types and the schemas in step.

/** ~/.config/talos/quarterly-focus.json, generated from quarterly-focus.md in the Obsidian vault. Structure only. */
export type QuarterlyFocus = {
  version: number;
  /** Absolute path of the note this was generated from. */
  source: string;
  theme: { title: string; note: string; summary?: string | null };
  quarter: { name: string; start_date: string; end_date: string };
  goals: FocusGoal[];
};

export type FocusGoal = {
  id: string;
  title: string;
  summary?: string;
  projects: FocusProject[];
  success: { text: string; done: boolean }[];
};

export type FocusProject = {
  id: string;
  label: string;
  /** The note the project links to; null when it has no note. */
  target: string | null;
  /** Null when the doc says TBD. */
  owner: string | null;
  /** What done looks like; null when it isn't defined yet. */
  success: string | null;
  linear_links: { label: string; url: string }[];
  docs: { label: string; url?: string; target?: string }[];
};

/** ~/.config/talos/pulse.json, written each morning by the /pulse skill. Status only, joined to the focus file by id. */
export type Pulse = {
  version: number;
  date: string;
  generatedAt: string;
  quarterElapsed: number;
  sourceIssues: string[];
  attention: { kind: string; goalId?: string | null; projectId: string | null; text: string; url: string | null }[];
  attentionOverflow: number;
  goals: PulseGoal[];
};

export type PulseGoal = {
  goalId: string;
  personal: boolean;
  /** Worst status among the goal's projects; null for the personal goal. */
  status: PulseStatus | null;
  /** Average of the goal's project progress; null for the personal goal. */
  progress: number | null;
  /** Two sentences on whether the goal is on track and why. Absent in older files; null for the personal goal. */
  verdict?: string | null;
  /** The goal's status in the snapshot from about a week ago; null or absent without one. */
  lastWeek?: { date: string; status: PulseStatus | null } | null;
  /** Up to 3 open tasks from the goal's Todoist section, overdue first. */
  tasks?: { text: string; due: string | null; overdue: boolean; url: string | null }[];
  projects: PulseProject[];
};

export type PulseStatus = "moving" | "slow" | "stalled" | "quiet" | "paused";

export type PulseProject = {
  projectId: string;
  status: PulseStatus | null;
  summary: string;
  /** Your newest memory bullet for the project (memory/projects/<id>.md), within the last 30 days. */
  steer: { date: string; text: string } | null;
  /** Each Linear project behind this project, as Linear reports it. */
  linear?: LinearProject[];
  progress: number | null;
  lastUpdate: { date: string; health: string | null; url: string | null } | null;
  /** Set only when the pulse fell back from the doc's owner. */
  owner: string | null;
  url: string | null;
  /** Movement against the snapshot from about a week ago; null or absent without one. */
  trend?: { direction: "up" | "down" | "same"; change: string | null; since: string } | null;
  /** Dated facts behind the status, newest first. */
  evidence?: { date: string; source: EvidenceSource; text: string; url: string | null }[];
};

export type EvidenceSource = "jp" | "linear" | "granola" | "todoist" | "slack" | "slite" | "vault";

export type LinearProject = {
  slug: string;
  name: string;
  url: string;
  /** Linear's project status name: Backlog, Planned, In Progress, Paused, Completed. */
  state: string;
  health: "onTrack" | "atRisk" | "offTrack" | null;
  lead: string | null;
  startDate: string | null;
  targetDate: string | null;
  /** Date of the latest status update. */
  lastUpdate: string | null;
  issues: { done: number; total: number } | null;
  /** First sentence or two of the latest status update. */
  update?: string | null;
};

export const PULSE_VERSION = 1;
const DAY_MS = 86_400_000;

export function parseFocus(text: string): QuarterlyFocus {
  const f = JSON.parse(text);
  if (!f?.theme?.title || !f?.quarter?.name || !Array.isArray(f?.goals)) throw new Error("quarterly-focus.json is missing theme, quarter or goals");
  return f;
}

/** The pulse, or null when it's missing, malformed or another version: the widget still works from the focus file alone. */
export function parsePulse(text: string | null | undefined): Pulse | null {
  if (!text) return null;
  try {
    const p = JSON.parse(text);
    return p?.version === PULSE_VERSION && p?.generatedAt && Array.isArray(p?.goals) && Array.isArray(p?.attention) ? p : null;
  } catch {
    return null;
  }
}

export const pulseGoal = (pulse: Pulse | null, goalId: string) => pulse?.goals.find((g) => g.goalId === goalId) ?? null;

export const pulseProject = (goal: PulseGoal | null, projectId: string) => goal?.projects.find((p) => p.projectId === projectId) ?? null;

/** Attention items for the goal: tagged with its id, or belonging to one of its projects. */
export function goalAttention(pulse: Pulse | null, goal: FocusGoal) {
  const ids = new Set(goal.projects.map((p) => p.id));
  return (pulse?.attention ?? []).filter((a) => a.goalId === goal.id || (a.projectId != null && ids.has(a.projectId)));
}

/** The pulse's progress for the goal; null without a pulse, or for the personal goal. */
export const goalProgress = (pulse: Pulse | null, goal: FocusGoal) => pulseGoal(pulse, goal.id)?.progress ?? null;

/** Whole calendar days since the pulse ran. */
export function pulseAgeDays(pulse: Pulse, now: Date) {
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  return Math.round((day(now) - day(new Date(pulse.generatedAt))) / DAY_MS);
}

// Date-only strings parse as UTC, which is the previous day in US timezones.
const localDay = (date: string) => new Date(`${date}T00:00:00`).getTime();

/** Calendar days from a YYYY-MM-DD date to now. */
export const daysSince = (date: string, now: Date) =>
  Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() - localDay(date)) / DAY_MS);

/** The newest dated thing behind a project: evidence, your note, or a Linear update. */
export function lastActivity(p: PulseProject): string | null {
  const dates = [
    ...(p.evidence ?? []).map((e) => e.date),
    p.steer?.date,
    p.lastUpdate?.date,
    ...(p.linear ?? []).map((l) => l.lastUpdate),
  ].filter((d): d is string => !!d);
  return dates.length ? dates.reduce((a, b) => (b > a ? b : a)) : null;
}

/** "Nov 16" for a YYYY-MM-DD date, or "Nov 8, 2027" outside the current year. */
export function shortDate(date: string, now = new Date()) {
  const d = new Date(localDay(date));
  const year = d.getFullYear() !== now.getFullYear() ? "numeric" : undefined;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year });
}

/** How much of the quarter has passed, from its dates. Rounding absorbs daylight-saving days. */
export function quarterProgress(quarter: QuarterlyFocus["quarter"], now: Date) {
  const start = localDay(quarter.start_date);
  const end = localDay(quarter.end_date);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const totalDays = Math.round((end - start) / DAY_MS) + 1;
  const elapsedDays = Math.round((today - start) / DAY_MS);
  return {
    percent: Math.min(100, Math.max(0, Math.round((elapsedDays / totalDays) * 100))),
    daysLeft: Math.max(0, Math.round((end - today) / DAY_MS)),
  };
}
