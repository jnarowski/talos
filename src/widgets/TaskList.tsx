import { type ReactNode, useEffect, useEffectEvent, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import { Check, Pencil, Plus, SquareArrowOutUpRight, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { AssistantChat, type ChatAction } from "../ai/AssistantChat";
import { AssistantStatus } from "../ai/AssistantStatus";
import { useAssistantThreads } from "../ai/useAssistantThreads";
import { subscribe } from "../sdk/events";
import { usePopover } from "../sdk/popover";
import { inlineMarkdown } from "./inlineMarkdown";
import { type PendingTask, SUGGESTED, approvePending, dismissPending, donePending } from "./pendingTasks";
import {
  type Due,
  type Group,
  type Task,
  closeTask,
  dayLabel,
  dayPhrase,
  deadlineInfo,
  dueTime,
  movedDue,
  quickAdd,
  quickAddUrl,
  rescheduleTask,
  taskUrl,
} from "./todoist";
import type { ConfigField, PopoverProps } from "./types";
import { openExternal } from "../sdk/openExternal";

/** For the settings of widgets that list tasks, since each task has a chat. */
export const claudeFolderField: ConfigField = {
  key: "claudeFolder",
  label: "Claude's folder",
  kind: "claude-folder",
  help: "Where new Ask Claude chats start. Applies to all of Talos, right away.",
};

/** A task's chat with Claude. */
const threadOf = (taskId: string) => `task-${taskId}`;

type Drag = { task: Task; startX: number; startY: number; x: number; y: number; active: boolean; over: string | null };

/** Everything you can do to a task list, shared by the Todoist and Agenda widgets. Fetching stays with the widget. */
export function useTaskActions(data: Task[] | null, pendingData: PendingTask[], refresh: () => void) {
  /** Tasks checked off and proposals resolved here, hidden until the next fetch confirms they're gone. */
  const [done, setDone] = useState<Set<string>>(new Set());
  /** Tasks rescheduled here, shown on their new day until the next fetch confirms it. */
  const [moved, setMoved] = useState<Record<string, Due>>({});
  const [actionError, setActionError] = useState<string | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  /** Set right after a drag so the click that ends it doesn't open the task. */
  const justDragged = useRef(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setDone(new Set());
    setMoved({});
  }, [data]);

  const tasks = data ? data.filter((t) => !done.has(t.id)).map((t) => (moved[t.id] ? { ...t, due: moved[t.id] } : t)) : [];
  const pending = pendingData.filter((t) => !done.has(t.id));

  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      setActionError(null);
    } catch (e) {
      setActionError(String(e instanceof Error ? e.message : e));
    }
    refresh();
  };

  const complete = (id: string) => {
    setDone((s) => new Set(s).add(id));
    act(() => closeTask(id));
  };

  const resolvePending = (id: string, fn: () => Promise<unknown>) => {
    setDone((s) => new Set(s).add(id));
    act(fn);
  };

  const reschedule = (t: Task, day: string) => {
    if (t.due?.date.slice(0, 10) === day) return;
    setMoved((m) => ({ ...m, [t.id]: movedDue(t.due, day) }));
    act(() => rescheduleTask(t, day));
  };

  const setDragState = (d: Drag | null) => {
    dragRef.current = d;
    setDrag(d);
  };

  const pressTask = (e: React.PointerEvent, t: Task) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("input, a")) return;
    setDragState({ task: t, startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY, active: false, over: null });
  };

  const dropOn = useEffectEvent(reschedule);
  const dragging = drag !== null;
  useEffect(() => {
    if (!dragging) return;
    const dayAt = (x: number, y: number) =>
      (document.elementFromPoint(x, y)?.closest("[data-day]") as HTMLElement | null)?.dataset.day ?? null;
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      // Released where we couldn't see it (the canvas ignores the mouse outside widgets).
      if (!e.buttons) return setDragState(null);
      const active = d.active || Math.hypot(e.clientX - d.startX, e.clientY - d.startY) > 4;
      setDragState({ ...d, x: e.clientX, y: e.clientY, active, over: active ? dayAt(e.clientX, e.clientY) : null });
    };
    const onUp = () => {
      const d = dragRef.current;
      setDragState(null);
      if (!d?.active) return;
      justDragged.current = true;
      setTimeout(() => (justDragged.current = false));
      if (d.over) dropOn(d.task, d.over);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [dragging]);

  /** The clicked task's details show in a popover beside the widget (see TaskPopover). */
  const popover = usePopover("todoist");
  const toggleTask = (t: Task, anchor: HTMLElement, colors: Record<string, string>, pending?: PendingTask) => {
    if (justDragged.current) return;
    if (popover.openKey === t.id) popover.close();
    else popover.open(t.id, anchor, { task: t, colors, pending } satisfies TaskData);
  };

  const { info: chats, statusOf } = useAssistantThreads();
  const chatStatus = (taskId: string) => statusOf(threadOf(taskId));
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  // A task's popover is in another window, so it says when it changed one.
  useEffect(() => subscribe("tasks-changed", () => refreshRef.current()), []);
  // Claude may have changed tasks while it worked, so look again when it finishes.
  const working = chats?.threads.filter((t) => t.status === "working" && t.id.startsWith(threadOf(""))).length ?? 0;
  const wasWorking = useRef(0);
  useEffect(() => {
    if (working < wasWorking.current) refreshRef.current();
    wasWorking.current = working;
  }, [working]);

  const openLink = (url: string) => openExternal(url).catch((e) => setActionError(String(e)));

  const add = (text: string) => act(() => quickAdd(text));

  /** Raised, Talos covers every other window, so it steps back first. */
  const openInTodoist = async (url: string) => {
    await invoke("lower");
    await openExternal(url);
  };
  const addInTodoist = (text: string) => act(() => openInTodoist(quickAddUrl(text)));

  return { tasks, pending, drag, actionError, rootRef, complete, resolvePending, pressTask, popover, toggleTask, chatStatus, openLink, add, openInTodoist, addInTodoist };
}

