import { invoke } from "@tauri-apps/api/core";
import {
  type CalEvent,
  createCalendarEvent,
  deleteCalendarEvent,
} from "../widgets/calendar";
import { writeConfigFile } from "../widgets/configFiles";
import {
  type PendingTask,
  SUGGESTED,
  approvePending,
  dismissPending,
  finalizeApprovedPending,
  loadPending,
} from "../widgets/pendingTasks";
import {
  type Task,
  type TodoistProject,
  type TodoistSection,
  closeTask,
  fetchProjects,
  fetchSections,
  fetchTasks,
  isoDay,
  moveTask,
  rescheduleTask,
} from "../widgets/todoist";
import {
  type WeekCapacity,
  type WeekData,
  type WeekFeed,
  type WeekFocusBlock,
  type WeekPriority,
  type WorkHours,
  isValidCalendarDate,
  parseWeek,
  resolveWorkHours,
} from "../widgets/week";
import {
  type DirectionDraftState,
  addDaysIso,
  applyDirectionEdits,
  formatShortDate,
} from "./recapUtils";

export type TaskBucket = "overdue" | "inbox" | "goals" | "backlog" | "suggested" | "agent";

export type BucketMeta = {
  id: TaskBucket;
  label: string;
  shortLabel: string;
  emptyHint: string;
};

export const TASK_BUCKETS: readonly BucketMeta[] = [
  { id: "overdue", label: "Overdue", shortLabel: "Overdue", emptyHint: "No overdue tasks." },
  { id: "inbox", label: "Inbox", shortLabel: "Inbox", emptyHint: "Inbox is clear." },
  { id: "goals", label: "Goals", shortLabel: "Goals", emptyHint: "No open Quarterly Focus tasks." },
  { id: "backlog", label: "Backlog", shortLabel: "Backlog", emptyHint: "No unscheduled backlog tasks." },
  { id: "suggested", label: "Suggested", shortLabel: "Suggested", emptyHint: "No personal suggestions waiting." },
  { id: "agent", label: "Agent Proposals", shortLabel: "Agent", emptyHint: "No agent proposals in Review." },
] as const;

export type BucketTask = {
  id: string;
  title: string;
  bucket: TaskBucket;
  task: Task;
  pending?: PendingTask;
  sectionName?: string | null;
  dueDay: string | null;
};

export type TodoistWorkspace = {
  buckets: Record<TaskBucket, BucketTask[]>;
  /** All scheduled Todoist tasks across the full 2-week planning window (merged into day Tasks strips). */
  scheduledTasks: Task[];
  projects: TodoistProject[];
  sections: TodoistSection[];
  quarterlyFocusProjectId: string | null;
  inboxProjectId: string | null;
  agentProjectId: string | null;
  agentReadySectionId: string | null;
  errors: string[];
};

export type StagedDueDate = {
  taskId: string;
  title: string;
  task: Task;
  day: string;
  bucket: TaskBucket;
};

export type StagedDecisionAction = "accept" | "dismiss" | "later";

export type StagedDecision = {
  taskId: string;
  title: string;
  bucket: TaskBucket;
  action: StagedDecisionAction;
  task: Task;
  pending?: PendingTask;
  deferDate?: string;
  targetGoalId?: string | null;
  targetGoalTitle?: string | null;
  targetProjectId?: string | null;
  targetSectionId?: string | null;
};

export type StagedPlanState = {
  /** External writes survive decision edits, Undo and reloading the disk draft. */
  suggestionReceipts: Record<string, { createdTaskId: string; unresolved: PendingTask | null }>;
  focusBlocks: WeekFocusBlock[];
  stagedDueDates: Record<string, StagedDueDate>;
  stagedDecisions: Record<string, StagedDecision>;
  /** In-memory association from Todoist task ID -> unsynced proposed FocusBlock IDs (never written to week.json). */
  taskFocusBlockIds: Record<string, string[]>;
};

export type CalendarDay = {
  iso: string;
  weekday: string;
  dayNum: number;
  shortDate: string;
  isWeekend: boolean;
};

export type PlanPatchFocusBlockAdd = {
  id?: string;
  title: string;
  date: string;
  start: string;
  end: string;
  goalId?: string | null;
  priorityId?: string | null;
  notes?: string | null;
};

export type PlanPatchFocusBlockUpdate = {
  id: string;
  title?: string;
  date?: string;
  start?: string;
  end?: string;
  goalId?: string | null;
  priorityId?: string | null;
  notes?: string | null;
};

export type PlanPatch = {
  summary?: string;
  addFocusBlocks?: PlanPatchFocusBlockAdd[];
  updateFocusBlocks?: PlanPatchFocusBlockUpdate[];
  removeFocusBlockIds?: string[];
  scheduleTasks?: Array<{ taskId: string; day: string }>;
  decisions?: Array<{
    taskId: string;
    action: string;
    deferDate?: string;
    targetGoalId?: string | null;
  }>;
};

export type ReplyPatchOutcome = {
  appliedCount: number;
  summary: string;
  rejected: string[];
};

export type SyncItemResult = {
  kind: "todoist" | "calendar" | "week";
  id: string;
  title: string;
  ok: boolean;
  detail?: string;
  error?: string;
  calendarEventId?: string;
};

export type CreatedBlockRef = {
  placement: Pick<WeekFocusBlock, "date" | "start" | "end" | "calendarId">;
  calendarId: WeekFocusBlock["calendarId"];
  blockId: string;
  title: string;
  calendarEventId: string;
};

export type SyncReport = {
  status: "confirmed" | "partial";
  succeeded: SyncItemResult[];
  failed: SyncItemResult[];
  createdCalendarBlocks: CreatedBlockRef[];
  updatedWeek?: WeekData;
  updatedMtime?: number;
  remainingState: StagedPlanState;
};

export type UndoReport = {
  deletedBlockIds: string[];
  failed: Array<{ blockId: string; title: string; calendarEventId: string; error: string }>;
};

export type TimelineLayoutInput = {
  key: string;
  startMin: number;
  endMin: number;
};

export type TimelineLayoutPosition = {
  key: string;
  lane: number;
  laneCount: number;
};

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const PATCH_FENCE_RE = /```talos-plan-patch\s*\n([\s\S]*?)```/g;
const CONTEXT_TASK_CAP = 120;
const CONTEXT_EVENT_CAP = 150;
const PROPOSAL = "proposal";
export const FOCUS_BLOCK_CALENDAR_NOTE = "Protected focus block from Talos Weekly Studio";
export const WEEKEND_LOCKED_BY_RECAP_MESSAGE =
  "Weekends stay enabled because this week's recap includes Saturday & Sunday.";

export function recapRequiresWeekend(week: WeekData): boolean {
  return Boolean(week.recap && week.recap.days.length > 5);
}
const STOP_WORDS = new Set([
  "with",
  "from",
  "into",
  "that",
  "this",
  "your",
  "make",
  "more",
  "plan",
  "week",
  "work",
  "task",
  "tasks",
  "goal",
  "goals",
  "project",
]);

/**
 * Generates an `assistant.rs`-safe thread ID strictly matching `[A-Za-z0-9_-]{1,128}`
 * (no colons, dots, or slashes). Example: `weekly-plan-2027-w07`.
 */
export function weeklyPlanThreadId(week: WeekData): string {
  const raw = (week.period.week ?? week.period.start).toLowerCase();
  const safe = raw.replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  return `weekly-plan-${safe || "current"}`.slice(0, 128);
}

export function emptyBuckets(): Record<TaskBucket, BucketTask[]> {
  return {
    overdue: [],
    inbox: [],
    goals: [],
    backlog: [],
    suggested: [],
    agent: [],
  };
}

export function createInitialStagedState(week: WeekData): StagedPlanState {
  return {
    focusBlocks: (week.plan?.focusBlocks ?? []).map((b) => ({ ...b })),
    suggestionReceipts: {},
    stagedDueDates: {},
    stagedDecisions: {},
    taskFocusBlockIds: {},
  };
}

/** Only adopt a receipt for the same proposal, never a reused ID at a different time. */
export function reconcileCreatedBlocks(blocks: WeekFocusBlock[], ledger: CreatedBlockRef[]): WeekFocusBlock[] {
  return blocks.map((block) => {
    if (block.calendarEventId) return block;
    const match = ledger.find(({ blockId, title, placement }) =>
      blockId === block.id && title === block.title && placement.date === block.date &&
      placement.start === block.start && placement.end === block.end &&
      (placement.calendarId ?? null) === (block.calendarId ?? null),
    );
    return match ? { ...block, calendarEventId: match.calendarEventId, calendarId: match.calendarId } : block;
  });
}

export function outstandingCalendarEntries(ledger: CreatedBlockRef[], saved: WeekFocusBlock[]): CreatedBlockRef[] {
  const persisted = new Set(saved.map((b) => b.calendarEventId));
  return ledger.filter((entry) => !persisted.has(entry.calendarEventId));
}

