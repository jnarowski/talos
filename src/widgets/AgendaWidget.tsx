import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs } from "radix-ui";
import { cn } from "@/lib/utils";
import { usePopover } from "../sdk/popover";
import { type Source, useSource } from "../sdk/useSource";
import { type AgendaDay, RANGES, SHOW, type Slot, agendaRange, durationLabel, freeLabel, freeSlots, mergeAgenda, nowIndex, slotMinutes } from "./agenda";
import { type CalEvent, eventState, fantasticalDayUrl, fetchEvents, startTime } from "./calendar";
import { EventPopover, EventRow, calendarsField, showPastField } from "./CalendarWidget";
import { type PrepFile, findPrep, loadPrep } from "./meetingPrep";
import { type PendingTask, loadPending } from "./pendingTasks";
import { PendingTasks, TaskDayGroup, TaskPanel, claudeFolderField, TaskRow, useTaskActions } from "./TaskList";
import { type Task, fetchLabelColors, fetchTasks, groupTasks, isoDay, nextDays } from "./todoist";
import type { PopoverProps, WidgetModule, WidgetProps } from "./types";

type AgendaData = {
  events: CalEvent[];
  tasks: Task[];
  colors: Record<string, string>;
  pending: PendingTask[];
  prep: PrepFile | null;
  /** One line per source that failed this fetch; its last good data stays on screen. */
  failed: string[];
};

const EMPTY: AgendaData = { events: [], tasks: [], colors: {}, pending: [], prep: null, failed: [] };

const settled = <T,>(r: PromiseSettledResult<T>, fallback: T) => (r.status === "fulfilled" ? r.value : fallback);
const failure = (name: string, r: PromiseSettledResult<unknown>) => (r.status === "rejected" ? [`${name}: ${r.reason}`] : []);