type Actions = ReturnType<typeof useTaskActions>;

/** The scrolling list, with the drag ghost and the quick-add box. */
export function TaskPanel({
  actions,
  className,
  header,
  footer,
  children,
}: {
  actions: Actions;
  className?: string;
  header?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const { drag, actionError, rootRef, add, addInTodoist } = actions;
  const [draft, setDraft] = useState("");
  const rootRect = drag?.active ? rootRef.current?.getBoundingClientRect() : undefined;
  const classes = ["todoist", className, drag?.active && "dragging"];

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    setDraft("");
    add(text);
  };

  return (
    <div className={classes.filter(Boolean).join(" ")} ref={rootRef}>
      {header}
      <div className="todoist-list">{children}</div>
      {drag?.active && rootRect && (
        <div className="todoist-ghost" style={{ left: drag.x - rootRect.left + 8, top: drag.y - rootRect.top + 8 }}>
          {drag.task.content}
        </div>
      )}
      {actionError && <div className="status-msg">⚠︎ {actionError}</div>}
      <form className="relative" onSubmit={submit}>
        <input className="todoist-add pr-9!" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Add a task" />
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="todoist-add-open absolute top-1.5 right-4 size-7 cursor-pointer appearance-none border-0 bg-transparent text-muted-foreground hover:text-foreground"
          title="Write it in Todoist"
          aria-label="Write it in Todoist"
          onClick={() => {
            addInTodoist(draft.trim());
            setDraft("");
          }}
        >
          <SquareArrowOutUpRight className="size-3.5" />
        </Button>
      </form>
      {footer}
    </div>
  );
}