/** Merge newly created Calendar event refs into a cumulative undo ledger (deduped by calendarEventId). */
export function mergeCreatedCalendarLedger(
  existing: CreatedBlockRef[],
  added: CreatedBlockRef[],
): CreatedBlockRef[] {
  if (added.length === 0) return existing;
  const seen = new Set(existing.map((r) => r.calendarEventId));
  const next = [...existing];
  for (const item of added) {
    if (!seen.has(item.calendarEventId)) {
      seen.add(item.calendarEventId);
      next.push(item);
    }
  }
  return next;
}

/** Removes any unsynced proposed Focus Blocks linked to `taskId` from staged state. */
export function removeLinkedProposedBlocks(prev: StagedPlanState, taskId: string): StagedPlanState {
  const linked = prev.taskFocusBlockIds[taskId];
  if (!linked || linked.length === 0) return prev;
  const linkedSet = new Set(linked);
  const nextTaskLinks = { ...prev.taskFocusBlockIds };
  delete nextTaskLinks[taskId];
  return {
    ...prev,
    focusBlocks: prev.focusBlocks.filter((b) => !(linkedSet.has(b.id) && !b.calendarEventId)),
    taskFocusBlockIds: nextTaskLinks,
  };
}

/** All 14 ISO dates in the supported 2-week planning window (`offset 0` + `offset 1`). */
export function allowedPlanningDates(weekStartIso: string): Set<string> {
  const dates = new Set<string>();
  for (let i = 0; i < 14; i++) {
    dates.add(addDaysIso(weekStartIso, i));
  }
  return dates;
}

export type WeekSwitcherMeta = {
  labels: Record<0 | 1, string>;
  defaultOffset: 0 | 1;
};

/**
 * Derives dynamic week-switcher labels and default active offset from `todayIso` relative to
 * `weekStartIso` (offset 0) and `weekStartIso + 7d` (offset 1).
 * When `todayIso` is already inside offset 1 (Mon–Sun after Friday's recap), offset 0 is labeled
 * "Last Week", offset 1 is labeled "This Week", and the default active offset is `1`.
 */
export function resolveWeekSwitcher(weekStartIso: string, todayIso: string): WeekSwitcherMeta {
  const offset1Start = addDaysIso(weekStartIso, 7);
  const windowEndExclusive = addDaysIso(weekStartIso, 14);
  if (todayIso >= offset1Start && todayIso < windowEndExclusive) {
    return {
      labels: { 0: "Last Week", 1: "This Week" },
      defaultOffset: 1,
    };
  }
  return {
    labels: { 0: "This Week", 1: "Next Week" },
    defaultOffset: 0,
  };
}

export function getWeekDays(weekStartIso: string, weekOffset: 0 | 1, includeWeekend: boolean): CalendarDay[] {
  const start = addDaysIso(weekStartIso, weekOffset * 7);
  const count = includeWeekend ? 7 : 5;
  const days: CalendarDay[] = [];
  for (let i = 0; i < count; i++) {
    const iso = addDaysIso(start, i);
    const [y, m, d] = iso.split("-").map(Number);
    const utcDay = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    days.push({
      iso,
      weekday: WEEKDAYS[utcDay] ?? "",
      dayNum: d,
      shortDate: formatShortDate(iso),
      isWeekend: utcDay === 0 || utcDay === 6,
    });
  }
  return days;
}

export function formatWeekRange(days: CalendarDay[]): string {
  if (days.length === 0) return "";
  const first = days[0];
  const last = days[days.length - 1];
  const firstMonth = first.shortDate.split(" ")[0];
  const lastMonth = last.shortDate.split(" ")[0];
  return firstMonth === lastMonth
    ? `${first.shortDate} – ${last.dayNum}`
    : `${first.shortDate} – ${last.shortDate}`;
}

export function formatHourLabel(hour: number): string {
  const normalized = ((hour % 24) + 24) % 24;
  if (normalized === 0) return "12 AM";
  if (normalized === 12) return "12 PM";
  return normalized < 12 ? `${normalized} AM` : `${normalized - 12} PM`;
}

export function formatShutdownLabel(endHour: number): string {
  const normalized = ((endHour % 24) + 24) % 24;
  const h = normalized === 0 ? 12 : normalized > 12 ? normalized - 12 : normalized;
  const meridiem = normalized >= 12 ? "PM" : "AM";
  return `${h}:00 ${meridiem} Shutdown`;
}

export function formatWorkHoursBadge(start: number, end: number): string {
  return `${start}:00–${end}:00`;
}

/** Valid HH:MM end string for a 1-hour drop slot starting at `hour` (clamped to 23:59 when `hour === 23`). */
export function hourlySlotEnd(hour: number): string {
  return hour + 1 >= 24 ? "23:59" : `${String(hour + 1).padStart(2, "0")}:00`;
}

export function parseTimeMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

export function minutesToTime(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMinutes)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function toLocalEpochMs(dateIso: string, hhmm: string): number {
  const [y, mo, d] = dateIso.split("-").map(Number);
  const [h, mi] = hhmm.split(":").map(Number);
  return new Date(y, mo - 1, d, h, mi, 0, 0).getTime();
}

export function eventLocalDay(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function eventLocalMinutes(ms: number): number {
  const d = new Date(ms);
  return d.getHours() * 60 + d.getMinutes();
}

export function clampSlotEnd(startMinutes: number, durationMinutes: number, workEndHour: number): string {
  const maxMinutes = Math.min(23 * 60 + 59, workEndHour * 60);
  const desired = startMinutes + durationMinutes;
  const end = desired <= maxMinutes ? desired : Math.max(startMinutes + 30, maxMinutes);
  return minutesToTime(Math.min(23 * 60 + 59, end));
}

/** Strictly returns feeds placed in `"plan"` or `"both"` (schema default `"both"`), excluding `"recap"`. */
export function filterPlanFeeds(feeds: WeekFeed[] | undefined): WeekFeed[] {
  return (feeds ?? []).filter((f) => {
    const placement = f.placement ?? "both";
    return placement === "plan" || placement === "both";
  });
}

/** EventKit appends an occurrence timestamp to the raw event identifier. */
export function eventMirrorsFocusBlock(ev: CalEvent, focusBlocks: WeekFocusBlock[]): boolean {
  const rawId = ev.id.replace(/@\d+$/, "");
  return focusBlocks.some(({ calendarEventId }) =>
    Boolean(calendarEventId) && (calendarEventId === ev.id || calendarEventId === rawId),
  );
}

/** Excludes EventKit events that mirror tracked Focus Blocks so they aren't double-counted or double-rendered. */
export function filterNonFocusEvents(events: CalEvent[], focusBlocks: WeekFocusBlock[]): CalEvent[] {
  if (focusBlocks.length === 0) return events;
  return events.filter((ev) => !eventMirrorsFocusBlock(ev, focusBlocks));
}

/**
 * Assigns side-by-side lane indices and cluster lane counts for overlapping timeline cards on a single day.
 */
export function layoutDayTimelineItems(items: TimelineLayoutInput[]): Map<string, TimelineLayoutPosition> {
  const result = new Map<string, TimelineLayoutPosition>();
  if (items.length === 0) return result;

  const sorted = [...items].sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin || a.key.localeCompare(b.key));

  // Partition into overlap clusters, then assign greedy lanes within each cluster.
  let cluster: TimelineLayoutInput[] = [];
  let clusterEnd = -Infinity;

  const flushCluster = () => {
    if (cluster.length === 0) return;
    const laneEnds: number[] = [];
    const placed: Array<{ key: string; lane: number }> = [];
    for (const item of cluster) {
      let assigned = -1;
      for (let i = 0; i < laneEnds.length; i++) {
        if (laneEnds[i] <= item.startMin) {
          assigned = i;
          laneEnds[i] = item.endMin;
          break;
        }
      }
      if (assigned === -1) {
        assigned = laneEnds.length;
        laneEnds.push(item.endMin);
      }
      placed.push({ key: item.key, lane: assigned });
    }
    const laneCount = Math.max(1, laneEnds.length);
    for (const p of placed) {
      result.set(p.key, { key: p.key, lane: p.lane, laneCount });
    }
    cluster = [];
    clusterEnd = -Infinity;
  };

  for (const item of sorted) {
    if (cluster.length > 0 && item.startMin >= clusterEnd) {
      flushCluster();
    }
    cluster.push(item);
    clusterEnd = Math.max(clusterEnd, item.endMin);
  }
  flushCluster();
  return result;
}

function significantTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOP_WORDS.has(w));
}

export type GoalFilingMatch = {
  goalId: string;
  goalTitle: string;
  projectId: string;
  sectionId: string | null;
};

