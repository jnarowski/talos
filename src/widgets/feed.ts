// Types and pure logic for the Feed widget, which reads ~/.config/talos/feed.json.
// contracts/feed.schema.json is the source of truth; src/widgets/contracts.test.ts keeps the fixture and these types in step.

export type MilestoneCounts = { done: number; total: number };

export type EffortWeek = { week: string; count: number; bySource?: Record<string, number> };

export type FeedAttention = {
  kind: "checkpoint" | "waiting" | "stalled" | "overdue" | "slow" | "success" | "owner";
  goalId?: string | null;
  projectId: string | null;
  text: string;
  url: string | null;
};

export type Feed = {
  version: number;
  date: string;
  generatedAt: string;
  theme: string | null;
  themeMoments: FeedActivity[];
  quarterElapsed?: number | null;
  sourceIssues?: string[];
  attention?: FeedAttention[];
  goals: FeedGoal[];
};

export type FeedGoal = {
  goalId: string;
  title: string;
  personal: boolean;
  status?: "moving" | "slow" | "stalled" | "quiet" | "paused" | null;
  /** Null for the personal goal or when no deterministic ratio exists. */
  progress: number | null;
  /** Deterministic milestone counts from success criteria. */
  milestones?: MilestoneCounts | null;
  /** Alias from pulse.json successMet. */
  successMet?: MilestoneCounts | null;
  /** Latest dated effort, including completions outside the visible activity list. */
  lastEffortDate?: string;
  /** Weekly activity counts across the quarter, oldest first. */
  effortByWeek?: EffortWeek[];
  /** Two sentences on where things stand overall. */
  summary: string;
  projects: FeedProject[];
  /** Newest first. */
  activity: FeedActivity[];
};

export type FeedHealth = "onTrack" | "atRisk" | "offTrack" | "none";

export type FeedProject = {
  projectId: string;
  label: string;
  url: string | null;
  /** Linear's health from the latest status update; none without one. */
  health: FeedHealth;
  /** Date of the latest Linear status update. */
  lastUpdate: string | null;
  progress: number | null;
  steer?: { date: string; text: string } | null;
  owner?: string | null;
  targetDateDrift?: number | null;
  issues?: MilestoneCounts | null;
  /** The project's Linear projects; listed under it when there are several. */
  linear: FeedLinear[];
};

export type FeedLinear = {
  name: string;
  url: string | null;
  health: FeedHealth;
  lastUpdate: string | null;
  /** Linear's target date. */
  targetDate: string | null;
  /** Linear's project state: Backlog, Planned, In Progress, Completed… */
  state: string | null;
};

export type ActivityType = "linear" | "meeting" | "slack" | "email" | "task" | "slite" | "note" | "journal";

export type FeedActivity = {
  /** Stable across regenerations. */
  id: string;
  date: string;
  type: ActivityType;
  projectId: string | null;
  /** The source item's own name: Linear project, #channel, meeting title, task or doc. */
  title: string | null;
  /** Who it came from: update author, Slack poster, meeting attendees. */
  who: string | null;
  /** A Linear status update's health; null otherwise. */
  health: Exclude<FeedHealth, "none"> | null;
  /** The personal goal only: a moment of living, or struggling with, the year's theme. */
  theme: boolean;
  /** The fact itself, without the title or who. */
  text: string;
  url: string | null;
};

export const FEED_VERSION = 1;
/** Before the first Mark read, items older than this many days count as read. */
export const DEFAULT_READ_DAYS = 3;
/** A Linear update older than this many days is flagged. */
export const STALE_DAYS = 14;
/** A feed older than 24 hours triggers a staleness warning. */
export const FEED_STALE_MS = 24 * 60 * 60 * 1000;
const DAY_MS = 86_400_000;

/** The feed, or null when it's missing, malformed or another version. */
export function parseFeed(text: string | null | undefined): Feed | null {
  if (!text) return null;
  try {
    const f = JSON.parse(text);
    return f?.version === FEED_VERSION && Array.isArray(f?.goals) ? f : null;
  } catch {
    return null;
  }
}

/** YYYY-MM-DD of a date, in local time. */
export const localDate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

// Date-only strings parse as UTC, which is the previous day in US timezones.
const dayStart = (date: string) => new Date(`${date}T00:00:00`).getTime();
const today = (now: Date) => new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();

/** Whole calendar days from a YYYY-MM-DD date to now. */
export const daysAgo = (date: string, now: Date) => Math.round((today(now) - dayStart(date)) / DAY_MS);

const allActivity = (feed: Feed) => feed.goals.flatMap((g) => g.activity);

/**
 * The ids that count as read. Without saved read state (no Mark read yet), everything older than
 * DEFAULT_READ_DAYS days is read, so a new widget doesn't call the whole feed new.
 */
export function readSet(feed: Feed, readIds: string[] | undefined, now: Date): Set<string> {
  if (readIds) return new Set(readIds);
  return new Set(allActivity(feed).filter((a) => daysAgo(a.date, now) > DEFAULT_READ_DAYS).map((a) => a.id));
}

export const unread = (goal: FeedGoal, read: Set<string>) => goal.activity.filter((a) => !read.has(a.id));

export const unreadCount = (feed: Feed, read: Set<string>) => feed.goals.reduce((n, g) => n + unread(g, read).length, 0);