/** Tasks suggested by your agents, waiting for a decision: add, already done, or dismiss. The pencil adds one and opens it in Todoist to adjust; clicking the row opens its details and chat. */
export function PendingTasks({ actions, hidden, onToggle }: { actions: Actions; hidden: boolean; onToggle: (hidden: boolean) => void }) {
  const { pending, resolvePending, openInTodoist, popover, toggleTask, chatStatus } = actions;
  if (pending.length === 0) return null;
  const addAndOpen = (t: PendingTask) => approvePending(t, (id) => openInTodoist(taskUrl(id)));
  return (
    <div className="todoist-group">
      <button className="todoist-day todoist-pending-toggle" title={hidden ? "Show" : "Hide"} onClick={() => onToggle(!hidden)}>
        {hidden ? "▸" : "▾"} Suggested ({pending.length})
      </button>
      {!hidden && pending.map((t) => (
        <div
          key={t.id}
          className={cn("todoist-task group/suggestion flex-col gap-0! cursor-pointer", popover.openKey === t.id && "open")}
          title="Details"
          onClick={(e) => !(e.target as HTMLElement).closest("button") && toggleTask(t.task, e.currentTarget, {}, t)}
        >
          <div className="todoist-body w-full">{t.content}</div>
          {/* Under the title, so a long one keeps the full width. */}
          <div className="flex w-full items-center gap-2">
            <span className="todoist-label min-w-0 flex-1 truncate text-xs">
              {t.meeting}
              {t.due ? ` · ${t.due}` : ""}
            </span>
            {/* Shortcuts for the popover's actions, kept out of the way until the row is pointed at. */}
            <div className="flex flex-none opacity-0 transition-opacity group-hover/suggestion:opacity-100 focus-within:opacity-100">
              <Button
                variant="ghost"
                size="icon-xs"
                className="todoist-pending-action edit size-7 cursor-pointer appearance-none rounded-md border-0 bg-transparent text-muted-foreground hover:bg-white/15 dark:hover:bg-white/15 hover:text-foreground"
                title="Add, then open in Todoist"
                aria-label="Add, then open in Todoist"
                onClick={() => resolvePending(t.id, () => addAndOpen(t))}
              >
                <Pencil className="size-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon-xs"
                className="todoist-pending-action approve size-7 cursor-pointer appearance-none rounded-md border-0 bg-transparent text-emerald-400 hover:bg-emerald-500/30 dark:hover:bg-emerald-500/30 hover:text-emerald-200"
                title="Add to Todoist"
                aria-label="Add to Todoist"
                onClick={() => resolvePending(t.id, () => approvePending(t))}
              >
                <Plus className="size-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon-xs"
                className="todoist-pending-action done size-7 cursor-pointer appearance-none rounded-md border-0 bg-transparent text-sky-400 hover:bg-sky-500/30 dark:hover:bg-sky-500/30 hover:text-sky-200"
                title="Already done"
                aria-label="Already done"
                onClick={() => resolvePending(t.id, () => donePending(t))}
              >
                <Check className="size-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon-xs"
                className="todoist-pending-action deny size-7 cursor-pointer appearance-none rounded-md border-0 bg-transparent text-destructive hover:bg-destructive/30 dark:hover:bg-destructive/30 hover:text-red-200"
                title="Dismiss"
                aria-label="Dismiss"
                onClick={() => resolvePending(t.id, () => dismissPending(t))}
              >
                <X className="size-3.5" />
              </Button>
            </div>
            <AssistantStatus status={chatStatus(t.id)} />
          </div>
        </div>
      ))}
    </div>
  );
}

type DayGroupProps = {
  group: Group;
  actions: Actions;
  colors: Record<string, string>;
  now: Date;
  overdueOpen: boolean;
  onToggleOverdue: () => void;
  /** Makes the day's label a link. */
  onLabelClick?: () => void;
  /** Shown at the right of the day's header. */
  note?: ReactNode;
  /** Replaces the day's task rows. */
  children?: ReactNode;
};