/**
 * Matches a task title/context against quarterly goals and Todoist Quarterly Focus sections
 * for optional auto-filing of accepted suggestions / agent proposals.
 */
export function matchGoalSection(
  text: string,
  goals: Array<{ id: string; title: string }>,
  sections: TodoistSection[],
  quarterlyFocusProjectId: string | null,
  explicitGoalId?: string | null,
): GoalFilingMatch | null {
  if (!quarterlyFocusProjectId) return null;
  let bestGoal = goals.find((goal) => goal.id === explicitGoalId);
  if (!bestGoal) {
    const haystack = new Set(significantTokens(text));
    let bestScore = 0;
    for (const goal of goals) {
      const tokens = significantTokens(`${goal.title} ${goal.id.replace(/-/g, " ")}`);
      const score = tokens.filter((token) => haystack.has(token)).length;
      if (score > bestScore) {
        bestGoal = goal;
        bestScore = score;
      }
    }
  }
  if (!bestGoal) return null;

  const targetName = bestGoal.title.trim().toLowerCase();
  const matchedSection = sections.find(
    (s) =>
      s.project_id === quarterlyFocusProjectId &&
      s.name.trim().toLowerCase() === targetName,
  );

  return {
    goalId: bestGoal.id,
    goalTitle: bestGoal.title,
    projectId: quarterlyFocusProjectId,
    sectionId: matchedSection?.id ?? null,
  };
}

export function resolveLiveDirection(
  week: WeekData,
  draft?: DirectionDraftState | null,
): { priorities: WeekPriority[]; practice: string | null; letGo: string | null } {
  if (draft) {
    const priorities = draft.priorities
      .map((row) => ({ ...row.raw, title: row.raw.title.trim() }))
      .filter((p) => p.title.length > 0);
    return {
      priorities,
      practice: draft.practice.trim() || null,
      letGo: draft.letGo.trim() || null,
    };
  }
  return {
    priorities: week.plan?.priorities ?? [],
    practice: week.plan?.practice ?? week.recap?.practice ?? null,
    letGo: week.plan?.letGo ?? week.recap?.letGo ?? null,
  };
}

export function computeWeekCapacity(
  workHours: Required<WorkHours>,
  days: CalendarDay[],
  events: CalEvent[],
  focusBlocks: WeekFocusBlock[],
): WeekCapacity {
  const daySet = new Set(days.map((d) => d.iso));
  const dailyHours = Math.max(1, workHours.end - workHours.start);
  const totalWorkHours = Number((dailyHours * days.length).toFixed(1));
  const startMin = workHours.start * 60;
  const endMin = workHours.end * 60;

  // Exclude EventKit events that mirror tracked focus blocks so focus time is never double-counted as meetings.
  const meetingEvents = filterNonFocusEvents(events, focusBlocks);

  let meetingMins = 0;
  for (const ev of meetingEvents) {
    if (ev.allDay) continue;
    const day = eventLocalDay(ev.start);
    if (!daySet.has(day)) continue;
    const s = Math.max(startMin, eventLocalMinutes(ev.start));
    const e = Math.min(endMin, eventLocalMinutes(ev.end));
    if (e > s) meetingMins += e - s;
  }

  let focusMins = 0;
  for (const fb of focusBlocks) {
    if (!daySet.has(fb.date)) continue;
    const s = parseTimeMinutes(fb.start);
    const e = parseTimeMinutes(fb.end);
    if (e > s) focusMins += e - s;
  }

  const meetingHours = Number((meetingMins / 60).toFixed(1));
  const focusHours = Number((focusMins / 60).toFixed(1));
  const openHours = Number(Math.max(0, totalWorkHours - meetingHours - focusHours).toFixed(1));
  const committedRatio = totalWorkHours > 0 ? (meetingHours + focusHours) / totalWorkHours : 0;
  const load: WeekCapacity["load"] =
    committedRatio > 0.95 ? "overloaded" : committedRatio > 0.78 ? "heavy" : committedRatio > 0.45 ? "balanced" : "light";

  return {
    workHours: totalWorkHours,
    meetingHours,
    focusHours,
    openHours,
    load,
    note: null,
  };
}

const isSuggestedTask = (t: Task): boolean => (t.labels ?? []).includes(SUGGESTED);
const isProposalTask = (t: Task): boolean => (t.labels ?? []).includes(PROPOSAL);

/**
 * Classifies whether a task/decision represents an Agent Proposal (offer of work for Orin)
 * rather than a personal Suggested task for JP.
 * - `bucket === "agent"` is always an Agent Proposal.
 * - `bucket === "suggested"` with a loaded `pending` suggestion is always a personal Suggestion
 *   (even if it also carries the `proposal` label).
 * - Otherwise, any task carrying the `proposal` label is treated as an Agent Proposal.
 */
export function isAgentProposalItem(item: {
  bucket: TaskBucket;
  task: Task;
  pending?: PendingTask;
}): boolean {
  if (item.bucket === "agent") return true;
  if (item.bucket === "suggested" && Boolean(item.pending)) return false;
  return isProposalTask(item.task);
}

export function buildStagedDecision(
  item: BucketTask,
  action: StagedDecisionAction,
  options: {
    nextWeekStart: string;
    goals: Array<{ id: string; title: string }>;
    sections: TodoistSection[];
    quarterlyFocusProjectId: string | null;
    autoFileGoals: boolean;
    deferDate?: string;
    targetGoalId?: string | null;
  },
): StagedDecision {
  const autoFileEligible =
    action === "accept" &&
    item.bucket === "suggested" &&
    !isAgentProposalItem(item) &&
    options.autoFileGoals;
  const goalMatch = autoFileEligible
    ? matchGoalSection(
        `${item.title} ${item.pending?.context ?? ""}`,
        options.goals,
        options.sections,
        options.quarterlyFocusProjectId,
        options.targetGoalId,
      )
    : null;
  return {
    taskId: item.id,
    title: item.title,
    bucket: item.bucket,
    action,
    task: item.task,
    pending: item.pending,
    deferDate: action === "later" ? options.deferDate ?? options.nextWeekStart : undefined,
    targetGoalId: goalMatch?.goalId ?? null,
    targetGoalTitle: goalMatch?.goalTitle ?? null,
    targetProjectId: goalMatch?.projectId ?? null,
    targetSectionId: goalMatch?.sectionId ?? null,
  };
}

const CATALOG_BUCKET_PRECEDENCE: readonly TaskBucket[] = [
  "suggested",
  "agent",
  "overdue",
  "inbox",
  "goals",
  "backlog",
];

const toBucketTask = (
  t: Task,
  bucket: TaskBucket,
  sectionsById: Map<string, TodoistSection>,
  pending?: PendingTask,
): BucketTask => ({
  id: t.id,
  title: t.content,
  bucket,
  task: t,
  pending,
  sectionName: t.section_id ? sectionsById.get(t.section_id)?.name ?? null : null,
  dueDay: t.due?.date ? t.due.date.slice(0, 10) : null,
});

/**
 * The separate date-range query also covers tasks that have left the undated Backlog.
 * Deduplicates with `suggested` and `agent` taking precedence over general buckets so
 * an overlapping proposal or suggestion can never be reclassified as an ordinary task.
 */
function planningTaskGroups(workspace: TodoistWorkspace) {
  const seen = new Set<string>();
  const firstOccurrence = ({ id }: { id: string }) => {
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  };
  const dedupedByBucket = new Map<TaskBucket, BucketTask[]>();
  for (const bucketId of CATALOG_BUCKET_PRECEDENCE) {
    dedupedByBucket.set(bucketId, workspace.buckets[bucketId].filter(firstOccurrence));
  }
  const groups = TASK_BUCKETS.map(({ id, label }) => ({
    label,
    items: dedupedByBucket.get(id) ?? [],
  }));
  const sections = new Map(workspace.sections.map((section) => [section.id, section]));
  groups.push({
    label: "Other scheduled tasks",
    items: workspace.scheduledTasks.filter(firstOccurrence).map((task) => toBucketTask(task, "backlog", sections)),
  });
  return groups;
}

export function buildTaskCatalog(workspace: TodoistWorkspace): Map<string, BucketTask> {
  const items = planningTaskGroups(workspace).flatMap((group) => group.items);
  return new Map(items.map((item) => [item.id, item]));
}

/**
 * Loads all 6 distinct Todoist planning buckets + 2-week scheduled tasks + project/section metadata.
 * Keeps `Suggested` (personal suggestions via `pendingTasks.ts`) and `Agent Proposals`
 * (Agent > Review `@proposal` queue) strictly distinct.
 */