/** The goal's newest unread item, and how many more are unread. */
export function headline(goal: FeedGoal, read: Set<string>): { item: FeedActivity; more: number } | null {
  const items = unread(goal, read);
  if (!items.length) return null;
  const item = items.reduce((a, b) => (b.date > a.date ? b : a));
  return { item, more: items.length - 1 };
}

/** Monday (YYYY-MM-DD) of the week a date falls in. */
export function weekOf(date: string) {
  const d = new Date(dayStart(date));
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return localDate(d);
}

/** Activity grouped by week (Monday start), newest week first, items in feed order within a week. */
export function byWeek(activity: FeedActivity[]): { week: string; items: FeedActivity[] }[] {
  const groups = new Map<string, FeedActivity[]>();
  for (const a of activity) groups.set(weekOf(a.date), [...(groups.get(weekOf(a.date)) ?? []), a]);
  return [...groups.entries()].sort(([a], [b]) => (a < b ? 1 : a > b ? -1 : 0)).map(([week, items]) => ({ week, items }));
}

/** Items grouped by project, in the order each project first appears (so the project with the newest item leads). */
export function byProject(items: FeedActivity[]): { projectId: string | null; items: FeedActivity[] }[] {
  const groups = new Map<string | null, FeedActivity[]>();
  for (const a of items) groups.set(a.projectId, [...(groups.get(a.projectId) ?? []), a]);
  return [...groups.entries()].map(([projectId, items]) => ({ projectId, items }));
}

/** The read ids to save after marking `ids` read: the current read set plus `ids`, pruned to ids still in the feed. */
export function markRead(feed: Feed, readIds: string[] | undefined, ids: string[], now: Date): string[] {
  const read = readSet(feed, readIds, now);
  for (const id of ids) read.add(id);
  return allActivity(feed)
    .map((a) => a.id)
    .filter((id) => read.has(id));
}

/** "Nov 30" for a YYYY-MM-DD date. */
export const shortDate = (date: string) => new Date(dayStart(date)).toLocaleDateString("en-US", { month: "short", day: "numeric" });

/** "This week", "Last week", or "Week of Nov 17", for a week's Monday. */
export function weekLabel(week: string, now: Date) {
  const weeks = Math.round(daysAgo(week, new Date(dayStart(weekOf(localDate(now))))) / 7);
  if (weeks === 0) return "This week";
  if (weeks === 1) return "Last week";
  const d = new Date(dayStart(week));
  return `Week of ${d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: d.getFullYear() !== now.getFullYear() ? "numeric" : undefined })}`;
}

/** Days since the project's last Linear update when that's more than STALE_DAYS, else null. */
export const staleDays = (p: { lastUpdate: string | null }, now: Date) => {
  if (!p.lastUpdate) return null;
  const days = daysAgo(p.lastUpdate, now);
  return days > STALE_DAYS ? days : null;
};

/** Deterministic milestone counts from a goal's `milestones` or `successMet`, when present with total > 0. */
export function goalMilestones(goal: FeedGoal): MilestoneCounts | null {
  const m = goal.milestones ?? goal.successMet ?? null;
  return m && m.total > 0 ? m : null;
}

export type GoalHealthBadge = { tone: "ok" | "warn" | "alert" | "muted"; label: string };

/**
 * Owner-set health label for a work goal: derived strictly from explicit owner health updates
 * (offTrack / atRisk / onTrack) and dated evidence staleness (Quiet Nd beyond STALE_DAYS).
 * Never infers health from AI-assigned status values; returns null when neither exists.
 */
export function goalHealth(goal: FeedGoal, now: Date): GoalHealthBadge | null {
  if (goal.personal) return null;

  const healths: FeedHealth[] = [];
  const datedEvidence: string[] = [];
  for (const p of goal.projects) {
    if (p.linear.length > 0) {
      for (const l of p.linear) {
        if (l.state === "Completed" || l.state === "Canceled") continue;
        if (l.health !== "none") healths.push(l.health);
        if (l.lastUpdate) datedEvidence.push(l.lastUpdate);
      }
    } else {
      if (p.health !== "none") healths.push(p.health);
      if (p.lastUpdate) datedEvidence.push(p.lastUpdate);
    }
  }
  for (const a of goal.activity) datedEvidence.push(a.date);
  if (goal.lastEffortDate) datedEvidence.push(goal.lastEffortDate);
  const newestDate = datedEvidence.length ? datedEvidence.reduce((a, b) => (b > a ? b : a)) : null;
  // Older feeds may only have weekly totals. A later active week disproves the duration without giving an exact day.
  const laterEffort = newestDate && goal.effortByWeek?.some((w) => w.count > 0 && w.week > newestDate);
  const quietDays = newestDate && !laterEffort ? daysAgo(newestDate, now) : null;

  if (healths.includes("offTrack")) return { tone: "alert", label: "Off track" };
  if (healths.includes("atRisk")) return { tone: "warn", label: "At risk" };
  if (quietDays != null && quietDays > STALE_DAYS) return { tone: "warn", label: `Quiet ${quietDays}d` };
  if (healths.includes("onTrack")) return { tone: "ok", label: "On track" };
  return null;
}

/** Days since feed.date when more than 24 hours stale, else null. */
export function feedStaleDays(feed: Pick<Feed, "date">, now: Date): number | null {
  const ageMs = now.getTime() - dayStart(feed.date);
  if (ageMs <= FEED_STALE_MS) return null;
  return Math.max(1, daysAgo(feed.date, now));
}