/** One day: its header with "+", an inline add box, and its tasks. Real days accept dropped tasks. */
export function TaskDayGroup({ group: g, actions, colors, now, overdueOpen, onToggleOverdue, onLabelClick, note, children }: DayGroupProps) {
  const { drag, add } = actions;
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  // Only real days accept drops and adds; not Overdue or No date.
  const day = g.overdue || g.key === "~" ? undefined : g.key;
  const classes = ["todoist-group", g.overdue && "overdue", drag?.over === g.key && "drop-target"];

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text || !day) return;
    setDraft("");
    add(`${text} ${dayPhrase(day, now)}`);
  };

  return (
    <div className={classes.filter(Boolean).join(" ")} data-day={day}>
      <div className="todoist-day">
        {g.overdue ? (
          <button className="todoist-day todoist-pending-toggle" title={overdueOpen ? "Hide" : "Show"} onClick={onToggleOverdue}>
            {overdueOpen ? "▾" : "▸"} {g.label} ({g.tasks.length})
          </button>
        ) : onLabelClick ? (
          <span className="todoist-day-link" onClick={onLabelClick}>{g.label}</span>
        ) : (
          g.label
        )}
        {day && (
          <button
            className="todoist-day-add"
            title={`Add task to ${g.label}`}
            onClick={() => {
              setAdding(true);
              setDraft("");
            }}
          >
            +
          </button>
        )}
        {note}
      </div>
      {adding && (
        <form onSubmit={submit}>
          <input
            className="todoist-add todoist-day-input"
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Escape") return;
              // Escape here only closes this box; on the window it would lower Talos.
              e.stopPropagation();
              setAdding(false);
            }}
            onBlur={() => !draft.trim() && setAdding(false)}
            placeholder={`Add to ${g.label}…`}
          />
        </form>
      )}
      {children ?? ((!g.overdue || overdueOpen) && g.tasks.map((t) => <TaskRow key={t.id} task={t} actions={actions} colors={colors} now={now} />))}
    </div>
  );
}

export function TaskRow({ task: t, actions, colors, now }: { task: Task; actions: Actions; colors: Record<string, string>; now: Date }) {
  const { drag, pressTask, complete, popover, toggleTask, chatStatus, openLink } = actions;
  const classes = ["todoist-task", `p${5 - t.priority}`, drag?.active && drag.task.id === t.id && "drag-source", popover.openKey === t.id && "open"];
  return (
    <div
      className={classes.filter(Boolean).join(" ")}
      title="Details"
      onPointerDown={(e) => pressTask(e, t)}
      onClick={(e) => !(e.target as HTMLElement).closest("input, a") && toggleTask(t, e.currentTarget, colors)}
    >
      <span className="todoist-check">
        <input type="checkbox" onChange={() => complete(t.id)} title="Complete" />
      </span>
      <div className="todoist-body">
        <span className="todoist-content">{inlineMarkdown(t.content, openLink)}</span>
        <TaskMeta task={t} colors={colors} now={now} />
      </div>
      <AssistantStatus status={chatStatus(t.id)} />
      {t.due?.is_recurring && <span className="todoist-time todoist-repeat">↻</span>}
      {dueTime(t) && <span className="todoist-time">{dueTime(t)}</span>}
    </div>
  );
}

/** Deadline and labels under a task's title; nothing when it has neither. */
function TaskMeta({ task: t, colors, now }: { task: Task; colors: Record<string, string>; now: Date }) {
  const deadline = deadlineInfo(t, now);
  const labels = t.labels ?? [];
  if (!deadline && !labels.length) return null;
  return (
    <div className="todoist-meta">
      {deadline && <span className={`todoist-deadline ${deadline.state}`}>⚑ {deadline.label}</span>}
      <Labels labels={labels} colors={colors} />
    </div>
  );
}

/** Each label's name after a tag icon, both in its Todoist color, as in Todoist. */
function Labels({ labels, colors }: { labels: string[]; colors: Record<string, string> }) {
  return labels.map((l) => (
    <span key={l} className="todoist-tag" style={colors[l] ? { color: colors[l] } : undefined}>
      <svg className="todoist-tag-icon" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M8.6 2.5H13a.5.5 0 0 1 .5.5v4.4a1 1 0 0 1-.3.7l-5.6 5.6a1 1 0 0 1-1.4 0L2.3 9.8a1 1 0 0 1 0-1.4l5.6-5.6a1 1 0 0 1 .7-.3Z" />
        <circle cx="10.75" cy="5.25" r="1" />
      </svg>
      {l}
    </span>
  ));
}