export async function loadTodoistBuckets(weekStartIso: string): Promise<TodoistWorkspace> {
  const errors: string[] = [];
  const safe = async <T,>(label: string, fn: () => Promise<T>, fallback: T): Promise<T> => {
    try {
      return await fn();
    } catch (err) {
      errors.push(`${label}: ${err instanceof Error ? err.message : String(err)}`);
      return fallback;
    }
  };

  const rangeAfter = addDaysIso(weekStartIso, -1);
  const rangeBefore = addDaysIso(weekStartIso, 14);
  const scheduledQuery = `due after: ${rangeAfter} & due before: ${rangeBefore} & !@suggested`;

  const [
    projects,
    sections,
    overdueRaw,
    inboxRaw,
    goalsRaw,
    backlogRaw,
    suggestedRaw,
    agentRaw,
    scheduledRaw,
  ] = await Promise.all([
    safe("Projects", () => fetchProjects(), [] as TodoistProject[]),
    safe("Sections", () => fetchSections(), [] as TodoistSection[]),
    safe("Overdue", () => fetchTasks("overdue & !@suggested"), [] as Task[]),
    safe("Inbox", () => fetchTasks("#Inbox & !@suggested"), [] as Task[]),
    safe("Goals", () => fetchTasks("#Quarterly Focus & !@suggested"), [] as Task[]),
    safe(
      "Backlog",
      () => fetchTasks("no date & !#Inbox & !#Quarterly Focus & !#Agent & !@suggested"),
      [] as Task[],
    ),
    safe("Suggested", () => loadPending(), [] as PendingTask[]),
    safe("Agent Proposals", () => fetchTasks("#Agent & /Review & @proposal & !@suggested"), [] as Task[]),
    safe("Scheduled (2 weeks)", () => fetchTasks(scheduledQuery), [] as Task[]),
  ]);

  const focusProjects = projects.filter((p) => p.name.trim().toLowerCase() === "quarterly focus");
  const quarterlyFocusProject = focusProjects.length === 1 ? focusProjects[0] : null;
  const inboxProject = projects.find((p) => p.is_inbox_project === true);
  const agentProjects = projects.filter((p) => p.name.trim().toLowerCase() === "agent");
  const agentProject = agentProjects.length === 1 ? agentProjects[0] : null;
  const agentProjectIds = new Set(agentProjects.map((p) => p.id));
  const agentReadySections = agentProject
    ? sections.filter((s) => s.project_id === agentProject.id && s.name.trim().toLowerCase() === "ready")
    : [];
  const agentReadySection = agentReadySections.length === 1 ? agentReadySections[0] : null;
  const sectionsById = new Map(sections.map((s) => [s.id, s]));

  const suggestedIds = new Set(suggestedRaw.map((p) => p.id));
  const agentIds = new Set(agentRaw.map((t) => t.id));
  const isExcludedFromPersonalBuckets = (t: Task): boolean =>
    isSuggestedTask(t) || suggestedIds.has(t.id) || isProposalTask(t) || agentIds.has(t.id);

  const buckets: Record<TaskBucket, BucketTask[]> = {
    overdue: overdueRaw
      .filter((t) => !isExcludedFromPersonalBuckets(t) && !agentProjectIds.has(t.project_id ?? ""))
      .map((t) => toBucketTask(t, "overdue", sectionsById)),
    inbox: inboxRaw
      .filter((t) => !isExcludedFromPersonalBuckets(t))
      .map((t) => toBucketTask(t, "inbox", sectionsById)),
    goals: goalsRaw
      .filter((t) => !isExcludedFromPersonalBuckets(t))
      .map((t) => toBucketTask(t, "goals", sectionsById)),
    backlog: backlogRaw
      .filter((t) => !isExcludedFromPersonalBuckets(t))
      .map((t) => toBucketTask(t, "backlog", sectionsById)),
    suggested: suggestedRaw.map((p) => toBucketTask(p.task, "suggested", sectionsById, p)),
    agent: agentRaw
      .filter((t) => !isSuggestedTask(t) && !suggestedIds.has(t.id))
      .map((t) => toBucketTask(t, "agent", sectionsById)),
  };

  const scheduledTasks = scheduledRaw.filter(
    (t) => !isExcludedFromPersonalBuckets(t) && !agentProjectIds.has(t.project_id ?? ""),
  );

  return {
    buckets,
    scheduledTasks,
    projects,
    sections,
    quarterlyFocusProjectId: quarterlyFocusProject?.id ?? null,
    inboxProjectId: inboxProject?.id ?? null,
    agentProjectId: agentProject?.id ?? null,
    agentReadySectionId: agentReadySection?.id ?? null,
    errors,
  };
}

/** Loads EventKit calendar events covering both `This Week` and `Next Week` (14 full days). */
export async function loadTwoWeekEvents(weekStartIso: string): Promise<CalEvent[]> {
  const startMs = toLocalEpochMs(weekStartIso, "00:00");
  const endIso = addDaysIso(weekStartIso, 14);
  const endMs = toLocalEpochMs(endIso, "00:00");
  const raw = await invoke<CalEvent[]>("calendar_events", {
    start: startMs,
    end: endMs,
    calendars: null,
  });
  return Array.isArray(raw) ? raw : [];
}

/**
 * Builds the rich live `<context>` snapshot sent to Claude on every planning turn.
 * Explicitly communicates any source fetch failures or truncation so Claude never schedules over missing meetings.
 */
export function buildPlanningContext(params: {
  week: WeekData;
  directionDraft?: DirectionDraftState | null;
  personalHidden?: boolean;
  activeWeekOffset: 0 | 1;
  includeWeekend: boolean;
  workspace: TodoistWorkspace;
  events: CalEvent[];
  staged: StagedPlanState;
  loadingCalendar?: boolean;
  loadingTasks?: boolean;
  calendarError?: string | null;
  todoistErrors?: string[];
  todayIso?: string;
}): string {
  const {
    week,
    directionDraft,
    personalHidden,
    activeWeekOffset,
    includeWeekend,
    workspace,
    events,
    staged,
    calendarError,
    todoistErrors = [],
  } = params;
  const workHours = resolveWorkHours(week.workHours);
  const direction = resolveLiveDirection(week, directionDraft);
  const thisWeekDays = getWeekDays(week.period.start, 0, includeWeekend);
  const nextWeekDays = getWeekDays(week.period.start, 1, includeWeekend);
  const windowEnd = addDaysIso(week.period.start, 13);
  const switcher = resolveWeekSwitcher(week.period.start, params.todayIso ?? isoDay(new Date()));

  const lines: string[] = [];
  lines.push(`Active view: ${switcher.labels[activeWeekOffset]}`);
  lines.push(
    `${switcher.labels[0]}: ${thisWeekDays[0]?.iso ?? week.period.start} to ${thisWeekDays[thisWeekDays.length - 1]?.iso ?? week.period.end}`,
  );
  lines.push(
    `${switcher.labels[1]}: ${nextWeekDays[0]?.iso ?? addDaysIso(week.period.start, 7)} to ${nextWeekDays[nextWeekDays.length - 1]?.iso ?? addDaysIso(week.period.start, 11)}`,
  );
  lines.push(`Allowed 2-week patch date range: ${week.period.start}..${windowEnd}`);
  lines.push(
    `Work hours: ${workHours.start}:00-${workHours.end}:00 (${includeWeekend ? "Mon-Sun" : "Mon-Fri"})`,
  );

  if (params.loadingCalendar || params.loadingTasks || calendarError || todoistErrors.length > 0) {
    lines.push("\n## Data Availability Warnings");
    if (params.loadingCalendar) lines.push("- CALENDAR LOADING. Availability is unknown until meetings load.");
    if (params.loadingTasks) lines.push("- TODOIST LOADING. The task catalog is incomplete.");
    if (calendarError) {
      lines.push(
        `- CALENDAR UNAVAILABLE: ${calendarError}. Do NOT assume slots are free; ask before placing focus blocks over potentially unknown meetings.`,
      );
    }
    if (todoistErrors.length > 0) {
      lines.push(`- TODOIST PARTIAL LOAD ERRORS: ${todoistErrors.join("; ")}`);
    }
  }

  lines.push("\n## Live Priorities & Practice");
  if (direction.priorities.length > 0) {
    for (const p of direction.priorities) {
      lines.push(`- [${p.id ?? "priority"}] ${p.title}${p.goalId ? ` (goal:${p.goalId})` : ""}`);
    }
  } else {
    lines.push("- (none set yet)");
  }
  if (direction.practice) lines.push(`Practice: ${direction.practice}`);
  if (direction.letGo) lines.push(`Let go: ${direction.letGo}`);

  const goals = week.goals ?? week.effortByWeek ?? [];
  if (goals.length > 0) {
    lines.push("\n## Quarter Momentum");
    for (const g of goals) {
      const ms = g.milestones ? `${g.milestones.done}/${g.milestones.total} milestones` : "no milestones";
      const latest = g.weeks[g.weeks.length - 1];
      lines.push(
        `- [${g.id}] ${g.title} · ${g.health ?? "untracked"} · ${ms}${latest ? ` · latest week ${latest.total} actions` : ""}`,
      );
    }
  }

  const planningNote = !personalHidden ? week.personal?.planningNote?.trim() : "";
  if (planningNote) {
    lines.push("\n## Personal Planning Note");
    lines.push(planningNote);
  }

  lines.push("\n## Todoist Buckets (keep Suggested and Agent Proposals distinct)");
  for (const { label, items } of planningTaskGroups(workspace)) {
    lines.push(`### ${label} (${items.length})`);
    if (items.length === 0) {
      lines.push(params.loadingTasks ? "- (loading)" : "- (empty)");
      continue;
    }
    const shown = items.slice(0, CONTEXT_TASK_CAP);
    for (const item of shown) {
      const stagedDue = staged.stagedDueDates[item.id]?.day;
      const decision = staged.stagedDecisions[item.id];
      const dueStr = stagedDue ? `staged-due:${stagedDue}` : item.dueDay ? `due:${item.dueDay}` : "no-due";
      const decStr = decision ? ` [staged:${decision.action}]` : "";
      const extra = item.pending ? ` (from ${item.pending.meeting})` : item.sectionName ? ` (${item.sectionName})` : "";
      lines.push(`- [${item.id}] ${item.title} · ${dueStr}${extra}${decStr}`);
    }
    if (items.length > shown.length) {
      lines.push(`- [truncated: showing ${shown.length} of ${items.length} ${label} tasks]`);
    }
  }

  lines.push("\n## 2-Week Calendar Meetings");
  const meetingEvents = filterNonFocusEvents(events, staged.focusBlocks).sort((a, b) => a.start - b.start);
  if (params.loadingCalendar) {
    lines.push("- (loading)");
  } else if (calendarError) {
    lines.push(`- (unavailable: ${calendarError})`);
  } else if (meetingEvents.length === 0) {
    lines.push("- (no calendar meetings in this 2-week range)");
  } else {
    const shownEvents = meetingEvents.slice(0, CONTEXT_EVENT_CAP);
    for (const ev of shownEvents) {
      const day = eventLocalDay(ev.start);
      const time = ev.allDay
        ? "all-day"
        : `${minutesToTime(eventLocalMinutes(ev.start))}-${minutesToTime(eventLocalMinutes(ev.end))}`;
      lines.push(`- ${day} ${time} · ${ev.title} (${ev.calendar})`);
    }
    if (meetingEvents.length > shownEvents.length) {
      lines.push(`- [truncated: showing ${shownEvents.length} of ${meetingEvents.length} calendar meetings]`);
    }
  }

  lines.push("\n## Current Focus Blocks (Staged + Saved)");
  if (staged.focusBlocks.length === 0) {
    lines.push("- (none)");
  } else {
    for (const fb of staged.focusBlocks) {
      lines.push(
        `- [${fb.id}] ${fb.date} ${fb.start}-${fb.end} · ${fb.title}${fb.calendarEventId ? " (synced — read-only)" : " (proposed)"}`,
      );
    }
  }

  lines.push(
    '\nTo update the staged plan without mutating Todoist/Calendar, reply briefly and include one fenced ```talos-plan-patch``` JSON block with optional keys: summary, addFocusBlocks, updateFocusBlocks, removeFocusBlockIds, scheduleTasks, decisions. Never modify or remove already-synced blocks.',
  );

  return lines.join("\n");
}

