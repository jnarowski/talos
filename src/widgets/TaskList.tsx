import { type ReactNode, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Check, Pencil, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePopover } from "../sdk/popover";
import { inlineMarkdown } from "./inlineMarkdown";
import { type PendingEdits, type PendingTask, approvePending, dismissPending, donePending, quickAddText } from "./pendingTasks";
import {
  type Due,
  type Group,
  type Project,
  type Task,
  closeTask,
  dayLabel,
  dayPhrase,
  deadlineInfo,
  dueTime,
  fetchProjects,
  movedDue,
  quickAdd,
  rescheduleTask,
  taskUrl,
} from "./todoist";
import type { PopoverProps } from "./types";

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
      if (d.over) reschedule(d.task, d.over);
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
  const toggleTask = (t: Task, anchor: HTMLElement, colors: Record<string, string>) => {
    if (justDragged.current) return;
    if (popover.openKey === t.id) popover.close();
    else popover.open(t.id, anchor, { task: t, colors } satisfies TaskData);
  };

  const openLink = (url: string) => invoke("open_external", { url }).catch((e) => setActionError(String(e)));

  const add = (text: string) => act(() => quickAdd(text));

  return { tasks, pending, drag, actionError, rootRef, complete, resolvePending, pressTask, popover, toggleTask, openLink, add };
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
  const { drag, actionError, rootRef, add } = actions;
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
      <form onSubmit={submit}>
        <input className="todoist-add" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Add a task" />
      </form>
      {footer}
    </div>
  );
}

/** Tasks suggested by JP's agents, waiting for a decision: add, already done, or dismiss. The pencil opens a form to adjust one before adding it. */
export function PendingTasks({ actions, hidden, onToggle }: { actions: Actions; hidden: boolean; onToggle: (hidden: boolean) => void }) {
  const { pending, resolvePending } = actions;
  const [editing, setEditing] = useState<string | null>(null);
  if (pending.length === 0) return null;
  const approve = (t: PendingTask, edited?: PendingEdits) =>
    resolvePending(t.id, () => approvePending(t, edited));
  return (
    <div className="todoist-group">
      <button className="todoist-day todoist-pending-toggle" title={hidden ? "Show" : "Hide"} onClick={() => onToggle(!hidden)}>
        {hidden ? "▸" : "▾"} Suggested ({pending.length})
      </button>
      {!hidden && pending.map((t) =>
        editing === t.id ? (
          <PendingEditor key={t.id} task={t} onAdd={(edited) => approve(t, edited)} onCancel={() => setEditing(null)} />
        ) : (
          <div key={t.id} className="todoist-task">
            <div className="todoist-body">
              {t.content}
              <div className="todoist-meta">
                <span className="todoist-label">
                  {t.meeting}
                  {t.due ? ` · ${t.due}` : ""}
                </span>
              </div>
            </div>
            <div className="flex flex-none self-center divide-x divide-border overflow-hidden rounded-md border border-border">
              <Button
                variant="ghost"
                size="icon-xs"
                className="todoist-pending-action edit size-7 cursor-pointer appearance-none rounded-none border-0 bg-transparent text-muted-foreground hover:bg-white/15 dark:hover:bg-white/15 hover:text-foreground"
                title="Edit before adding"
                aria-label="Edit before adding"
                onClick={() => setEditing(t.id)}
              >
                <Pencil className="size-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon-xs"
                className="todoist-pending-action approve size-7 cursor-pointer appearance-none rounded-none border-0 bg-transparent text-emerald-400 hover:bg-emerald-500/30 dark:hover:bg-emerald-500/30 hover:text-emerald-200"
                title="Add to Todoist"
                aria-label="Add to Todoist"
                onClick={() => approve(t)}
              >
                <Plus className="size-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon-xs"
                className="todoist-pending-action done size-7 cursor-pointer appearance-none rounded-none border-0 bg-transparent text-sky-400 hover:bg-sky-500/30 dark:hover:bg-sky-500/30 hover:text-sky-200"
                title="Already done"
                aria-label="Already done"
                onClick={() => resolvePending(t.id, () => donePending(t))}
              >
                <Check className="size-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon-xs"
                className="todoist-pending-action deny size-7 cursor-pointer appearance-none rounded-none border-0 bg-transparent text-destructive hover:bg-destructive/30 dark:hover:bg-destructive/30 hover:text-red-200"
                title="Dismiss"
                aria-label="Dismiss"
                onClick={() => resolvePending(t.id, () => dismissPending(t))}
              >
                <X className="size-3.5" />
              </Button>
            </div>
          </div>
        ),
      )}
    </div>
  );
}

/** The proposal as an editable quick-add line (due, @label, p1), plus its description and project. */
function PendingEditor({
  task: t,
  onAdd,
  onCancel,
}: {
  task: PendingTask;
  onAdd: (edited: PendingEdits) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState(quickAddText(t));
  const [context, setContext] = useState(t.context ?? "");
  const [projectId, setProjectId] = useState("");
  const [projects, setProjects] = useState<Project[]>([]);
  useEffect(() => {
    fetchProjects().then(setProjects, (e) => console.error("projects failed", e));
  }, []);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (text.trim()) onAdd({ text: text.trim(), context, projectId: projectId || undefined });
  };
  // Escape here only closes the form; on the window it would lower Talos.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    onCancel();
  };

  return (
    <form className="todoist-pending-edit" onSubmit={submit} onKeyDown={onKeyDown}>
      <input autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="Task wed 2pm @label p1" />
      <textarea rows={3} value={context} onChange={(e) => setContext(e.target.value)} placeholder="Description" />
      <select value={projectId} onChange={(e) => setProjectId(e.target.value)} title="Project">
        <option value="">Inbox</option>
        {projects.filter((p) => !p.inbox_project).map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
      <div className="cal-actions">
        <button type="submit">Add to Todoist</button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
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
  const { drag, pressTask, complete, popover, toggleTask, openLink } = actions;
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

type TaskData = { task: Task; colors: Record<string, string> };

const PRIORITY: Record<number, string> = { 4: "Priority 1", 3: "Priority 2", 2: "Priority 3" };

/** Task details, rendered by the top-layer window: title, due, deadline, priority, labels, description. */
export function TaskPopover({ data, close }: PopoverProps) {
  const { task: t, colors } = data as TaskData;
  const [openError, setOpenError] = useState<string | null>(null);
  const onOpenUrl = (url: string) => invoke("open_external", { url }).then(close).catch((err) => setOpenError(String(err)));
  const now = new Date();
  const day = t.due?.date.slice(0, 10);
  const deadline = deadlineInfo(t, now);
  const labels = t.labels ?? [];
  return (
    <div className="cal-details">
      <div className="cal-details-title">{inlineMarkdown(t.content, onOpenUrl)}</div>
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
      <div className="cal-actions">
        <button onClick={() => onOpenUrl(taskUrl(t.id))}>Open in Todoist</button>
      </div>
      {openError && <div className="cal-detail-line">⚠︎ {openError}</div>}
    </div>
  );
}
