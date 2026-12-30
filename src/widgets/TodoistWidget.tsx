import { useEffect } from "react";
import { useSource } from "../sdk/useSource";
import { type PendingTask, loadPending } from "./pendingTasks";
import { PendingTasks, TaskDayGroup, TaskPanel, claudeFolderField, TaskPopover, useTaskActions } from "./TaskList";
import { VIEWS, fetchLabelColors, fetchTasks, groupTasks, nextDays, viewFilter, withEmptyDays } from "./todoist";
import type { WidgetModule, WidgetProps } from "./types";

// Todoist tasks matching a filter (preset view or custom), grouped by day. Check to complete,
// click a task for its details (and a button to open it in Todoist), drag it onto another day to reschedule. "+" on a
// day header adds a task to that day; the box at the bottom adds tasks with Todoist's natural
// language. Tasks suggested by your agents (label `Suggested`) wait in their own section until you decide.
// Token: TODOIST_TOKEN in ~/.config/talos/.env. Overdue tasks raise "warn".
function TodoistWidget({ config, setConfig, setAttention }: WidgetProps) {
  const filter = viewFilter(String(config.view ?? "today"), String(config.filter ?? ""));
  const intervalSec = Math.max(15, Number(config.intervalSec ?? 60));
  const source = useSource(
    async () => {
      const [tasks, colors, pending] = await Promise.all([
        fetchTasks(filter),
        fetchLabelColors(),
        // A bad queue file shouldn't take the task list down with it.
        loadPending().catch((e) => (console.error("pending tasks failed", e), [] as PendingTask[])),
      ]);
      return { tasks, colors, pending };
    },
    { intervalSec, key: filter },
  );
  const { error, refresh } = source;
  const data = source.data?.tasks ?? null;
  const colors = source.data?.colors ?? {};
  const actions = useTaskActions(data, source.data?.pending ?? [], refresh);

  const now = new Date();
  // A backlog shouldn't crowd out today: Overdue stays folded (the title bar still shows its count).
  const overdueOpen = Boolean(config.overdueOpen);
  const grouped = groupTasks(actions.tasks, now);
  const overdue = grouped.find((g) => g.overdue)?.tasks.length ?? 0;
  // While dragging, empty days in the coming week appear as drop targets.
  const groups = actions.drag?.active ? withEmptyDays(grouped, nextDays(now), now) : grouped;

  useEffect(() => {
    if (error && !data) setAttention("warn", "Todoist check failed");
    else if (overdue) setAttention("warn", `${overdue} overdue task${overdue > 1 ? "s" : ""}`);
    else setAttention("ok");
  }, [overdue, error, data]);

  if (!filter) return <div className="status-msg">Set a filter in this widget's settings.</div>;

  return (
    <TaskPanel actions={actions}>
      {error && !data && <div className="status-msg">⚠︎ {error}</div>}
      {!error && !data && <div className="status-msg">Loading…</div>}
      <PendingTasks
        actions={actions}
        colors={colors}
        hidden={Boolean(config.pendingHidden)}
        onToggle={(pendingHidden) => setConfig({ pendingHidden })}
      />
      {data && groups.length === 0 && actions.pending.length === 0 && <div className="status-msg">All clear</div>}
      {groups.map((g) => (
        <TaskDayGroup
          key={g.key}
          group={g}
          actions={actions}
          colors={colors}
          now={now}
          overdueOpen={overdueOpen}
          onToggleOverdue={() => setConfig({ overdueOpen: !overdueOpen })}
        />
      ))}
    </TaskPanel>
  );
}

export const todoistWidget: WidgetModule = {
  type: "todoist",
  name: "Todoist",
  icon: "✅",
  description: "Todoist tasks for a view or filter; check off and quick-add",
  look: "panel",
  defaults: { title: "Today", w: 300, h: 300, config: { view: "today", filter: "", intervalSec: 60 } },
  fields: [
    {
      key: "view",
      label: "View",
      kind: "select",
      options: Object.entries(VIEWS).map(([value, v]) => ({ value, label: v.label })),
    },
    {
      key: "filter",
      label: "Custom filter",
      kind: "text",
      placeholder: "#Work & p1",
      help: "Todoist filter syntax; used when View is Custom filter. Needs TODOIST_TOKEN in ~/.config/talos/.env.",
    },
    { key: "intervalSec", label: "Refresh every (seconds)", kind: "number", min: 15, max: 3600 },
    claudeFolderField,
  ],
  component: TodoistWidget,
  popover: TaskPopover,
  popoverWidth: 420,
};