function isValidTimeRange(start: unknown, end: unknown): boolean {
  return typeof start === "string" && typeof end === "string" && TIME_RE.test(start) && TIME_RE.test(end) && end > start;
}

/**
 * Extracts raw `talos-plan-patch` JSON objects from Claude's reply text.
 * Semantic validation (2-week window, valid HH:MM times, synced-block protection) runs in `applyPlanPatch`
 * so invalid operations are surfaced explicitly to the user rather than dropped silently.
 */
export function extractPlanPatches(replyText: string): PlanPatch[] {
  const patches: PlanPatch[] = [];
  for (const match of replyText.matchAll(PATCH_FENCE_RE)) {
    const rawJson = match[1]?.trim();
    if (!rawJson) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      continue;
    }
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) continue;
    const obj = parsed as Record<string, unknown>;
    const patch: PlanPatch = {};

    if (typeof obj.summary === "string" && obj.summary.trim()) {
      patch.summary = obj.summary.trim();
    }

    if (Array.isArray(obj.addFocusBlocks)) {
      const adds: PlanPatchFocusBlockAdd[] = [];
      for (const item of obj.addFocusBlocks) {
        if (typeof item !== "object" || item === null) continue;
        const b = item as Record<string, unknown>;
        adds.push({
          id: typeof b.id === "string" && b.id.trim() ? b.id.trim() : undefined,
          title: typeof b.title === "string" ? b.title.trim() : "",
          date: typeof b.date === "string" ? b.date.trim() : "",
          start: typeof b.start === "string" ? b.start.trim() : "",
          end: typeof b.end === "string" ? b.end.trim() : "",
          goalId: typeof b.goalId === "string" ? b.goalId : null,
          priorityId: typeof b.priorityId === "string" ? b.priorityId : null,
          // Privacy firewall: ignore any Claude-supplied notes so planningNote never reaches week.json or Calendar.
          notes: null,
        });
      }
      if (adds.length > 0) patch.addFocusBlocks = adds;
    }

    if (Array.isArray(obj.updateFocusBlocks)) {
      const updates: PlanPatchFocusBlockUpdate[] = [];
      for (const item of obj.updateFocusBlocks) {
        if (typeof item !== "object" || item === null) continue;
        const b = item as Record<string, unknown>;
        updates.push({
          id: typeof b.id === "string" ? b.id.trim() : "",
          title: typeof b.title === "string" && b.title.trim() ? b.title.trim() : undefined,
          date: typeof b.date === "string" ? b.date.trim() : undefined,
          start: typeof b.start === "string" ? b.start.trim() : undefined,
          end: typeof b.end === "string" ? b.end.trim() : undefined,
          goalId: typeof b.goalId === "string" || b.goalId === null ? b.goalId : undefined,
          priorityId: typeof b.priorityId === "string" || b.priorityId === null ? b.priorityId : undefined,
          // Privacy firewall: strip any Claude-supplied notes.
          notes: null,
        });
      }
      if (updates.length > 0) patch.updateFocusBlocks = updates;
    }

    if (Array.isArray(obj.removeFocusBlockIds)) {
      const ids = obj.removeFocusBlockIds.filter((v): v is string => typeof v === "string" && v.trim().length > 0);
      if (ids.length > 0) patch.removeFocusBlockIds = ids;
    }

    if (Array.isArray(obj.scheduleTasks)) {
      const sched: Array<{ taskId: string; day: string }> = [];
      for (const item of obj.scheduleTasks) {
        if (typeof item !== "object" || item === null) continue;
        const s = item as Record<string, unknown>;
        sched.push({
          taskId: typeof s.taskId === "string" ? s.taskId.trim() : "",
          day: typeof s.day === "string" ? s.day.trim() : "",
        });
      }
      if (sched.length > 0) patch.scheduleTasks = sched;
    }

    if (Array.isArray(obj.decisions)) {
      const decs: NonNullable<PlanPatch["decisions"]> = [];
      for (const item of obj.decisions) {
        if (typeof item !== "object" || item === null) continue;
        const d = item as Record<string, unknown>;
        decs.push({
          taskId: typeof d.taskId === "string" ? d.taskId.trim() : "",
          action: typeof d.action === "string" ? d.action.trim() : "",
          deferDate: typeof d.deferDate === "string" ? d.deferDate.trim() : undefined,
          targetGoalId: typeof d.targetGoalId === "string" ? d.targetGoalId : null,
        });
      }
      if (decs.length > 0) patch.decisions = decs;
    }

    if (
      patch.addFocusBlocks ||
      patch.updateFocusBlocks ||
      patch.removeFocusBlockIds ||
      patch.scheduleTasks ||
      patch.decisions
    ) {
      patches.push(patch);
    }
  }
  return patches;
}

/**
 * Formats a Claude reply for display in the planning chat.
 * ONLY displays "Staged update" when `outcome` confirms `appliedCount > 0`.
 */
export function formatAssistantReplyText(replyText: string, outcome?: ReplyPatchOutcome | null): string {
  return replyText
    .replace(PATCH_FENCE_RE, () => {
      if (outcome && outcome.appliedCount > 0) {
        const suffix =
          outcome.rejected.length > 0
            ? ` (${outcome.rejected.length} invalid ${outcome.rejected.length === 1 ? "item" : "items"} skipped)`
            : "";
        return `> *Staged update:* ${outcome.summary}${suffix}`;
      }
      if (outcome && outcome.rejected.length > 0) {
        return `> *Plan update rejected:* ${outcome.rejected.join("; ")}`;
      }
      return `> *Plan proposal (not applied).*`;
    })
    .trim();
}

