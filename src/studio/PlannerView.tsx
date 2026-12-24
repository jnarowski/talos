import { invoke } from "@tauri-apps/api/core";
import {
  AlertTriangle,
  ArrowUpRight,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  GripVertical,
  LoaderCircle,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Undo2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { AssistantChat } from "../ai/AssistantChat";
import { type AssistantMessage, messageText } from "../ai/transport";
import { type CalEvent, fetchCalendars } from "../widgets/calendar";
import { isoDay } from "../widgets/todoist";
import { type WeekData, type WeekFocusBlock, resolveWorkHours } from "../widgets/week";
import {
  type BucketTask,
  type CreatedBlockRef,
  type StagedDecisionAction,
  type StagedPlanState,
  type SyncReport,
  TASK_BUCKETS,
  type TaskBucket,
  type TodoistWorkspace,
  applyPlanPatch,
  buildPlanningContext,
  clampSlotEnd,
  computeWeekCapacity,
  countStagedChanges,
  createInitialStagedState,
  emptyBuckets,
  eventLocalDay,
  eventLocalMinutes,
  extractPlanPatches,
  filterPlanFeeds,
  formatAssistantReplyText,
  formatHourLabel,
  formatShutdownLabel,
  formatWeekRange,
  formatWorkHoursBadge,
  getWeekDays,
  loadTodoistBuckets,
  loadTwoWeekEvents,
  matchGoalSection,
  minutesToTime,
  parseTimeMinutes,
  resolveLiveDirection,
  syncLockedWeek,
  undoCreatedCalendarBlocks,
  weeklyPlanThreadId,
} from "./plannerUtils";
import { type DirectionDraftState, addDaysIso, formatShortDate } from "./recapUtils";

const HOUR_HEIGHT_PX = 64;
const DEFAULT_BLOCK_MINUTES = 60;
const DRAG_MIME = "application/x-talos-task";

const plainButton =
  "cursor-pointer appearance-none border-0 bg-transparent p-0 text-left [font-family:inherit]";

const STARTER_PROMPTS = [
  "Protect two 90-minute morning focus blocks for my top priorities.",
  "Slot overdue and inbox tasks into open pockets this week.",
  "Check next week's meetings and propose a balanced focus plan.",
];

const openExternal = (url: string) => {
  void invoke("open_external", { url }).catch(() => {});
};

function priorityDotClass(priority: number): string {
  if (priority >= 4) return "bg-[#e5674e]";
  if (priority === 3) return "bg-[#e6b566]";
  if (priority === 2) return "bg-[#6ba3d6]";
  return "bg-[#eeece6]/30";
}

function formatEventTimeShort(startMs: number, endMs: number): string {
  return `${minutesToTime(eventLocalMinutes(startMs))}–${minutesToTime(eventLocalMinutes(endMs))}`;
}

export type PlannerViewProps = {
  week: WeekData;
  weekMtime?: number;
  directionDraft?: DirectionDraftState | null;
  personalHidden?: boolean;
  initialWeekOffset?: 0 | 1;
  weekOffset?: 0 | 1;
  onWeekOffsetChange?: (next: 0 | 1) => void;
  staged?: StagedPlanState;
  onStagedChange?: (next: StagedPlanState) => void;
  onOpenRecap: () => void;
  onWeekSaved?: (nextWeek: WeekData, nextMtime: number) => void;
};

type DropTarget =
  | { kind: "day-strip"; day: string }
  | { kind: "time-slot"; day: string; start: string; end: string };

export default function PlannerView({
  week,
  weekMtime,
  directionDraft,
  personalHidden = false,
  initialWeekOffset = 0,
  weekOffset: controlledWeekOffset,
  onWeekOffsetChange,
  staged: controlledStaged,
  onStagedChange,
  onOpenRecap,
  onWeekSaved,
}: PlannerViewProps) {
  const workHours = useMemo(() => resolveWorkHours(week.workHours), [week.workHours]);
  const [uncontrolledWeekOffset, setUncontrolledWeekOffset] = useState<0 | 1>(initialWeekOffset);
  const weekOffset = controlledWeekOffset ?? uncontrolledWeekOffset;
  const setWeekOffset = useCallback(
    (next: 0 | 1) => {
      if (onWeekOffsetChange) onWeekOffsetChange(next);
      else setUncontrolledWeekOffset(next);
    },
    [onWeekOffsetChange],
  );
  const [includeWeekend, setIncludeWeekend] = useState<boolean>(workHours.includeWeekend);
  const [activeBucket, setActiveBucket] = useState<TaskBucket>("overdue");
  const [autoFileGoals, setAutoFileGoals] = useState<boolean>(true);

  const [workspace, setWorkspace] = useState<TodoistWorkspace>(() => ({
    buckets: emptyBuckets(),
    projects: [],
    sections: [],
    quarterlyFocusProjectId: null,
    inboxProjectId: null,
    agentProjectId: null,
    errors: [],
  }));
  const [loadingTasks, setLoadingTasks] = useState<boolean>(true);
  const [events, setEvents] = useState<CalEvent[]>([]);
  const [defaultCalendarId, setDefaultCalendarId] = useState<string | null>(null);

  const [uncontrolledStaged, setUncontrolledStaged] = useState<StagedPlanState>(() =>
    createInitialStagedState(week),
  );
  const staged = controlledStaged ?? uncontrolledStaged;
  const stagedRef = useRef<StagedPlanState>(staged);
  stagedRef.current = staged;
  const setStaged = useCallback(
    (nextOrUpdater: StagedPlanState | ((prev: StagedPlanState) => StagedPlanState)) => {
      const next =
        typeof nextOrUpdater === "function" ? nextOrUpdater(stagedRef.current) : nextOrUpdater;
      stagedRef.current = next;
      if (onStagedChange) onStagedChange(next);
      else setUncontrolledStaged(next);
    },
    [onStagedChange],
  );
  const [draggingTask, setDraggingTask] = useState<BucketTask | null>(null);
  const draggingTaskRef = useRef<BucketTask | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);

  // Click/keyboard fallback scheduling state
  const [schedulingTaskId, setSchedulingTaskId] = useState<string | null>(null);
  const [pickerDay, setPickerDay] = useState<string>("");
  const [pickerSlot, setPickerSlot] = useState<string>("strip");

  // AI patch undo + quick prompts
  const [lastPatchBanner, setLastPatchBanner] = useState<{ summary: string; previous: StagedPlanState } | null>(null);
  const [quickPrompt, setQuickPrompt] = useState<{ id: number; text: string } | null>(null);

  // Lock Week & Sync state
  const [syncing, setSyncing] = useState(false);
  const [syncReport, setSyncReport] = useState<SyncReport | null>(null);
  const [undoingCalendar, setUndoingCalendar] = useState(false);
  const [undoMessage, setUndoMessage] = useState<string | null>(null);
  const [localMtime, setLocalMtime] = useState<number | undefined>(weekMtime);

  useEffect(() => {
    setLocalMtime(weekMtime);
  }, [weekMtime]);

  useEffect(() => {
    setIncludeWeekend(workHours.includeWeekend);
  }, [workHours.includeWeekend]);

  // Reset staged focus blocks if the week period itself changes.
  const periodStartRef = useRef(week.period.start);
  useEffect(() => {
    if (periodStartRef.current !== week.period.start) {
      periodStartRef.current = week.period.start;
      setStaged(createInitialStagedState(week));
      setSyncReport(null);
      setUndoMessage(null);
    }
  }, [week]);

  const reloadExternalData = useCallback(async () => {
    setLoadingTasks(true);
    const [ws, calEvents, cals] = await Promise.all([
      loadTodoistBuckets(),
      loadTwoWeekEvents(week.period.start).catch(() => [] as CalEvent[]),
      fetchCalendars().catch(() => []),
    ]);
    setWorkspace(ws);
    setEvents(Array.isArray(calEvents) ? calEvents : []);
    setDefaultCalendarId(Array.isArray(cals) ? cals[0]?.id ?? null : null);
    setLoadingTasks(false);
  }, [week.period.start]);

  useEffect(() => {
    void reloadExternalData();
  }, [reloadExternalData]);

  const days = useMemo(
    () => getWeekDays(week.period.start, weekOffset, includeWeekend),
    [week.period.start, weekOffset, includeWeekend],
  );
  const nextWeekStart = useMemo(() => addDaysIso(week.period.start, 7), [week.period.start]);
  const todayIso = useMemo(() => isoDay(new Date()), []);

  const hours = useMemo(() => {
    const list: number[] = [];
    for (let h = workHours.start; h < workHours.end; h++) list.push(h);
    return list;
  }, [workHours.start, workHours.end]);

  // All tasks indexed by id across all 6 buckets for O(1) drag/patch lookup.
  const taskCatalog = useMemo(() => {
    const map = new Map<string, BucketTask>();
    for (const meta of TASK_BUCKETS) {
      for (const item of workspace.buckets[meta.id]) {
        if (!map.has(item.id)) map.set(item.id, item);
      }
    }
    return map;
  }, [workspace.buckets]);

  const goalsList = useMemo(
    () => (week.goals ?? week.effortByWeek ?? []).map((g) => ({ id: g.id, title: g.title })),
    [week.goals, week.effortByWeek],
  );

  const liveDirection = useMemo(
    () => resolveLiveDirection(week, directionDraft),
    [week, directionDraft],
  );

  const planFeeds = useMemo(() => filterPlanFeeds(week.feeds), [week.feeds]);

  const capacity = useMemo(
    () => computeWeekCapacity({ ...workHours, includeWeekend }, days, events, staged.focusBlocks),
    [workHours, includeWeekend, days, events, staged.focusBlocks],
  );

  const stagedCount = useMemo(() => countStagedChanges(week, staged), [week, staged]);

  const planningContext = useMemo(
    () =>
      buildPlanningContext({
        week,
        directionDraft,
        personalHidden,
        activeWeekOffset: weekOffset,
        includeWeekend,
        workspace,
        events,
        staged,
      }),
    [week, directionDraft, personalHidden, weekOffset, includeWeekend, workspace, events, staged],
  );

  const threadId = useMemo(() => weeklyPlanThreadId(week), [week]);

  // Tasks appearing in each day's `Tasks` strip (existing due tasks + staged due tasks, excluding dismissed/deferred elsewhere).
  const dayTasksMap = useMemo(() => {
    const byDay = new Map<string, Array<{ id: string; title: string; staged: boolean; priority: number }>>();
    for (const d of days) byDay.set(d.iso, []);

    const seen = new Set<string>();
    // Staged due dates take precedence.
    for (const entry of Object.values(staged.stagedDueDates)) {
      const decision = staged.stagedDecisions[entry.taskId];
      if (decision?.action === "dismiss") continue;
      seen.add(entry.taskId);
      const list = byDay.get(entry.day);
      if (list) {
        list.push({ id: entry.taskId, title: entry.title, staged: true, priority: entry.task.priority });
      }
    }

    // Existing non-suggested, non-agent Todoist tasks with due dates in this week.
    for (const bucketId of ["overdue", "inbox", "goals", "backlog"] as TaskBucket[]) {
      for (const item of workspace.buckets[bucketId]) {
        if (seen.has(item.id)) continue;
        const decision = staged.stagedDecisions[item.id];
        if (decision?.action === "dismiss") continue;
        const effectiveDay = decision?.action === "later" && decision.deferDate ? decision.deferDate : item.dueDay;
        if (!effectiveDay) continue;
        const list = byDay.get(effectiveDay);
        if (list) {
          seen.add(item.id);
          list.push({
            id: item.id,
            title: item.title,
            staged: Boolean(decision?.action === "later"),
            priority: item.task.priority,
          });
        }
      }
    }

    return byDay;
  }, [days, staged.stagedDueDates, staged.stagedDecisions, workspace.buckets]);

  // Stage due date onto a day's Tasks strip.
  const stageTaskToDay = useCallback((item: BucketTask, dayIso: string) => {
    setStaged((prev) => {
      const nextDecisions = { ...prev.stagedDecisions };
      if (nextDecisions[item.id]?.action === "dismiss" || nextDecisions[item.id]?.action === "later") {
        delete nextDecisions[item.id];
      }
      return {
        ...prev,
        stagedDecisions: nextDecisions,
        stagedDueDates: {
          ...prev.stagedDueDates,
          [item.id]: {
            taskId: item.id,
            title: item.title,
            task: item.task,
            day: dayIso,
            bucket: item.bucket,
          },
        },
      };
    });
  }, []);

  // Stage BOTH a proposed brass Focus Block + the task's due date onto a time slot.
  const stageTaskToSlot = useCallback(
    (item: BucketTask, dayIso: string, startTime: string, endTime?: string) => {
      const startMin = parseTimeMinutes(startTime);
      const resolvedEnd = endTime ?? clampSlotEnd(startMin, DEFAULT_BLOCK_MINUTES, workHours.end);
      setStaged((prev) => {
        const nextDecisions = { ...prev.stagedDecisions };
        if (nextDecisions[item.id]?.action === "dismiss" || nextDecisions[item.id]?.action === "later") {
          delete nextDecisions[item.id];
        }
        const blockId = `fb-stage-${item.id}-${dayIso}-${startTime.replace(":", "")}`;
        const taskBlockPrefix = `fb-stage-${item.id}-`;
        const block: WeekFocusBlock = {
          id: blockId,
          title: item.title,
          date: dayIso,
          start: startTime,
          end: resolvedEnd,
          goalId: null,
          priorityId: null,
          calendarId: defaultCalendarId,
          calendarEventId: null,
          notes: `Scheduled from Todoist (${item.bucket})`,
        };
        const focusBlocks = [
          ...prev.focusBlocks.filter((b) => !(b.id.startsWith(taskBlockPrefix) && !b.calendarEventId)),
          block,
        ];

        return {
          focusBlocks,
          stagedDecisions: nextDecisions,
          stagedDueDates: {
            ...prev.stagedDueDates,
            [item.id]: {
              taskId: item.id,
              title: item.title,
              task: item.task,
              day: dayIso,
              bucket: item.bucket,
            },
          },
        };
      });
    },
    [workHours.end, defaultCalendarId],
  );

  // Stage inline Later / Accept / Dismiss decision on a task.
  const stageDecision = useCallback(
    (item: BucketTask, action: StagedDecisionAction) => {
      const goalMatch =
        action === "accept" && autoFileGoals
          ? matchGoalSection(
              `${item.title} ${item.pending?.context ?? ""}`,
              goalsList,
              workspace.sections,
              workspace.quarterlyFocusProjectId,
            )
          : null;

      setStaged((prev) => {
        const nextDue = { ...prev.stagedDueDates };
        if (action === "dismiss") delete nextDue[item.id];
        return {
          ...prev,
          stagedDueDates: nextDue,
          stagedDecisions: {
            ...prev.stagedDecisions,
            [item.id]: {
              taskId: item.id,
              title: item.title,
              bucket: item.bucket,
              action,
              task: item.task,
              pending: item.pending,
              deferDate: action === "later" ? nextWeekStart : undefined,
              targetGoalId: goalMatch?.goalId ?? null,
              targetGoalTitle: goalMatch?.goalTitle ?? null,
              targetProjectId: goalMatch?.projectId ?? null,
              targetSectionId: goalMatch?.sectionId ?? null,
            },
          },
        };
      });
    },
    [autoFileGoals, goalsList, workspace.sections, workspace.quarterlyFocusProjectId, nextWeekStart],
  );

  const unstageTask = useCallback((taskId: string) => {
    setStaged((prev) => {
      const nextDue = { ...prev.stagedDueDates };
      const nextDec = { ...prev.stagedDecisions };
      delete nextDue[taskId];
      delete nextDec[taskId];
      return { ...prev, stagedDueDates: nextDue, stagedDecisions: nextDec };
    });
  }, []);

  const removeFocusBlock = useCallback((blockId: string) => {
    setStaged((prev) => ({
      ...prev,
      focusBlocks: prev.focusBlocks.filter((b) => b.id !== blockId),
    }));
  }, []);

  // Drag-and-drop helpers supporting both DataTransfer payloads and React ref fallback.
  const resolveDraggedTask = useCallback(
    (e: React.DragEvent): BucketTask | null => {
      const dt = e.dataTransfer;
      if (dt) {
        const raw = dt.getData(DRAG_MIME);
        if (raw) {
          try {
            const parsed = JSON.parse(raw) as { taskId?: string };
            if (parsed.taskId && taskCatalog.has(parsed.taskId)) {
              return taskCatalog.get(parsed.taskId)!;
            }
          } catch {
            // fall through
          }
        }
        const plain = dt.getData("text/plain");
        if (plain && taskCatalog.has(plain)) {
          return taskCatalog.get(plain)!;
        }
      }
      return draggingTaskRef.current;
    },
    [taskCatalog],
  );

  const handleTaskDragStart = (e: React.DragEvent, item: BucketTask) => {
    draggingTaskRef.current = item;
    setDraggingTask(item);
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = "copyMove";
      e.dataTransfer.setData(DRAG_MIME, JSON.stringify({ taskId: item.id, bucket: item.bucket }));
      e.dataTransfer.setData("text/plain", item.id);
    }
  };

  const handleTaskDragEnd = () => {
    draggingTaskRef.current = null;
    setDraggingTask(null);
    setDropTarget(null);
  };

  const handleDayStripDrop = (e: React.DragEvent, dayIso: string) => {
    e.preventDefault();
    const item = resolveDraggedTask(e);
    setDropTarget(null);
    draggingTaskRef.current = null;
    setDraggingTask(null);
    if (item) stageTaskToDay(item, dayIso);
  };

  const handleTimeSlotDrop = (e: React.DragEvent, dayIso: string, start: string, end: string) => {
    e.preventDefault();
    const item = resolveDraggedTask(e);
    setDropTarget(null);
    draggingTaskRef.current = null;
    setDraggingTask(null);
    if (item) stageTaskToSlot(item, dayIso, start, end);
  };

  // Click/keyboard fallback scheduler
  const openSchedulePicker = (item: BucketTask) => {
    if (schedulingTaskId === item.id) {
      setSchedulingTaskId(null);
      return;
    }
    setSchedulingTaskId(item.id);
    setPickerDay(days[0]?.iso ?? week.period.start);
    setPickerSlot("strip");
  };

  const confirmSchedulePicker = (item: BucketTask) => {
    const targetDay = pickerDay || days[0]?.iso || week.period.start;
    if (pickerSlot === "strip") {
      stageTaskToDay(item, targetDay);
    } else {
      stageTaskToSlot(item, targetDay, pickerSlot);
    }
    setSchedulingTaskId(null);
  };

  // Apply structured plan-patch from Claude reply live to staged UI state (never mutating external services).
  const handleAssistantReply = useCallback(
    (msg: AssistantMessage) => {
      const text = messageText(msg);
      const patches = extractPlanPatches(text);
      if (patches.length === 0) return;
      setStaged((prev) => {
        let current = prev;
        let totalApplied = 0;
        const summaries: string[] = [];
        for (const patch of patches) {
          const applied = applyPlanPatch(current, patch, taskCatalog, {
            nextWeekStart,
            goals: goalsList,
            sections: workspace.sections,
            quarterlyFocusProjectId: workspace.quarterlyFocusProjectId,
            autoFileGoals,
          });
          current = applied.next;
          totalApplied += applied.appliedCount;
          if (applied.appliedCount > 0) summaries.push(applied.summary);
        }
        if (totalApplied > 0) {
          setLastPatchBanner({
            summary: summaries.join(" · "),
            previous: prev,
          });
        }
        return current;
      });
    },
    [taskCatalog, nextWeekStart, goalsList, workspace.sections, workspace.quarterlyFocusProjectId, autoFileGoals],
  );

  // Lock Week & Sync ✓
  const handleLockAndSync = async () => {
    if (syncing) return;
    setSyncing(true);
    setUndoMessage(null);
    try {
      const report = await syncLockedWeek({
        week,
        weekMtime: localMtime,
        directionDraft,
        staged,
        events,
        defaultCalendarId,
        inboxProjectId: workspace.inboxProjectId,
      });
      setSyncReport(report);
      setStaged(report.remainingState);
      if (report.updatedWeek && typeof report.updatedMtime === "number") {
        setLocalMtime(report.updatedMtime);
        onWeekSaved?.(report.updatedWeek, report.updatedMtime);
      }
      if (report.status === "confirmed") {
        void reloadExternalData();
      }
    } finally {
      setSyncing(false);
    }
  };

  // 1-click Undo of created Calendar blocks via `calendar_delete_event`
  const handleUndoCalendarBlocks = async (created: CreatedBlockRef[]) => {
    if (undoingCalendar || created.length === 0) return;
    setUndoingCalendar(true);
    try {
      const res = await undoCreatedCalendarBlocks(created);
      const deletedSet = new Set(res.deletedBlockIds);
      if (deletedSet.size > 0) {
        setStaged((prev) => ({
          ...prev,
          focusBlocks: prev.focusBlocks.map((b) =>
            deletedSet.has(b.id) ? { ...b, calendarEventId: null } : b,
          ),
        }));
      }
      setSyncReport((prev) =>
        prev
          ? {
              ...prev,
              createdCalendarBlocks: prev.createdCalendarBlocks.filter((c) => !deletedSet.has(c.blockId)),
            }
          : null,
      );
      if (res.failed.length === 0) {
        setUndoMessage(
          `Removed ${res.deletedBlockIds.length} created calendar ${res.deletedBlockIds.length === 1 ? "block" : "blocks"}.`,
        );
      } else {
        setUndoMessage(
          `Removed ${res.deletedBlockIds.length}, failed to remove ${res.failed.length}: ${res.failed.map((f) => `${f.title} (${f.error})`).join(", ")}`,
        );
      }
    } finally {
      setUndoingCalendar(false);
    }
  };

  const activeItems = workspace.buckets[activeBucket];
  const activeMeta = TASK_BUCKETS.find((b) => b.id === activeBucket) ?? TASK_BUCKETS[0];

  const primaryPriorityText =
    liveDirection.priorities.length > 0
      ? liveDirection.priorities.map((p) => p.title).join(" · ")
      : "No priorities chosen yet";

  const dayGridCols = includeWeekend ? "grid-cols-7" : "grid-cols-5";
  const workStartMin = workHours.start * 60;
  const workEndMin = workHours.end * 60;
  const totalGridHeight = Math.max(1, hours.length) * HOUR_HEIGHT_PX;

  return (
    <div className="planner-root flex h-full min-h-0 w-full overflow-hidden bg-[#111110] text-[#eeece6]">
      {/* LEFT RAIL (300px): Pure Filterable Todoist Tasks */}
      <aside
        aria-label="Todoist Tasks"
        className="planner-task-rail flex w-[300px] shrink-0 flex-col border-0 border-r border-solid border-white/[0.065] bg-[#141311]"
      >
        <div className="flex items-center justify-between gap-2 border-0 border-b border-solid border-white/[0.065] px-4 py-3">
          <div className="min-w-0">
            <div className="text-[11px] font-medium tracking-[0.14em] text-[#c9a45c]/85 uppercase">
              Todoist Tasks
            </div>
            <div className="mt-0.5 text-[11px] text-[#eeece6]/45">
              Drag onto calendar or use Schedule
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setAutoFileGoals((v) => !v)}
              aria-pressed={autoFileGoals}
              title="Auto-file accepted suggestions and agent proposals into matching Quarterly Focus goal sections"
              className={cn(
                plainButton,
                "planner-autofile-toggle rounded-md border border-solid px-2 py-1 text-[10.5px] transition-colors",
                autoFileGoals
                  ? "border-[#c9a45c]/45 bg-[#c9a45c]/12 text-[#e6cca0]"
                  : "border-white/[0.08] bg-transparent text-[#eeece6]/45 hover:text-[#eeece6]/75",
              )}
            >
              Auto-file
            </button>
            <Button
              variant="ghost"
              size="icon-xs"
              className="cursor-pointer appearance-none border-0 bg-transparent text-[#eeece6]/50 hover:bg-white/[0.06] hover:text-[#eeece6]"
              onClick={() => void reloadExternalData()}
              aria-label="Refresh Todoist tasks"
              title="Refresh Todoist tasks"
            >
              <RefreshCw className={cn("size-3.5", loadingTasks && "animate-spin")} />
            </Button>
          </div>
        </div>

        {/* 6 Distinct Todoist Bucket Filters */}
        <div
          role="tablist"
          aria-label="Todoist task views"
          className="planner-filter-switcher grid grid-cols-3 gap-1 border-0 border-b border-solid border-white/[0.065] bg-[#12110f] p-2"
        >
          {TASK_BUCKETS.map((b) => {
            const selected = activeBucket === b.id;
            const count = workspace.buckets[b.id].length;
            return (
              <button
                key={b.id}
                type="button"
                role="tab"
                data-bucket={b.id}
                aria-selected={selected}
                onClick={() => {
                  setActiveBucket(b.id);
                  setSchedulingTaskId(null);
                }}
                className={cn(
                  plainButton,
                  "planner-bucket-tab flex items-center justify-between gap-1 rounded-md border border-solid px-2 py-1.5 text-[11.5px] transition-colors",
                  selected
                    ? "border-[#c9a45c]/45 bg-[#1c1a16] font-medium text-[#f4f2ec]"
                    : "border-transparent bg-transparent text-[#eeece6]/55 hover:bg-white/[0.04] hover:text-[#eeece6]/85",
                )}
              >
                <span className="truncate" title={b.label}>
                  {b.label}
                </span>
                <span
                  className={cn(
                    "shrink-0 rounded-full px-1.5 py-0.5 text-[10px] tabular-nums",
                    selected ? "bg-[#c9a45c]/20 text-[#e6cca0]" : "bg-white/[0.06] text-[#eeece6]/48",
                  )}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Active Bucket Context Line */}
        <div className="flex items-center justify-between border-0 border-b border-solid border-white/[0.05] px-4 py-1.5 text-[11px] text-[#eeece6]/45">
          <span>
            {activeBucket === "suggested"
              ? "Personal suggestions (@suggested)"
              : activeBucket === "agent"
                ? "Agent Ready queue (distinct from Suggested)"
                : activeBucket === "goals"
                  ? "Quarterly Focus sections"
                  : activeMeta.label}
          </span>
          <span className="tabular-nums">{activeItems.length}</span>
        </div>

        {/* Scrollable Task Cards */}
        <div className="planner-task-list min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
          {loadingTasks && activeItems.length === 0 ? (
            <div className="px-2 py-6 text-center text-[12px] text-[#eeece6]/45">Loading Todoist tasks…</div>
          ) : activeItems.length === 0 ? (
            <div className="rounded-lg border border-dashed border-white/[0.08] px-3 py-6 text-center text-[12px] text-[#eeece6]/45">
              {activeMeta.emptyHint}
            </div>
          ) : (
            activeItems.map((item) => {
              const stagedDue = staged.stagedDueDates[item.id];
              const stagedDec = staged.stagedDecisions[item.id];
              const isDismissed = stagedDec?.action === "dismiss";
              const isScheduling = schedulingTaskId === item.id;

              return (
                <article
                  key={`${item.bucket}-${item.id}`}
                  data-task-id={item.id}
                  data-task-bucket={item.bucket}
                  draggable={!isDismissed}
                  onDragStart={(e) => handleTaskDragStart(e, item)}
                  onDragEnd={handleTaskDragEnd}
                  className={cn(
                    "planner-task-card group rounded-lg border border-solid bg-[#171614] p-2.5 transition-colors",
                    isDismissed
                      ? "border-white/[0.04] opacity-55"
                      : draggingTask?.id === item.id
                        ? "border-[#c9a45c]/70 bg-[#1e1b15]"
                        : stagedDue || stagedDec
                          ? "border-[#c9a45c]/35 bg-[#191713]"
                          : "border-white/[0.065] hover:border-white/[0.14]",
                  )}
                >
                  <div className="flex items-start gap-2">
                    <span
                      className="mt-0.5 shrink-0 cursor-grab text-[#eeece6]/28 group-hover:text-[#eeece6]/55"
                      aria-hidden="true"
                    >
                      <GripVertical className="size-3.5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start gap-1.5">
                        <span
                          className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", priorityDotClass(item.task.priority))}
                          aria-hidden="true"
                        />
                        <div
                          className={cn(
                            "text-[12.5px] leading-snug text-[#f2f0ea]",
                            isDismissed && "line-through text-[#eeece6]/45",
                          )}
                        >
                          {item.title}
                        </div>
                      </div>

                      {/* Metadata row */}
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[#eeece6]/45">
                        {item.bucket === "suggested" && item.pending && (
                          <span className="inline-flex items-center gap-1 text-[#c9a45c]/80">
                            {item.pending.url ? (
                              <button
                                type="button"
                                className={cn(plainButton, "inline-flex items-center gap-1 text-[11px] text-[#c9a45c]/85 hover:underline")}
                                onClick={() => openExternal(item.pending!.url!)}
                              >
                                <span>From {item.pending.meeting}</span>
                                <ExternalLink className="size-2.5" />
                              </button>
                            ) : (
                              <span>From {item.pending.meeting}</span>
                            )}
                          </span>
                        )}
                        {item.bucket === "agent" && (
                          <span className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[10px] text-[#eeece6]/65">
                            Agent · Ready
                          </span>
                        )}
                        {item.sectionName && (
                          <span className="rounded bg-[#c9a45c]/12 px-1.5 py-0.5 text-[10px] text-[#e6cca0]">
                            {item.sectionName}
                          </span>
                        )}
                        {item.dueDay && (
                          <span
                            className={cn(
                              "tabular-nums",
                              item.bucket === "overdue" ? "text-[#e5674e]/90" : "text-[#eeece6]/48",
                            )}
                          >
                            Due {formatShortDate(item.dueDay)}
                          </span>
                        )}
                      </div>

                      {item.bucket === "suggested" && item.pending?.context && (
                        <p className="m-0 mt-1 line-clamp-2 text-[11px] leading-relaxed text-[#eeece6]/52">
                          {item.pending.context}
                        </p>
                      )}

                      {/* Staged status pill */}
                      {(stagedDue || stagedDec) && (
                        <div className="mt-2 flex items-center justify-between gap-1 rounded bg-[#c9a45c]/12 px-2 py-1 text-[10.5px] text-[#ebd2a4]">
                          <span className="truncate">
                            {stagedDec?.action === "accept"
                              ? stagedDec.targetGoalTitle
                                ? `Accepted → ${stagedDec.targetGoalTitle}`
                                : "Accepted"
                              : stagedDec?.action === "dismiss"
                                ? "Staged: Dismiss"
                                : stagedDec?.action === "later"
                                  ? `Later · ${formatShortDate(stagedDec.deferDate ?? nextWeekStart)}`
                                  : stagedDue
                                    ? `Scheduled · ${formatShortDate(stagedDue.day)}`
                                    : ""}
                            {stagedDec?.action === "accept" && stagedDue
                              ? ` · ${formatShortDate(stagedDue.day)}`
                              : ""}
                          </span>
                          <button
                            type="button"
                            className={cn(plainButton, "shrink-0 text-[10px] text-[#eeece6]/65 hover:text-[#f4f2ec]")}
                            onClick={() => unstageTask(item.id)}
                          >
                            Undo
                          </button>
                        </div>
                      )}

                      {/* Inline actions: Accept / Later / Dismiss + click/keyboard Schedule */}
                      <div className="mt-2 flex flex-wrap items-center gap-1">
                        {(item.bucket === "suggested" || item.bucket === "agent") && (
                          <button
                            type="button"
                            onClick={() => stageDecision(item, "accept")}
                            className={cn(
                              plainButton,
                              "planner-action-accept rounded border border-solid px-1.5 py-0.5 text-[10.5px] transition-colors",
                              stagedDec?.action === "accept"
                                ? "border-[#c9a45c]/65 bg-[#c9a45c]/20 text-[#f3dfb6]"
                                : "border-[#c9a45c]/30 bg-[#c9a45c]/10 text-[#e6cca0] hover:bg-[#c9a45c]/20",
                            )}
                          >
                            Accept
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openSchedulePicker(item)}
                          aria-expanded={isScheduling}
                          className={cn(
                            plainButton,
                            "planner-action-schedule rounded border border-solid border-white/[0.09] px-1.5 py-0.5 text-[10.5px] text-[#eeece6]/72 transition-colors hover:border-[#c9a45c]/45 hover:text-[#f4f2ec]",
                            isScheduling && "border-[#c9a45c]/60 bg-[#c9a45c]/15 text-[#f3dfb6]",
                          )}
                        >
                          Schedule
                        </button>
                        <button
                          type="button"
                          onClick={() => stageDecision(item, "later")}
                          className={cn(
                            plainButton,
                            "planner-action-later rounded border border-solid px-1.5 py-0.5 text-[10.5px] transition-colors",
                            stagedDec?.action === "later"
                              ? "border-white/[0.22] bg-white/[0.10] text-[#f4f2ec]"
                              : "border-white/[0.08] text-[#eeece6]/58 hover:bg-white/[0.05] hover:text-[#eeece6]/85",
                          )}
                        >
                          Later
                        </button>
                        <button
                          type="button"
                          onClick={() => stageDecision(item, "dismiss")}
                          className={cn(
                            plainButton,
                            "planner-action-dismiss rounded border border-solid px-1.5 py-0.5 text-[10.5px] transition-colors",
                            stagedDec?.action === "dismiss"
                              ? "border-[#e5674e]/45 bg-[#e5674e]/15 text-[#f3a08f]"
                              : "border-white/[0.08] text-[#eeece6]/48 hover:border-[#e5674e]/35 hover:text-[#f3a08f]",
                          )}
                        >
                          Dismiss
                        </button>
                      </div>

                      {/* Click / Keyboard Fallback Scheduler */}
                      {isScheduling && (
                        <div
                          className="planner-schedule-picker mt-2 space-y-2 rounded-md border border-solid border-[#c9a45c]/35 bg-[#12110f] p-2"
                          onKeyDown={(e) => {
                            if (e.key === "Escape") {
                              e.stopPropagation();
                              setSchedulingTaskId(null);
                            }
                          }}
                        >
                          <div className="flex items-center justify-between text-[10.5px] text-[#eeece6]/58">
                            <span>Schedule to {weekOffset === 0 ? "This Week" : "Next Week"}</span>
                            <button
                              type="button"
                              className={cn(plainButton, "text-[#eeece6]/45 hover:text-[#eeece6]")}
                              onClick={() => setSchedulingTaskId(null)}
                              aria-label="Close scheduler"
                            >
                              <X className="size-3" />
                            </button>
                          </div>
                          <div className="grid grid-cols-2 gap-1.5">
                            <label className="flex flex-col gap-0.5 text-[10px] text-[#eeece6]/48">
                              Day
                              <select
                                aria-label="Schedule day"
                                value={pickerDay}
                                onChange={(e) => setPickerDay(e.target.value)}
                                className="rounded border border-solid border-white/[0.12] bg-[#1a1916] px-1.5 py-1 text-[11px] text-[#eeece6]"
                              >
                                {days.map((d) => (
                                  <option key={d.iso} value={d.iso}>
                                    {d.weekday} {d.shortDate}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label className="flex flex-col gap-0.5 text-[10px] text-[#eeece6]/48">
                              Placement
                              <select
                                aria-label="Schedule placement"
                                value={pickerSlot}
                                onChange={(e) => setPickerSlot(e.target.value)}
                                className="rounded border border-solid border-white/[0.12] bg-[#1a1916] px-1.5 py-1 text-[11px] text-[#eeece6]"
                              >
                                <option value="strip">Tasks strip (due date)</option>
                                {hours.map((h) => {
                                  const hh = `${String(h).padStart(2, "0")}:00`;
                                  return (
                                    <option key={hh} value={hh}>
                                      Focus block · {formatHourLabel(h)}
                                    </option>
                                  );
                                })}
                              </select>
                            </label>
                          </div>
                          <div className="flex justify-end gap-1.5">
                            <button
                              type="button"
                              className={cn(
                                plainButton,
                                "rounded px-2 py-1 text-[10.5px] text-[#eeece6]/55 hover:text-[#eeece6]",
                              )}
                              onClick={() => setSchedulingTaskId(null)}
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              className={cn(
                                plainButton,
                                "planner-schedule-confirm rounded bg-[#c9a45c] px-2.5 py-1 text-[10.5px] font-medium text-[#111110] hover:bg-[#d7b46f]",
                              )}
                              onClick={() => confirmSchedulePicker(item)}
                            >
                              Stage
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </article>
              );
            })
          )}
        </div>
      </aside>

      {/* CENTER COLUMN: Quiet 1-Line Whisper + Spacious Calendar (`This Week` | `Next Week`) + Optional Plan Feeds */}
      <section
        aria-label="Weekly Planning Calendar"
        className="planner-calendar-column flex min-w-0 flex-1 flex-col overflow-hidden bg-[#111110]"
      >
        {/* Quiet 1-line Priorities + Practice whisper linking back to Recap */}
        <div className="planner-recap-whisper flex shrink-0 items-center justify-between gap-3 border-0 border-b border-solid border-white/[0.065] bg-[#151412] px-5 py-2">
          <button
            type="button"
            onClick={onOpenRecap}
            className={cn(
              plainButton,
              "planner-recap-link group flex min-w-0 flex-1 items-center gap-2 text-[12px] text-[#eeece6]/65 transition-colors hover:text-[#f4f2ec]",
            )}
            title="Edit weekly priorities and practice in Recap"
          >
            <span className="size-1.5 shrink-0 rounded-full bg-[#c9a45c]" aria-hidden="true" />
            <span className="truncate">
              <span className="text-[#c9a45c]/85">Priorities:</span>{" "}
              <span className="text-[#eeece6]/85">{primaryPriorityText}</span>
              {liveDirection.practice && (
                <>
                  <span className="mx-2 text-[#eeece6]/25">·</span>
                  <span className="text-[#eeece6]/48">Practice:</span>{" "}
                  <span className="italic text-[#eeece6]/75">{liveDirection.practice}</span>
                </>
              )}
            </span>
          </button>
          <button
            type="button"
            onClick={onOpenRecap}
            className={cn(
              plainButton,
              "inline-flex shrink-0 items-center gap-1 text-[11.5px] text-[#c9a45c]/85 hover:text-[#c9a45c]",
            )}
          >
            <span>Recap</span>
            <ArrowUpRight className="size-3" />
          </button>
        </div>

        {/* Calendar Controls Bar */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-0 border-b border-solid border-white/[0.065] px-5 py-2.5">
          <div className="flex items-center gap-3">
            <div
              role="group"
              aria-label="Week switcher"
              className="inline-flex rounded-lg border border-solid border-white/[0.07] bg-[#151412] p-0.5"
            >
              <button
                type="button"
                data-week-toggle="this"
                aria-pressed={weekOffset === 0}
                onClick={() => setWeekOffset(0)}
                className={cn(
                  plainButton,
                  "rounded-md px-3 py-1 text-[12px] transition-colors",
                  weekOffset === 0
                    ? "bg-[#22201b] font-medium text-[#f4f2ec]"
                    : "text-[#eeece6]/52 hover:text-[#eeece6]/82",
                )}
              >
                This Week
              </button>
              <button
                type="button"
                data-week-toggle="next"
                aria-pressed={weekOffset === 1}
                onClick={() => setWeekOffset(1)}
                className={cn(
                  plainButton,
                  "rounded-md px-3 py-1 text-[12px] transition-colors",
                  weekOffset === 1
                    ? "bg-[#22201b] font-medium text-[#f4f2ec]"
                    : "text-[#eeece6]/52 hover:text-[#eeece6]/82",
                )}
              >
                Next Week
              </button>
            </div>
            <span className="planner-week-range font-serif text-[15px] text-[#f3f1eb] tabular-nums">
              {formatWeekRange(days)}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-[11.5px] text-[#eeece6]/52 tabular-nums">
            <span>{formatWorkHoursBadge(workHours.start, workHours.end)}</span>
            <span className="text-[#eeece6]/25">·</span>
            <span>
              {capacity.meetingHours}h mtg · <span className="text-[#e6cca0]">{capacity.focusHours}h focus</span> ·{" "}
              {capacity.openHours}h open
            </span>
            <button
              type="button"
              onClick={() => setIncludeWeekend((v) => !v)}
              aria-pressed={includeWeekend}
              className={cn(
                plainButton,
                "planner-weekend-toggle rounded border border-solid px-2 py-0.5 text-[11px] transition-colors",
                includeWeekend
                  ? "border-[#c9a45c]/45 bg-[#c9a45c]/12 text-[#e6cca0]"
                  : "border-white/[0.08] text-[#eeece6]/48 hover:text-[#eeece6]/80",
              )}
            >
              {includeWeekend ? "Mon–Sun" : "+ Weekend"}
            </button>
          </div>
        </div>

        {/* Calendar Grid Area */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-3 pb-4">
          {/* Day Headers Row */}
          <div className="flex">
            <div className="w-12 shrink-0" />
            <div className={cn("grid min-w-0 flex-1 gap-2", dayGridCols)}>
              {days.map((d) => {
                const isToday = d.iso === todayIso;
                return (
                  <div
                    key={d.iso}
                    data-day-header={d.iso}
                    className={cn(
                      "flex items-baseline justify-between rounded-t-md px-2 py-1.5 text-[12px]",
                      isToday ? "bg-[#c9a45c]/12 text-[#f3dfb6]" : "text-[#eeece6]/72",
                    )}
                  >
                    <span className="font-medium">{d.weekday}</span>
                    <span
                      className={cn(
                        "text-[11.5px] tabular-nums",
                        isToday ? "font-semibold text-[#c9a45c]" : "text-[#eeece6]/45",
                      )}
                    >
                      {d.dayNum}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Day-Level Tasks Strip (Drop Target for staging due dates) */}
          <div className="mt-1 flex items-stretch">
            <div className="flex w-12 shrink-0 items-start pt-2 pr-2 text-right text-[10px] tracking-wider text-[#eeece6]/38 uppercase">
              Tasks
            </div>
            <div className={cn("grid min-w-0 flex-1 gap-2", dayGridCols)}>
              {days.map((d) => {
                const items = dayTasksMap.get(d.iso) ?? [];
                const isOver = dropTarget?.kind === "day-strip" && dropTarget.day === d.iso;
                return (
                  <div
                    key={d.iso}
                    data-drop-kind="day-strip"
                    data-day={d.iso}
                    aria-label={`Tasks for ${d.weekday} ${d.shortDate}`}
                    onDragOver={(e) => {
                      e.preventDefault();
                      if (dropTarget?.kind !== "day-strip" || dropTarget.day !== d.iso) {
                        setDropTarget({ kind: "day-strip", day: d.iso });
                      }
                    }}
                    onDragLeave={() => {
                      if (dropTarget?.kind === "day-strip" && dropTarget.day === d.iso) {
                        setDropTarget(null);
                      }
                    }}
                    onDrop={(e) => handleDayStripDrop(e, d.iso)}
                    className={cn(
                      "planner-day-strip min-h-[54px] space-y-1 rounded-lg border border-solid p-1.5 transition-colors",
                      isOver
                        ? "border-[#c9a45c] bg-[#c9a45c]/14"
                        : "border-white/[0.065] bg-[#151412]/90",
                    )}
                  >
                    {items.length === 0 ? (
                      <div className="flex h-full min-h-[38px] items-center justify-center text-[10.5px] text-[#eeece6]/26">
                        {draggingTask ? "Drop due date" : "—"}
                      </div>
                    ) : (
                      items.map((t) => (
                        <div
                          key={t.id}
                          data-strip-task-id={t.id}
                          className={cn(
                            "flex items-center justify-between gap-1 rounded px-1.5 py-0.5 text-[11px] leading-tight",
                            t.staged
                              ? "border border-solid border-[#c9a45c]/45 bg-[#c9a45c]/15 text-[#f4e5c7]"
                              : "bg-white/[0.05] text-[#eeece6]/82",
                          )}
                        >
                          <span className="truncate" title={t.title}>
                            {t.title}
                          </span>
                          {t.staged && (
                            <button
                              type="button"
                              onClick={() => unstageTask(t.id)}
                              aria-label={`Unstage ${t.title}`}
                              className={cn(plainButton, "shrink-0 text-[#ebd2a4]/70 hover:text-[#f4f2ec]")}
                            >
                              <X className="size-2.5" />
                            </button>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Time-Slot Grid (workHours.start .. workHours.end) */}
          <div className="mt-2.5 flex">
            {/* Hour Gutter */}
            <div className="relative w-12 shrink-0 pr-2" style={{ height: totalGridHeight }}>
              {hours.map((h, i) => (
                <div
                  key={h}
                  className="absolute right-2 text-[10.5px] text-[#eeece6]/38 tabular-nums"
                  style={{ top: i * HOUR_HEIGHT_PX - 6 }}
                >
                  {formatHourLabel(h)}
                </div>
              ))}
            </div>

            {/* Day Columns */}
            <div className={cn("grid min-w-0 flex-1 gap-2", dayGridCols)}>
              {days.map((d) => {
                const dayEvents = events.filter(
                  (ev) => !ev.allDay && eventLocalDay(ev.start) === d.iso,
                );
                const inWindowEvents = dayEvents.filter(
                  (ev) => eventLocalMinutes(ev.end) > workStartMin && eventLocalMinutes(ev.start) < workEndMin,
                );
                const afterHoursEvents = dayEvents.filter((ev) => eventLocalMinutes(ev.start) >= workEndMin);
                const dayBlocks = staged.focusBlocks.filter((fb) => fb.date === d.iso);

                return (
                  <div key={d.iso} className="min-w-0">
                    <div
                      data-day-column={d.iso}
                      className="relative overflow-hidden rounded-lg border border-solid border-white/[0.065] bg-[#141311]"
                      style={{ height: totalGridHeight }}
                    >
                      {/* Hourly Drop Slots */}
                      {hours.map((h, i) => {
                        const startStr = `${String(h).padStart(2, "0")}:00`;
                        const endStr = `${String(h + 1).padStart(2, "0")}:00`;
                        const isOver =
                          dropTarget?.kind === "time-slot" &&
                          dropTarget.day === d.iso &&
                          dropTarget.start === startStr;
                        return (
                          <div
                            key={startStr}
                            data-drop-kind="time-slot"
                            data-day={d.iso}
                            data-start={startStr}
                            data-end={endStr}
                            aria-label={`${d.weekday} ${d.shortDate} ${startStr}–${endStr}`}
                            onDragOver={(e) => {
                              e.preventDefault();
                              if (
                                dropTarget?.kind !== "time-slot" ||
                                dropTarget.day !== d.iso ||
                                dropTarget.start !== startStr
                              ) {
                                setDropTarget({ kind: "time-slot", day: d.iso, start: startStr, end: endStr });
                              }
                            }}
                            onDragLeave={() => {
                              if (
                                dropTarget?.kind === "time-slot" &&
                                dropTarget.day === d.iso &&
                                dropTarget.start === startStr
                              ) {
                                setDropTarget(null);
                              }
                            }}
                            onDrop={(e) => handleTimeSlotDrop(e, d.iso, startStr, endStr)}
                            className={cn(
                              "planner-time-slot box-border border-0 border-b border-solid border-white/[0.045] transition-colors",
                              i === hours.length - 1 && "border-b-0",
                              isOver && "bg-[#c9a45c]/18 ring-1 ring-inset ring-[#c9a45c]/70",
                            )}
                            style={{ height: HOUR_HEIGHT_PX }}
                          />
                        );
                      })}

                      {/* EventKit Meetings */}
                      {inWindowEvents.map((ev) => {
                        const startMin = Math.max(workStartMin, eventLocalMinutes(ev.start));
                        const endMin = Math.min(workEndMin, eventLocalMinutes(ev.end));
                        const top = ((startMin - workStartMin) / 60) * HOUR_HEIGHT_PX;
                        const height = Math.max(22, ((endMin - startMin) / 60) * HOUR_HEIGHT_PX - 2);
                        return (
                          <div
                            key={ev.id}
                            data-event-id={ev.id}
                            title={`${ev.title} (${formatEventTimeShort(ev.start, ev.end)})`}
                            className="planner-cal-event pointer-events-none absolute right-1 left-1 overflow-hidden rounded-md border border-solid border-white/[0.08] bg-[#1e2430]/90 px-2 py-1"
                            style={{
                              top: top + 1,
                              height,
                              borderLeftWidth: 3,
                              borderLeftColor: ev.color || "#4f8cc9",
                            }}
                          >
                            <div className="truncate text-[11px] font-medium leading-tight text-[#e8ecf4]">
                              {ev.title}
                            </div>
                            {height >= 34 && (
                              <div className="mt-0.5 truncate text-[10px] text-[#c7d1e0]/68 tabular-nums">
                                {formatEventTimeShort(ev.start, ev.end)}
                              </div>
                            )}
                          </div>
                        );
                      })}

                      {/* Proposed / Synced Brass Focus Blocks */}
                      {dayBlocks.map((fb) => {
                        const startMin = Math.max(workStartMin, parseTimeMinutes(fb.start));
                        const endMin = Math.min(workEndMin, parseTimeMinutes(fb.end));
                        if (endMin <= workStartMin || startMin >= workEndMin) return null;
                        const top = ((startMin - workStartMin) / 60) * HOUR_HEIGHT_PX;
                        const height = Math.max(28, ((endMin - startMin) / 60) * HOUR_HEIGHT_PX - 2);
                        const synced = Boolean(fb.calendarEventId);
                        return (
                          <div
                            key={fb.id}
                            data-focus-block-id={fb.id}
                            data-synced={synced ? "true" : "false"}
                            className="planner-focus-block absolute right-1 left-1 flex flex-col justify-between overflow-hidden rounded-md border border-solid border-[#c9a45c]/65 bg-[#c9a45c]/16 px-2 py-1 text-[#f5e9cf] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
                            style={{ top: top + 1, height }}
                          >
                            <div className="flex items-start justify-between gap-1">
                              <span className="truncate text-[11px] font-medium leading-tight">{fb.title}</span>
                              {!synced && (
                                <button
                                  type="button"
                                  onClick={() => removeFocusBlock(fb.id)}
                                  aria-label={`Remove focus block ${fb.title}`}
                                  className={cn(
                                    plainButton,
                                    "shrink-0 text-[#f5e9cf]/65 hover:text-[#ffffff]",
                                  )}
                                >
                                  <X className="size-3" />
                                </button>
                              )}
                            </div>
                            {height >= 36 && (
                              <div className="flex items-center justify-between gap-1 text-[10px] text-[#e6cca0]/85 tabular-nums">
                                <span>
                                  {fb.start}–{fb.end}
                                </span>
                                <span className="text-[9.5px] tracking-wide uppercase">
                                  {synced ? "Synced" : "Proposed"}
                                </span>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {/* After-shutdown events hint (keeps grid calm without hiding late meetings) */}
                    {afterHoursEvents.length > 0 && (
                      <div className="mt-1 space-y-0.5">
                        {afterHoursEvents.map((ev) => (
                          <div
                            key={ev.id}
                            className="truncate rounded border border-solid border-white/[0.06] bg-[#171614] px-1.5 py-0.5 text-[10px] text-[#eeece6]/52 tabular-nums"
                            title={`${ev.title} (${formatEventTimeShort(ev.start, ev.end)})`}
                          >
                            {minutesToTime(eventLocalMinutes(ev.start))} {ev.title}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Configurable Shutdown Boundary Cue */}
          <div className="mt-2 flex items-center gap-2 pl-12">
            <div className="h-px flex-1 border-0 border-t border-dashed border-[#c9a45c]/35" />
            <span className="planner-shutdown-label inline-flex items-center gap-1 text-[10.5px] font-medium tracking-wide text-[#c9a45c]/75 uppercase">
              <Clock className="size-3" />
              {formatShutdownLabel(workHours.end)}
            </span>
            <div className="h-px flex-1 border-0 border-t border-dashed border-[#c9a45c]/35" />
          </div>

          {/* Optional Pluggable `week.feeds[]` placed in `plan` or `both` */}
          {planFeeds.length > 0 && (
            <div className="planner-feeds-strip mt-4 border-0 border-t border-solid border-white/[0.065] pt-3">
              <div className="grid gap-2.5 sm:grid-cols-2">
                {planFeeds.map((feed) => (
                  <div
                    key={feed.id}
                    data-plan-feed-id={feed.id}
                    className="planner-feed-card rounded-lg border border-solid border-white/[0.065] bg-[#161513] px-3.5 py-2.5"
                  >
                    <div className="text-[10.5px] font-medium tracking-[0.12em] text-[#c9a45c]/80 uppercase">
                      {feed.title}
                    </div>
                    <ul className="m-0 mt-1.5 list-none space-y-1 p-0">
                      {feed.items.map((item, idx) => (
                        <li
                          key={`${feed.id}-${idx}`}
                          className="flex items-baseline justify-between gap-2 text-[12px] leading-snug"
                        >
                          <span className="min-w-0 truncate text-[#eeece6]/82">
                            {item.url ? (
                              <button
                                type="button"
                                className={cn(
                                  plainButton,
                                  "inline-flex items-baseline gap-1 text-[12px] text-[#eeece6]/85 hover:text-[#c9a45c] hover:underline",
                                )}
                                onClick={() => openExternal(item.url!)}
                              >
                                <span className="truncate">{item.title}</span>
                                <ExternalLink className="size-2.5 shrink-0 opacity-60" />
                              </button>
                            ) : (
                              item.title
                            )}
                            {item.subtitle && (
                              <span className="ml-1.5 text-[11px] text-[#eeece6]/45">{item.subtitle}</span>
                            )}
                          </span>
                          {item.date && (
                            <span className="shrink-0 text-[10.5px] text-[#eeece6]/40 tabular-nums">
                              {formatShortDate(item.date)}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* RIGHT RAIL (340px): Plan with Claude + Lock Week & Sync ✓ */}
      <aside
        aria-label="Plan with Claude"
        className="planner-chat-rail flex w-[340px] shrink-0 flex-col border-0 border-l border-solid border-white/[0.065] bg-[#141311]"
      >
        <div className="shrink-0 border-0 border-b border-solid border-white/[0.065] px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Sparkles className="size-3.5 text-[#c9a45c]" />
              <span className="text-[12.5px] font-medium text-[#f4f2ec]">Plan with Claude</span>
            </div>
            <span className="rounded-full border border-solid border-white/[0.08] bg-[#1a1916] px-2 py-0.5 text-[10.5px] text-[#eeece6]/58 tabular-nums">
              {stagedCount} staged
            </span>
          </div>
          <div className="mt-1 text-[11px] text-[#eeece6]/45">
            Live priorities · momentum · Todoist · 2-wk calendar
          </div>
        </div>

        {/* Staged AI Patch Banner */}
        {lastPatchBanner && (
          <div className="planner-patch-banner flex shrink-0 items-center justify-between gap-2 border-0 border-b border-solid border-[#c9a45c]/25 bg-[#c9a45c]/10 px-4 py-2 text-[11.5px] text-[#f3dfb6]">
            <span className="min-w-0 truncate" title={lastPatchBanner.summary}>
              {lastPatchBanner.summary}
            </span>
            <button
              type="button"
              onClick={() => {
                setStaged(lastPatchBanner.previous);
                setLastPatchBanner(null);
              }}
              className={cn(
                plainButton,
                "inline-flex shrink-0 items-center gap-1 text-[11px] text-[#f3dfb6] hover:underline",
              )}
            >
              <RotateCcw className="size-3" />
              Undo
            </button>
          </div>
        )}

        {/* Persistent Assistant Chat */}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-3.5 py-2">
          <AssistantChat
            threadId={threadId}
            title={`Weekly Plan · ${week.period.label ?? week.period.start}`}
            context={planningContext}
            refreshContext={true}
            mode="weekly-plan"
            autoFocus={false}
            placeholder="Rearrange focus blocks or schedule tasks…"
            className="mt-0 flex min-h-0 flex-1 flex-col border-0 pt-0"
            scrollerClassName="min-h-0 flex-1 max-h-none"
            composerClassName="static bottom-auto mb-0 bg-[#141311] pb-1 pt-2"
            onAssistantReply={handleAssistantReply}
            renderReplyText={formatAssistantReplyText}
            quickPrompt={quickPrompt}
            emptyState={
              <div className="flex flex-1 flex-col justify-end space-y-2 pb-2">
                <p className="m-0 text-[12px] leading-relaxed text-[#eeece6]/52">
                  Ask Claude to protect focus blocks, slot tasks, or rebalance around meetings. Changes stay staged here
                  until you lock the week.
                </p>
                <div className="space-y-1.5">
                  {STARTER_PROMPTS.map((prompt, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setQuickPrompt({ id: Date.now() + idx, text: prompt })}
                      className={cn(
                        plainButton,
                        "planner-starter-prompt block w-full rounded-lg border border-solid border-white/[0.07] bg-[#181715] px-2.5 py-2 text-[11.5px] leading-snug text-[#eeece6]/74 transition-colors hover:border-[#c9a45c]/45 hover:text-[#f4f2ec]",
                      )}
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            }
          />
        </div>

        {/* Lock Week & Sync ✓ Footer + Partial-Failure / Undo Surface */}
        <div className="planner-sync-footer shrink-0 space-y-2.5 border-0 border-t border-solid border-white/[0.065] bg-[#12110f] p-3.5">
          <div className="flex items-center justify-between text-[11px] text-[#eeece6]/52 tabular-nums">
            <span className="inline-flex items-center gap-1.5">
              <CalendarClock className="size-3.5 text-[#c9a45c]/80" />
              {staged.focusBlocks.filter((b) => !b.calendarEventId).length} new blocks ·{" "}
              {Object.keys(staged.stagedDueDates).length} due · {Object.keys(staged.stagedDecisions).length} triage
            </span>
          </div>

          <Button
            type="button"
            disabled={syncing}
            onClick={() => void handleLockAndSync()}
            className="planner-lock-sync-btn h-9 w-full cursor-pointer appearance-none border-0 bg-[#c9a45c] font-[inherit] text-[13px] font-medium text-[#111110] hover:bg-[#d7b46f] disabled:opacity-60"
          >
            {syncing ? (
              <>
                <LoaderCircle className="size-3.5 animate-spin" />
                Syncing week…
              </>
            ) : (
              <>
                <Check className="size-3.5" />
                Lock Week &amp; Sync ✓
              </>
            )}
          </Button>

          {syncReport && (
            <div
              role={syncReport.status === "partial" ? "alert" : "status"}
              className={cn(
                "planner-sync-report max-h-48 space-y-2 overflow-y-auto rounded-lg border border-solid p-2.5 text-[11.5px]",
                syncReport.status === "confirmed"
                  ? "border-emerald-400/30 bg-emerald-500/10 text-emerald-100"
                  : "border-[#e6b566]/40 bg-[#e6b566]/10 text-[#f6e4bd]",
              )}
            >
              <div className="flex items-center justify-between gap-2 font-medium">
                <span className="inline-flex items-center gap-1.5">
                  {syncReport.status === "confirmed" ? (
                    <CheckCircle2 className="size-3.5 text-emerald-300" />
                  ) : (
                    <AlertTriangle className="size-3.5 text-[#e6b566]" />
                  )}
                  {syncReport.status === "confirmed"
                    ? "Week locked & synced"
                    : `Partial sync (${syncReport.succeeded.length} succeeded, ${syncReport.failed.length} failed)`}
                </span>
                <button
                  type="button"
                  onClick={() => setSyncReport(null)}
                  aria-label="Dismiss sync report"
                  className={cn(plainButton, "text-current opacity-60 hover:opacity-100")}
                >
                  <X className="size-3" />
                </button>
              </div>

              {syncReport.succeeded.length > 0 && (
                <ul className="m-0 list-none space-y-1 p-0 text-[11px] opacity-90">
                  {syncReport.succeeded.map((item) => (
                    <li key={`ok-${item.kind}-${item.id}`} className="flex items-baseline justify-between gap-2">
                      <span className="truncate">✓ {item.title}</span>
                      {item.detail && <span className="shrink-0 opacity-75">{item.detail}</span>}
                    </li>
                  ))}
                </ul>
              )}

              {syncReport.failed.length > 0 && (
                <ul className="m-0 list-none space-y-1 border-0 border-t border-solid border-white/[0.1] pt-1.5 p-0 text-[11px] text-[#ffb8aa]">
                  {syncReport.failed.map((item) => (
                    <li key={`err-${item.kind}-${item.id}`}>
                      ✕ {item.title}: {item.error}
                    </li>
                  ))}
                </ul>
              )}

              {syncReport.status === "partial" && syncReport.createdCalendarBlocks.length > 0 && (
                <Button
                  type="button"
                  size="xs"
                  variant="secondary"
                  disabled={undoingCalendar}
                  onClick={() => void handleUndoCalendarBlocks(syncReport.createdCalendarBlocks)}
                  className="planner-undo-calendar-btn mt-1 w-full cursor-pointer appearance-none border border-solid border-[#e6b566]/45 bg-[#1a1712] font-[inherit] text-[11px] text-[#f3dfb6] hover:bg-[#262118]"
                >
                  <Undo2 className="size-3" />
                  {undoingCalendar
                    ? "Removing created blocks…"
                    : `Undo ${syncReport.createdCalendarBlocks.length} created Calendar ${syncReport.createdCalendarBlocks.length === 1 ? "block" : "blocks"}`}
                </Button>
              )}
            </div>
          )}

          {undoMessage && (
            <div className="planner-undo-result rounded-md border border-solid border-white/[0.08] bg-[#171614] px-2.5 py-1.5 text-[11px] text-[#eeece6]/78">
              {undoMessage}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
