// Types for the two files the quarterly focus widget reads. contracts/*.schema.json is the source of truth;
// src/widgets/contracts.test.ts keeps the fixtures, these types and the schemas in step.

export type YearGoal = {
  id?: string;
  title: string;
  success?: string | null;
  done?: boolean;
};

/** ~/.config/talos/quarterly-focus.json, generated from plan/quarter.md and plan/year.md. Structure only. */
export type QuarterlyFocus = {
  version: number;
  /** Absolute path of the note this was generated from. */
  source: string;
  theme: { title: string; note: string; summary?: string | null };
  quarter: { name: string; start_date: string; end_date: string };
  goals: FocusGoal[];
  yearGoals?: YearGoal[];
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