/** Apply the same date/decision transition from drag, the picker and Claude. */
export function scheduleTaskDate(
  state: Pick<StagedPlanState, "stagedDueDates" | "stagedDecisions">,
  item: BucketTask,
  day: string,
) {
  const stagedDecisions = { ...state.stagedDecisions };
  if (stagedDecisions[item.id]?.action !== "accept") delete stagedDecisions[item.id];
  return {
    stagedDecisions,
    stagedDueDates: {
      ...state.stagedDueDates,
      [item.id]: { taskId: item.id, title: item.title, task: item.task, day, bucket: item.bucket },
    },
  };
}

/**
 * Purely validates and applies a parsed `PlanPatch` onto staged UI state without mutating
 * external Todoist/Calendar. Rejects modifications to already-synced blocks, dates outside
 * the 2-week planning window, and invalid times, surfacing exact rejection reasons.
 */
export function applyPlanPatch(
  state: StagedPlanState,
  patch: PlanPatch,
  catalog: Map<string, BucketTask>,
  options: {
    workHours?: WorkHours;
    weekStartIso: string;
    nextWeekStart: string;
    goals: Array<{ id: string; title: string }>;
    sections: TodoistSection[];
    quarterlyFocusProjectId: string | null;
    autoFileGoals: boolean;
  },
): { next: StagedPlanState; appliedCount: number; summary: string; rejected: string[] } {
  const allowedDates = allowedPlanningDates(options.weekStartIso);
  const { start, end, includeWeekend } = resolveWorkHours(options.workHours);
  const gridDays = new Set(([0, 1] as const).flatMap((offset) =>
    getWeekDays(options.weekStartIso, offset, includeWeekend).map((day) => day.iso),
  ));
  const onGrid = (date: string, from: string, to: string) =>
    gridDays.has(date) && parseTimeMinutes(from) >= start * 60 && parseTimeMinutes(to) <= end * 60;
  let focusBlocks = state.focusBlocks.map((b) => ({ ...b }));
  let stagedDueDates = { ...state.stagedDueDates };
  let stagedDecisions = { ...state.stagedDecisions };
  const taskFocusBlockIds: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(state.taskFocusBlockIds)) {
    taskFocusBlockIds[k] = [...v];
  }
  const rejected: string[] = [];
  let appliedCount = 0;

  if (patch.removeFocusBlockIds?.length) {
    const removable = new Set<string>();
    for (const id of patch.removeFocusBlockIds) {
      const existing = focusBlocks.find((b) => b.id === id);
      if (!existing) {
        rejected.push(`Cannot remove unknown focus block "${id}".`);
        continue;
      }
      if (existing.calendarEventId) {
        rejected.push(`Cannot remove already-synced block "${existing.title}".`);
        continue;
      }
      removable.add(id);
    }
    if (removable.size > 0) {
      focusBlocks = focusBlocks.filter((b) => !removable.has(b.id));
      for (const [tid, ids] of Object.entries(taskFocusBlockIds)) {
        const filtered = ids.filter((id) => !removable.has(id));
        if (filtered.length > 0) taskFocusBlockIds[tid] = filtered;
        else delete taskFocusBlockIds[tid];
      }
      appliedCount += removable.size;
    }
  }

  if (patch.updateFocusBlocks?.length) {
    for (const upd of patch.updateFocusBlocks) {
      const idx = focusBlocks.findIndex((b) => b.id === upd.id);
      if (idx === -1) {
        rejected.push(`Cannot update unknown focus block "${upd.id || "(missing id)"}".`);
        continue;
      }
      const cur = focusBlocks[idx];
      if (cur.calendarEventId) {
        rejected.push(`Cannot modify already-synced block "${cur.title}".`);
        continue;
      }
      const nextDate = upd.date ?? cur.date;
      if (!isValidCalendarDate(nextDate) || !allowedDates.has(nextDate)) {
        rejected.push(`Block "${cur.title}" date "${nextDate}" is outside the 2-week planning window.`);
        continue;
      }
      const nextStart = upd.start ?? cur.start;
      const nextEnd = upd.end ?? cur.end;
      if (!isValidTimeRange(nextStart, nextEnd)) {
        rejected.push(`Block "${cur.title}" has an invalid time range "${nextStart}–${nextEnd}".`);
        continue;
      }
      if (!onGrid(nextDate, nextStart, nextEnd)) {
        rejected.push(`Block "${cur.title}" is outside visible work days or hours.`);
        continue;
      }
      focusBlocks[idx] = {
        ...cur,
        title: upd.title ?? cur.title,
        date: nextDate,
        start: nextStart,
        end: nextEnd,
        goalId: upd.goalId !== undefined ? upd.goalId : cur.goalId,
        priorityId: upd.priorityId !== undefined ? upd.priorityId : cur.priorityId,
        // Privacy firewall: always store notes: null for Claude-updated focus blocks.
        notes: null,
      };
      appliedCount += 1;
    }
  }

  if (patch.addFocusBlocks?.length) {
    const existingIds = new Set(focusBlocks.map((b) => b.id));
    for (let i = 0; i < patch.addFocusBlocks.length; i++) {
      const add = patch.addFocusBlocks[i];
      if (!add.title) {
        rejected.push("Skipped focus block with an empty title.");
        continue;
      }
      if (!isValidCalendarDate(add.date) || !allowedDates.has(add.date)) {
        rejected.push(`Block "${add.title}" date "${add.date}" is outside the 2-week planning window.`);
        continue;
      }
      if (!isValidTimeRange(add.start, add.end)) {
        rejected.push(`Block "${add.title}" has an invalid time range "${add.start}–${add.end}".`);
        continue;
      }
      if (!onGrid(add.date, add.start, add.end)) {
        rejected.push(`Block "${add.title}" is outside visible work days or hours.`);
        continue;
      }
      let id = add.id || `fb-ai-${add.date}-${add.start.replace(":", "")}-${i + 1}`;
      while (existingIds.has(id)) id = `${id}-x`;
      existingIds.add(id);
      focusBlocks.push({
        id,
        title: add.title,
        date: add.date,
        start: add.start,
        end: add.end,
        goalId: add.goalId ?? null,
        priorityId: add.priorityId ?? null,
        calendarId: null,
        calendarEventId: null,
        // Privacy firewall: ignore any Claude-supplied notes; always store notes: null.
        notes: null,
      });
      appliedCount += 1;
    }
  }

  if (patch.scheduleTasks?.length) {
    for (const s of patch.scheduleTasks) {
      if (!isValidCalendarDate(s.day) || !allowedDates.has(s.day)) {
        rejected.push(`Task "${s.taskId}" date "${s.day}" is outside the 2-week planning window.`);
        continue;
      }
      const item = catalog.get(s.taskId);
      if (!item) {
        rejected.push(`Unknown task ID "${s.taskId}" in scheduleTasks.`);
        continue;
      }
      ({ stagedDueDates, stagedDecisions } = scheduleTaskDate({ stagedDueDates, stagedDecisions }, item, s.day));
      appliedCount += 1;
    }
  }

  if (patch.decisions?.length) {
    for (const d of patch.decisions) {
      if (d.action !== "accept" && d.action !== "dismiss" && d.action !== "later") {
        rejected.push(`Invalid decision action "${d.action}" for task "${d.taskId}".`);
        continue;
      }
      const item = catalog.get(d.taskId);
      if (!item) {
        rejected.push(`Unknown task ID "${d.taskId}" in decisions.`);
        continue;
      }
      if (d.action === "later" && d.deferDate !== undefined && (!isValidCalendarDate(d.deferDate) || !allowedDates.has(d.deferDate))) {
        rejected.push(`Defer date "${d.deferDate}" for "${item.title}" is outside the 2-week planning window.`);
        continue;
      }
      if (d.action === "dismiss" && state.suggestionReceipts[item.id]) {
        rejected.push(`Cannot dismiss already-created suggestion "${item.title}".`);
        continue;
      }
      if (d.action === "dismiss" || d.action === "later") {
        delete stagedDueDates[item.id];
        const linked = taskFocusBlockIds[item.id];
        if (linked?.length) {
          const linkedSet = new Set(linked);
          focusBlocks = focusBlocks.filter((b) => !(linkedSet.has(b.id) && !b.calendarEventId));
          delete taskFocusBlockIds[item.id];
        }
      }
      stagedDecisions[item.id] = buildStagedDecision(item, d.action, {
        nextWeekStart: options.nextWeekStart,
        goals: options.goals,
        sections: options.sections,
        quarterlyFocusProjectId: options.quarterlyFocusProjectId,
        autoFileGoals: options.autoFileGoals,
        deferDate: d.deferDate,
        targetGoalId: d.targetGoalId,
      });
      appliedCount += 1;
    }
  }

  const summary =
    patch.summary ??
    `Staged ${appliedCount} ${appliedCount === 1 ? "change" : "changes"} from Claude.`;

  return {
    next: { ...state, focusBlocks, stagedDueDates, stagedDecisions, taskFocusBlockIds },
    appliedCount,
    summary,
    rejected,
  };
}