/** `pending` when the task is a suggestion that hasn't been decided on. */
type TaskData = { task: Task; colors: Record<string, string>; pending?: PendingTask };

/** What Claude is told about a task when a chat starts. */
function taskContext(t: Task, pending?: PendingTask) {
  return [
    `Todoist task id: ${t.id}`,
    `Link: https://app.todoist.com/app/task/${encodeURIComponent(t.id)}`,
    t.due && `Due: ${t.due.date}${t.due.is_recurring ? " (recurring)" : ""}`,
    t.deadline && `Deadline: ${t.deadline.date}`,
    PRIORITY[t.priority],
    t.labels?.length && `Labels: ${t.labels.join(", ")}`,
    pending && "This is a suggestion the user hasn't accepted. Completing it also means changing its `suggested` label to `done`.",
    t.description && `Description:\n${t.description}`,
  ]
    .filter(Boolean)
    .join("\n");
}

const PRIORITY: Record<number, string> = { 4: "Priority 1", 3: "Priority 2", 2: "Priority 3" };

/** Task details, rendered by the top-layer window: title, due, deadline, priority, labels, description, and a chat with Claude about it. */
export function TaskPopover({ data, close }: PopoverProps) {
  const { task: t, colors, pending } = data as TaskData;
  const [openError, setOpenError] = useState<string | null>(null);
  const onOpenUrl = (url: string) => openExternal(url).then(close).catch((err) => setOpenError(String(err)));
  const then = (change: () => Promise<unknown>) => async () => {
    await change();
    await emit("tasks-changed");
    close();
  };
  const actions: ChatAction[] = pending
    ? [
        { label: "Add", icon: <Plus className="text-emerald-400" />, run: then(() => approvePending(pending)) },
        { label: "Already done", icon: <Check className="text-sky-400" />, run: then(() => donePending(pending)), finishes: true },
        { label: "Dismiss", icon: <X className="text-destructive" />, run: then(() => dismissPending(pending)) },
      ]
    : [{ label: "Mark complete", icon: <Check />, run: then(() => closeTask(t.id)), finishes: true }];
  const now = new Date();
  const day = t.due?.date.slice(0, 10);
  const deadline = deadlineInfo(t, now);
  const labels = (t.labels ?? []).filter((l) => !pending || l !== SUGGESTED);
  return (
    <div className="cal-details">
      <Button
        variant="ghost"
        size="icon-xs"
        className="absolute top-3 right-[37px] cursor-pointer appearance-none border-0 bg-transparent p-0 text-muted-foreground hover:text-foreground"
        title="Open in Todoist"
        aria-label="Open in Todoist"
        onClick={() => onOpenUrl(taskUrl(t.id))}
      >
        <SquareArrowOutUpRight className="size-3.5" />
      </Button>
      <div className="cal-details-title pr-14!">{inlineMarkdown(t.content, onOpenUrl)}</div>
      {day && (
        <div className="cal-detail-line">
          {[dayLabel(day, now), dueTime(t)].filter(Boolean).join(", ")}
          {t.due?.is_recurring && " ↻"}
        </div>
      )}
      {deadline && <div className={`cal-detail-line todoist-deadline ${deadline.state}`}>⚑ Deadline {deadline.label}</div>}
      {PRIORITY[t.priority] && <div className="cal-detail-line">{PRIORITY[t.priority]}</div>}
      {labels.length > 0 && (
        <div className="cal-detail-line todoist-meta">
          <Labels labels={labels} colors={colors} />
        </div>
      )}
      {t.description && <div className="cal-notes">{inlineMarkdown(t.description, onOpenUrl)}</div>}
      {openError && <div className="cal-detail-line">⚠︎ {openError}</div>}
      <AssistantChat
        key={t.id}
        threadId={threadOf(t.id)}
        title={t.content}
        context={taskContext(t, pending)}
        actions={actions}
      />
    </div>
  );
}