// Events and tasks together by day, over a chosen range. Events act as in the Calendar widget and
// tasks as in the Todoist widget; each source can fail without taking the other down.
function AgendaWidget({ config, setConfig, setAttention }: WidgetProps) {
  const range = agendaRange(config.range);
  const calendars = (config.calendars as string[] | undefined) ?? [];
  const intervalSec = Math.max(15, Number(config.intervalSec ?? 60));

  const source: Source<AgendaData> = useSource(
    async () => {
      const last = source.data ?? EMPTY;
      const [events, tasks, colors, pending, prep] = await Promise.allSettled([
        fetchEvents(range.days, calendars),
        fetchTasks(range.filter),
        fetchLabelColors(),
        loadPending(),
        loadPrep(),
      ]);
      // Both down: let useSource back off and report it.
      if (events.status === "rejected" && tasks.status === "rejected") throw tasks.reason;
      return {
        events: settled(events, last.events),
        tasks: settled(tasks, last.tasks),
        colors: settled(colors, last.colors),
        pending: settled(pending, last.pending),
        prep: settled(prep, last.prep),
        failed: [...failure("Calendar", events), ...failure("Todoist", tasks), ...failure("Meeting prep", prep)],
      };
    },
    { intervalSec, key: `${range.filter}|${calendars.join(",")}` },
  );
  const { data, error, loading, refresh } = source;
  const actions = useTaskActions(data?.tasks ?? null, data?.pending ?? [], refresh);
  const popover = usePopover("agenda");
  const [openError, setOpenError] = useState<string | null>(null);
  const openUrl = (url: string) => invoke("open_external", { url }).catch((e) => setOpenError(String(e)));

  // Tick the clock between polls so active/next meeting highlights and the "now" line stay current.
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const now = new Date(nowMs);
  // While dragging, empty days in the coming week appear as drop targets.
  const events = (data?.events ?? []).filter((e) => !(config.hideOptional && e.optional));
  const show = String(config.show ?? "all");
  const showPast = Boolean(config.showPast);
  const days = mergeAgenda(show === "tasks" ? [] : events, show === "events" ? [] : actions.tasks, now, actions.drag?.active ? nextDays(now) : [], showPast);
  const next = days.flatMap((d) => d.items).find((i) => i.kind === "event" && !i.event.allDay && eventState(i.event, now) !== "past");
  const nextId = next?.kind === "event" ? next.event.id : null;
  // Counted from all tasks: the title bar still warns while the list shows only events.
  const overdue = groupTasks(actions.tasks, now).find((g) => g.overdue)?.tasks.length ?? 0;
  const failed = data?.failed ?? [];
  const overdueOpen = Boolean(config.overdueOpen);

  useEffect(() => {
    if (error && !data) setAttention("warn", "Agenda unavailable");
    else if (overdue) setAttention("warn", `${overdue} overdue task${overdue > 1 ? "s" : ""}`);
    else if (failed.length) setAttention("warn", "Agenda partly unavailable");
    else setAttention("ok");
  }, [overdue, error, data, failed.length]);

  const rows = (d: AgendaDay) => {
    const out = d.items.map((i) =>
      i.kind === "event" ? (
        <EventRow
          key={i.event.id}
          event={i.event}
          day={d.key}
          next={i.event.id === nextId}
          now={now}
          popover={popover}
          onOpenUrl={openUrl}
          prep={findPrep(data?.prep ?? null, i.event, now)}
        />
      ) : (
        <TaskRow key={i.task.id} task={i.task} actions={actions} colors={data?.colors ?? {}} now={now} />
      ),
    );
    const line = d.key === isoDay(now) ? nowIndex(d.items, now) : -1;
    if (line >= 0) {
      out.splice(line, 0, <div key="now" className="agenda-now">{now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</div>);
    }
    return out;
  };

  return (
    <TaskPanel
      actions={actions}
      className="agenda"
      header={
        <div className="agenda-filters">
          <Segmented
            options={Object.entries(RANGES).map(([key, r]) => [key, r.label])}
            active={Object.keys(RANGES).find((k) => RANGES[k] === range)}
            onPick={(key) => setConfig({ range: key })}
          />
          <Segmented options={Object.entries(SHOW)} active={show} onPick={(key) => setConfig({ show: key })} />
        </div>
      }
      footer={
        <Button
          variant="ghost"
          size="icon-xs"
          className={cn("agenda-refresh cursor-pointer appearance-none border-0 bg-transparent p-0 text-muted-foreground hover:bg-white/10 dark:hover:bg-white/10 hover:text-foreground", loading && "spinning")}
          title="Refresh"
          aria-label="Refresh"
          disabled={loading}
          onClick={refresh}
        >
          <RefreshCw />
        </Button>
      }
    >
      {error && !data && <div className="status-msg">⚠︎ {error}</div>}
      {!error && !data && <div className="status-msg">Loading…</div>}
      {[...failed, ...(openError ? [openError] : [])].map((f) => (
        <div key={f} className="status-msg">⚠︎ {f}</div>
      ))}
      {show !== "events" && (
        <PendingTasks
          actions={actions}
          colors={data?.colors ?? {}}
          hidden={Boolean(config.pendingHidden)}
          onToggle={(pendingHidden) => setConfig({ pendingHidden })}
        />
      )}
      {data && !failed.length && days.length === 0 && (show === "events" || actions.pending.length === 0) && (
        <div className="status-msg">All clear</div>
      )}
      {days.map((d) => (
        <TaskDayGroup
          key={d.key}
          group={d}
          actions={actions}
          colors={data?.colors ?? {}}
          now={now}
          overdueOpen={overdueOpen}
          onToggleOverdue={() => setConfig({ overdueOpen: !overdueOpen })}
          onLabelClick={() => openUrl(fantasticalDayUrl(d.key))}
          note={<FreeTime events={events} day={d} now={now} popover={popover} />}
        >
          {(!d.overdue || overdueOpen) && rows(d)}
        </TaskDayGroup>
      ))}
    </TaskPanel>
  );
}

/**
 * Quiet text-only tabs: unstyled Radix tabs (arrow keys move between options) under the original
 * `.agenda-segmented` CSS, so the look stays pixel-identical. Picking one calls onPick; the caller owns the value.
 */
export function Segmented({ options, active, onPick }: { options: [string, string][]; active?: string; onPick: (key: string) => void }) {
  return (
    <Tabs.Root value={active} onValueChange={onPick} className="contents">
      <Tabs.List className="agenda-segmented">
        {options.map(([key, label]) => (
          <Tabs.Trigger key={key} value={key}>
            {label}
          </Tabs.Trigger>
        ))}
      </Tabs.List>
    </Tabs.Root>
  );
}

type FreeData = { kind: "free"; label: string; slots: Slot[]; events: CalEvent[] };

/** How much of the day's 9-3 window is still free; click to see the blocks. Overdue and No date aren't real days. */
function FreeTime({ events, day, now, popover }: { events: CalEvent[]; day: AgendaDay; now: Date; popover: ReturnType<typeof usePopover> }) {
  const slots = day.overdue || day.key === "~" ? null : freeSlots(events, day.key, now);
  if (slots === null) return null;
  const minutes = slots.reduce((sum, s) => sum + slotMinutes(s), 0);
  const key = `free:${day.key}`;
  const isOpen = popover.openKey === key;
  // Events that fall in the window, so the popover can show what sits between the blocks.
  const from = slots[0]?.start ?? 0;
  const to = slots[slots.length - 1]?.end ?? Infinity;
  const busy = events.filter((e) => !e.allDay && e.end > from && e.start < to && isoDay(new Date(e.start)) === day.key);
  return (
    <button
      className={`agenda-free${isOpen ? " open" : ""}`}
      title="Free time between 9 AM and 3 PM"
      onClick={(ev) =>
        isOpen ? popover.close() : popover.open(key, ev.currentTarget, { kind: "free", label: day.label, slots, events: busy } satisfies FreeData)
      }
    >
      {freeLabel(minutes)}
    </button>
  );
}

const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** The day's free blocks in order, with the events between them dimmed. */
function FreePopover({ data }: { data: FreeData }) {
  const total = data.slots.reduce((sum, s) => sum + slotMinutes(s), 0);
  const rows: { at: number; slot?: Slot; event?: CalEvent }[] = [
    ...data.slots.map((s) => ({ at: s.start, slot: s })),
    ...data.events.map((e) => ({ at: e.start, event: e })),
  ].sort((a, b) => a.at - b.at);
  return (
    <div className="cal-details">
      <div className="cal-details-title">Free time · {data.label}</div>
      <div className="cal-detail-line">{freeLabel(total)} between 9 AM and 3 PM</div>
      <div className="agenda-free-list">
        {rows.map((r) =>
          r.slot ? (
            <div key={`s${r.at}`} className="agenda-free-slot">
              <span>{clock(r.slot.start)} – {clock(r.slot.end)}</span>
              <span className="agenda-free-len">{durationLabel(slotMinutes(r.slot))}</span>
            </div>
          ) : (
            <div key={`e${r.event!.id}`} className="agenda-free-busy">
              <span className="cal-dot" style={{ background: r.event!.color || "currentColor" }} />
              <span className="agenda-free-busy-title">{r.event!.title}</span>
              <span>{startTime(r.event!)}</span>
            </div>
          ),
        )}
      </div>
    </div>
  );
}

/** Agenda popovers: a free-time breakdown, or an event's details as in the Calendar widget. */
function AgendaPopover(props: PopoverProps) {
  const data = props.data as FreeData | { kind?: undefined };
  return data.kind === "free" ? <FreePopover data={data} /> : <EventPopover {...props} />;
}

export const agendaWidget: WidgetModule = {
  type: "agenda",
  name: "Agenda",
  icon: "🗓️",
  description: "Your events and tasks together, by day",
  look: "panel",
  defaults: { title: "Agenda", w: 340, h: 560, config: { range: "today", calendars: [], intervalSec: 60 } },
  fields: [
    calendarsField,
    { key: "hideOptional", label: "Hide optional events", kind: "toggle", help: "Events you're optional on or RSVP'd Maybe to." },
    showPastField,
    { key: "intervalSec", label: "Refresh every (seconds)", kind: "number", min: 15, max: 3600 },
    claudeFolderField,
  ],
  component: AgendaWidget,
  popover: AgendaPopover,
};