export function countStagedChanges(week: WeekData, staged: StagedPlanState, includeWeekend?: boolean): number {
  const newBlocks = staged.focusBlocks.filter((b) => !b.calendarEventId).length;
  const savedIds = new Set((week.plan?.focusBlocks ?? []).map((b) => b.id));
  const currentIds = new Set(staged.focusBlocks.map((b) => b.id));
  const removedBlocks = [...savedIds].filter((id) => !currentIds.has(id)).length;
  const savedIncludeWeekend = resolveWorkHours(week.workHours).includeWeekend;
  const weekendChanged = includeWeekend !== undefined && includeWeekend !== savedIncludeWeekend ? 1 : 0;
  return (
    newBlocks +
    removedBlocks +
    Object.keys(staged.stagedDueDates).length +
    Object.keys(staged.stagedDecisions).length +
    Object.values(staged.suggestionReceipts).filter((receipt) => receipt.unresolved).length +
    weekendChanged
  );
}

function buildConfirmedWeekCandidate(params: {
  week: WeekData;
  directionDraft?: DirectionDraftState | null;
  focusBlocks: WeekFocusBlock[];
  events: CalEvent[];
  weekOffset?: 0 | 1;
  includeWeekend?: boolean;
  nowIso: string;
}): WeekData {
  const { week, directionDraft, focusBlocks, events, weekOffset = 0, nowIso } = params;
  const resolved = resolveWorkHours(week.workHours);
  const workHours: Required<WorkHours> = {
    start: resolved.start,
    end: resolved.end,
    includeWeekend: params.includeWeekend ?? resolved.includeWeekend,
  };
  const weekDays = getWeekDays(week.period.start, weekOffset, workHours.includeWeekend);
  const liveDirection = resolveLiveDirection(week, directionDraft);
  const baseWeek = applyDirectionEdits(
    week,
    {
      priorities: liveDirection.priorities,
      practice: liveDirection.practice ?? "",
      letGo: liveDirection.letGo ?? "",
    },
    nowIso,
  );
  const capacity = computeWeekCapacity(workHours, weekDays, events, focusBlocks);
  return {
    ...baseWeek,
    workHours,
    updatedAt: nowIso,
    plan: {
      ...baseWeek.plan!,
      status: "confirmed",
      confirmedAt: nowIso,
      focusBlocks,
      capacity,
    },
  };
}

/**
 * Executes `Lock Week & Sync ✓`:
 * 0. Pre-validates the prospective `week.json` via `parseWeek` BEFORE executing any external Todoist/Calendar writes.
 * 1. Applies staged Todoist decisions & due dates via Todoist proxy (retry-safe for `approvePending` partial failures,
 *    and fails explicitly if an Agent Proposal's verified `Agent > Ready` section cannot be resolved).
 * 2. Creates un-synced Focus Blocks via `calendar_create_event` (passing `calendarId: block.calendarId ?? null` so
 *    EventKit uses its true default calendar when unspecified, and always passing the fixed static note).
 * 3. Persists confirmed `week.json` (`plan.status = "confirmed"` + ISO `confirmedAt`, active-week `plan.capacity`,
 *    and updated `workHours.includeWeekend`) via `writeConfigFile` when all external actions succeed, or surfaces
 *    exact succeeded/failed items + created calendar IDs for 1-click undo.
 */
export async function syncLockedWeek(params: {
  week: WeekData;
  weekMtime?: number;
  directionDraft?: DirectionDraftState | null;
  staged: StagedPlanState;
  events: CalEvent[];
  weekOffset?: 0 | 1;
  includeWeekend?: boolean;
  inboxProjectId?: string | null;
  agentProjectId?: string | null;
  agentReadySectionId?: string | null;
  nowIso?: string;
}): Promise<SyncReport> {
  const {
    week,
    weekMtime,
    directionDraft,
    staged,
    events,
    weekOffset = 0,
    includeWeekend,
    inboxProjectId,
    agentProjectId,
    agentReadySectionId,
  } = params;
  const nowIso = params.nowIso ?? new Date().toISOString();

  // 0. Pre-validate recap/weekend invariants and prospective week.json BEFORE touching external Todoist or Calendar!
  const resolvedIncludeWeekend = includeWeekend ?? resolveWorkHours(week.workHours).includeWeekend;
  if (recapRequiresWeekend(week) && !resolvedIncludeWeekend) {
    return {
      status: "partial",
      succeeded: [],
      failed: [
        {
          kind: "week",
          id: "week.json",
          title: "week.json",
          ok: false,
          error: `${WEEKEND_LOCKED_BY_RECAP_MESSAGE} Keep weekends enabled before syncing; no external Todoist or Calendar changes were made.`,
        },
      ],
      createdCalendarBlocks: [],
      remainingState: staged,
    };
  }

  const prospectiveWeek = buildConfirmedWeekCandidate({
    week,
    directionDraft,
    focusBlocks: staged.focusBlocks.map((b) => ({ ...b })),
    events,
    weekOffset,
    includeWeekend,
    nowIso,
  });
  const duplicateIds = new Set(staged.focusBlocks.map((block) => block.id)).size !== staged.focusBlocks.length;
  if (duplicateIds || !parseWeek(JSON.stringify(prospectiveWeek))) {
    return {
      status: "partial",
      succeeded: [],
      failed: [
        {
          kind: "week",
          id: "week.json",
          title: "week.json",
          ok: false,
          error: duplicateIds
            ? "Duplicate focus block IDs. Resolve duplicates before syncing."
            : "Prospective week.json failed schema validation before sync (check focus block dates/times); no external Todoist or Calendar changes were made.",
        },
      ],
      createdCalendarBlocks: [],
      remainingState: staged,
    };
  }

  const succeeded: SyncItemResult[] = [];
  const failed: SyncItemResult[] = [];
  const createdCalendarBlocks: CreatedBlockRef[] = [];

  const remainingDueDates: Record<string, StagedDueDate> = { ...staged.stagedDueDates };
  const remainingDecisions: Record<string, StagedDecision> = { ...staged.stagedDecisions };
  const remainingTaskLinks: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(staged.taskFocusBlockIds)) {
    remainingTaskLinks[k] = [...v];
  }
  const updatedBlocks = staged.focusBlocks.map((b) => ({ ...b }));

  const handledDueIds = new Set<string>();

  // Resolution and later date changes are independent writes. A completed create is
  // irreversible here, even if the suggestion is edited or still appears in a cached query.
  const suggestionReceipts = { ...staged.suggestionReceipts };
  for (const [id, receipt] of Object.entries(suggestionReceipts)) {
    const pending = receipt.unresolved;
    if (!pending) continue;
    try {
      await finalizeApprovedPending(pending);
      suggestionReceipts[id] = { ...receipt, unresolved: null };
      succeeded.push({ kind: "todoist", id, title: pending.content, ok: true, detail: "Resolved suggestion" });
    } catch (err) {
      failed.push({
        kind: "todoist", id, title: pending.content, ok: false,
        error: `Resolve suggestion failed (task ${receipt.createdTaskId} already created): ${String(err)}`,
      });
    }
  }

  // 1. Apply staged Todoist decisions (Suggested via pendingTasks.ts, Agent Proposals, or general deferrals/dismissals).
  for (const decision of Object.values(staged.stagedDecisions)) {
    const stagedDue = staged.stagedDueDates[decision.taskId];
    const receipt = suggestionReceipts[decision.taskId];
    if (receipt) {
      // The suggestion has already been accepted. Later now targets the new task.
      if (decision.action === "later") {
        remainingDueDates[decision.taskId] = {
          taskId: decision.taskId, title: decision.title, task: decision.task, bucket: decision.bucket,
          day: decision.deferDate ?? addDaysIso(week.period.start, 7),
        };
      }
      delete remainingDecisions[decision.taskId];
      continue;
    }
    if (decision.bucket === "suggested" && decision.pending && !isAgentProposalItem(decision) && decision.action === "accept") {
      const pending = decision.pending;
      // Never schedule the source suggestion if creation fails.
      handledDueIds.add(decision.taskId);
      try {
        await approvePending(
          pending,
          async (createdTaskId) => {
            suggestionReceipts[decision.taskId] = { createdTaskId, unresolved: pending };
            delete remainingDueDates[decision.taskId];
            delete remainingDecisions[decision.taskId];
          },
          {
            projectId: decision.targetProjectId ?? undefined,
            sectionId: decision.targetSectionId ?? undefined,
            dueString: stagedDue?.day,
          },
        );
        const created = suggestionReceipts[decision.taskId];
        if (created) created.unresolved = null;
        delete remainingDueDates[decision.taskId];
        delete remainingDecisions[decision.taskId];
        succeeded.push({
          kind: "todoist",
          id: decision.taskId,
          title: decision.title,
          ok: true,
          detail: decision.targetGoalTitle ? `Accepted → ${decision.targetGoalTitle}` : "Accepted into Inbox",
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const createdTaskId = suggestionReceipts[decision.taskId]?.createdTaskId;
        if (createdTaskId) {
          succeeded.push({
            kind: "todoist",
            id: `${decision.taskId}-created`,
            title: decision.title,
            ok: true,
            detail: `Created task (${createdTaskId})`,
          });
          failed.push({
            kind: "todoist",
            id: decision.taskId,
            title: decision.title,
            ok: false,
            error: `Task created (${createdTaskId}), but closing suggestion failed (${msg}). Retry will only close the suggestion.`,
          });
        } else {
          failed.push({
            kind: "todoist",
            id: decision.taskId,
            title: decision.title,
            ok: false,
            error: msg,
          });
        }
      }
      continue;
    }

    try {
      if (decision.bucket === "suggested" && decision.pending && !isAgentProposalItem(decision)) {
        if (decision.action === "dismiss") {
          await dismissPending(decision.pending);
          handledDueIds.add(decision.taskId);
          delete remainingDueDates[decision.taskId];
          succeeded.push({
            kind: "todoist",
            id: decision.taskId,
            title: decision.title,
            ok: true,
            detail: "Dismissed suggestion",
          });
        } else {
          const deferDay = decision.deferDate ?? addDaysIso(week.period.start, 7);
          await rescheduleTask(decision.task, deferDay);
          handledDueIds.add(decision.taskId);
          delete remainingDueDates[decision.taskId];
          succeeded.push({
            kind: "todoist",
            id: decision.taskId,
            title: decision.title,
            ok: true,
            detail: `Deferred to ${formatShortDate(deferDay)}`,
          });
        }
      } else if (isAgentProposalItem(decision) && decision.action === "accept") {
        // Agent Proposal Accept strictly moves the card into the verified Agent project's Ready section.
        // Never fall back to Inbox or Goals when Agent project metadata or its Ready section is unavailable.
        if (!agentProjectId || !agentReadySectionId) {
          throw new Error(
            "Could not resolve the Agent project's Ready section in Todoist; refresh Todoist projects and retry.",
          );
        }
        await moveTask(decision.taskId, { section_id: agentReadySectionId });
        succeeded.push({
          kind: "todoist",
          id: decision.taskId,
          title: decision.title,
          ok: true,
          detail: "Approved → Agent > Ready",
        });
      } else if (decision.action === "accept") {
        if (decision.targetSectionId) {
          await moveTask(decision.taskId, { section_id: decision.targetSectionId });
        } else if (decision.targetProjectId) {
          await moveTask(decision.taskId, { project_id: decision.targetProjectId });
        } else if (inboxProjectId) {
          await moveTask(decision.taskId, { project_id: inboxProjectId });
        } else {
          throw new Error(
            "No destination Todoist project or section could be resolved; refresh Todoist projects and retry.",
          );
        }
        succeeded.push({
          kind: "todoist",
          id: decision.taskId,
          title: decision.title,
          ok: true,
          detail: decision.targetGoalTitle ? `Filed → ${decision.targetGoalTitle}` : "Accepted into Inbox",
        });
      } else if (decision.action === "dismiss") {
        await closeTask(decision.taskId);
        handledDueIds.add(decision.taskId);
        delete remainingDueDates[decision.taskId];
        succeeded.push({
          kind: "todoist",
          id: decision.taskId,
          title: decision.title,
          ok: true,
          detail: "Dismissed",
        });
      } else {
        const deferDay = decision.deferDate ?? addDaysIso(week.period.start, 7);
        await rescheduleTask(decision.task, deferDay);
        handledDueIds.add(decision.taskId);
        delete remainingDueDates[decision.taskId];
        succeeded.push({
          kind: "todoist",
          id: decision.taskId,
          title: decision.title,
          ok: true,
          detail: `Deferred to ${formatShortDate(deferDay)}`,
        });
      }
      delete remainingDecisions[decision.taskId];
    } catch (err) {
      // Skip Step 2's rescheduleTask for this failed decision while keeping both the failed decision
      // and any staged due date in remainingDecisions / remainingDueDates for retry.
      handledDueIds.add(decision.taskId);
      failed.push({
        kind: "todoist",
        id: decision.taskId,
        title: decision.title,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // 2. Apply remaining staged Todoist due dates.
  for (const sched of Object.values(remainingDueDates)) {
    if (handledDueIds.has(sched.taskId)) continue;
    try {
      const createdTaskId = suggestionReceipts[sched.taskId]?.createdTaskId;
      await rescheduleTask(createdTaskId ? { ...sched.task, id: createdTaskId, due: null } : sched.task, sched.day);
      delete remainingDueDates[sched.taskId];
      succeeded.push({
        kind: "todoist",
        id: sched.taskId,
        title: sched.title,
        ok: true,
        detail: `Due ${formatShortDate(sched.day)}`,
      });
    } catch (err) {
      failed.push({
        kind: "todoist",
        id: sched.taskId,
        title: sched.title,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // 3. Create confirmed Focus Blocks via EventKit `calendar_create_event`.
  for (let i = 0; i < updatedBlocks.length; i++) {
    const block = updatedBlocks[i];
    if (block.calendarEventId) continue;
    try {
      const created = await createCalendarEvent({
        title: block.title,
        startMs: toLocalEpochMs(block.date, block.start),
        endMs: toLocalEpochMs(block.date, block.end),
        calendarId: block.calendarId ?? null,
        notes: FOCUS_BLOCK_CALENDAR_NOTE,
      });
      updatedBlocks[i] = {
        ...block,
        calendarId: created.calendarId ?? block.calendarId ?? null,
        calendarEventId: created.id,
      };
      createdCalendarBlocks.push({
        placement: { date: block.date, start: block.start, end: block.end, calendarId: block.calendarId },
        calendarId: updatedBlocks[i].calendarId,
        blockId: block.id,
        title: block.title,
        calendarEventId: created.id,
      });
      succeeded.push({
        kind: "calendar",
        id: block.id,
        title: block.title,
        ok: true,
        detail: `${formatShortDate(block.date)} · ${block.start}–${block.end}`,
        calendarEventId: created.id,
      });
    } catch (err) {
      failed.push({
        kind: "calendar",
        id: block.id,
        title: block.title,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // 4. Persist confirmed week.json when all external Todoist + Calendar actions succeeded.
  if (failed.length === 0) {
    const nextWeek = buildConfirmedWeekCandidate({
      week,
      directionDraft,
      focusBlocks: updatedBlocks,
      events,
      weekOffset,
      includeWeekend,
      nowIso,
    });
    const serialized = `${JSON.stringify(nextWeek, null, 2)}\n`;
    if (!parseWeek(serialized)) {
      failed.push({
        kind: "week",
        id: "week.json",
        title: "week.json",
        ok: false,
        error: "Final week.json failed schema validation.",
      });
    } else {
      try {
        const nextMtime = await writeConfigFile("week.json", serialized, weekMtime);
        succeeded.push({
          kind: "week",
          id: "week.json",
          title: "week.json",
          ok: true,
          detail: "Marked confirmed",
        });
        return {
          status: "confirmed",
          succeeded,
          failed: [],
          createdCalendarBlocks,
          updatedWeek: nextWeek,
          updatedMtime: nextMtime,
          remainingState: {
            suggestionReceipts,
            focusBlocks: updatedBlocks,
            stagedDueDates: remainingDueDates,
            stagedDecisions: remainingDecisions,
            taskFocusBlockIds: {},
          },
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        failed.push({
          kind: "week",
          id: "week.json",
          title: "week.json",
          ok: false,
          error: msg === "conflict" ? "week.json changed on disk since load; reload before confirming." : msg,
        });
      }
    }
  }

  return {
    status: "partial",
    succeeded,
    failed,
    createdCalendarBlocks,
    remainingState: {
      suggestionReceipts,
      focusBlocks: updatedBlocks,
      stagedDueDates: remainingDueDates,
      stagedDecisions: remainingDecisions,
      taskFocusBlockIds: remainingTaskLinks,
    },
  };
}

/** 1-click undo cleanup of Calendar blocks created during sync runs via `calendar_delete_event`. */
export async function undoCreatedCalendarBlocks(created: CreatedBlockRef[]): Promise<UndoReport> {
  const deletedBlockIds: string[] = [];
  const failed: UndoReport["failed"] = [];
  for (const ref of created) {
    try {
      await deleteCalendarEvent(ref.calendarEventId);
      deletedBlockIds.push(ref.blockId);
    } catch (err) {
      failed.push({
        ...ref,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  return { deletedBlockIds, failed };
}
