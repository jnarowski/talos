import { Plus, X } from "lucide-react";
import { type DragEvent, type ReactNode, useState } from "react";
import { cn } from "@/lib/utils";
import { PlanTaskLine, TaskCheck, type TaskLook, TaskWhen, TaskWhy, TitleButton } from "./TaskItem";
import type { TaskActions } from "./TaskList";
import { dragTask, dragged } from "./dragTask";
import { Estimate } from "./Estimate";
import { IconButton, plainButton, textField } from "./planUi";
import { type DayPlan, type PlanTask, clock, duration, shortDay, weekday } from "./weekPlan";

/** A day (YYYY-MM-DD), this week without a day, or next week. */
export type View = string | "next";

type StripItem = { view: View; name: string; detail: ReactNode; tasks: number; droppable: boolean; dim?: boolean };

/** Highlights while a task is dragged over, and hands over its id on drop. */
function useDrop(onDrop: (id: string) => void, enabled = true) {
  const [over, setOver] = useState(false);
  if (!enabled) return { over: false, props: {} };
  return {
    over,
    props: {
      onDragOver: (e: DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "move";
        setOver(true);
      },
      onDragLeave: () => setOver(false),
      onDrop: (e: DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        setOver(false);
        const id = e.dataTransfer.getData("text/plain");
        if (id) onDrop(id);
      },
    },
  };
}

function StripDay({ item, on, dragging, onOpen, onDrop }: { item: StripItem; on: boolean; dragging: boolean; onOpen: () => void; onDrop: (id: string) => void }) {
  const drop = useDrop(onDrop, item.droppable);
  return (
    <button
      type="button"
      data-view={item.view}
      aria-pressed={on}
      onClick={onOpen}
      {...drop.props}
      className={cn(
        plainButton,
        "min-w-0 rounded-lg px-2.5 py-2 outline-1 @2xl:px-3 outline-transparent transition-colors",
        // No hover background: WebKit leaves it on after a drag passes over.
        on && "bg-[#2b2822]",
        dragging && item.droppable && "outline-dashed outline-[#c9a45c]/40",
        drop.over && "bg-[#3a3020]! outline-[#c9a45c]!",
        item.dim && "opacity-50",
      )}
    >
      <span className="flex items-baseline justify-between gap-1 font-semibold text-[#f4f2ec]">
        <span className="truncate">{item.name}</span>
        {item.tasks > 0 && <span className="text-[12px] text-[#c9a45c] tabular-nums">{item.tasks}</span>}
      </span>
      <span className="mt-0.5 block truncate text-[12px] text-[#a09e97]">{item.detail}</span>
    </button>
  );
}

export function DayStrip({ items, view, dragging, onOpen, onDrop }: { items: StripItem[]; view: View; dragging: boolean; onOpen: (v: View) => void; onDrop: (id: string, v: View) => void }) {
  return (
    // The last one has the longest name.
    <div className="-mx-2.5 grid gap-1 @2xl:-mx-3" style={{ gridTemplateColumns: items.map((i) => (i.view === "next" ? "minmax(0, 1.6fr)" : "minmax(0, 1fr)")).join(" ") }}>
      {items.map((item) => (
        <StripDay key={item.view} item={item} on={item.view === view} dragging={dragging} onOpen={() => onOpen(item.view)} onDrop={(id) => onDrop(id, item.view)} />
      ))}
    </div>
  );
}

type CardProps = { task: PlanTask; selected: string | null; look: TaskLook; actions: TaskActions; hideDue?: boolean; clash?: string | null; onDropHere?: (id: string) => void };

function Card({ task: t, selected, look, actions, hideDue, clash, onDropHere }: CardProps) {
  const drop = useDrop((id) => id !== t.id && onDropHere?.(id), Boolean(onDropHere));
  return (
    <div
      data-card={t.id}
      {...dragTask(t, actions)}
      {...drop.props}
      className={cn(
        "group/card my-1 flex cursor-grab items-start gap-2.5 rounded-lg bg-[#3a3020] px-3 py-2 leading-[1.35] text-[#f8edd6]",
        dragged,
        selected === t.id && "outline-1 outline-solid outline-[#c9a45c]",
        drop.over && "shadow-[0_-2px_0_#c9a45c]",
      )}
    >
      <PlanTaskLine
        task={t}
        title={<TitleButton>{t.title}</TitleButton>}
        today={look.today}
        colors={look.colors}
        check={<TaskCheck task={t} onComplete={actions.complete} />}
        // Planned, so its old date isn't late anymore.
        end={!hideDue && t.dueDay && t.dueDay >= look.today && <TaskWhen task={t} today={look.today} />}
        onOpen={() => actions.open(t.id)}
      >
        <TaskWhy task={t} goalTitle={look.goalTitle} />
        {clash && <span className="mt-0.5 block text-[12px] text-[#e5674e]">Overlaps {clash}</span>}
      </PlanTaskLine>
      <Estimate title={t.title} minutes={t.minutes} guessed={t.guessed} className="text-[#d3bf94]" onChange={(m) => actions.setMinutes(t.id, m)} />
      <IconButton
        label={`Remove ${t.title} from the plan`}
        className={cn("-my-0.5 -mr-1 text-[#d3bf94] opacity-50 group-hover/card:opacity-100 focus-visible:opacity-100", !actions.canRemove(t) && "invisible")}
        onClick={() => actions.remove(t.id)}
      >
        <X />
      </IconButton>
    </div>
  );
}

function Gap({ minutes, dragging, onDrop }: { minutes: number; dragging: boolean; onDrop: (id: string) => void }) {
  const drop = useDrop(onDrop);
  return (
    <div
      data-gap
      {...drop.props}
      className={cn(
        "my-1 rounded-lg px-3 py-2 text-[#8f8d86] outline-1 outline-transparent",
        minutes >= 90 && "pb-8",
        dragging && "outline-dashed outline-[#c9a45c]/40",
        drop.over && "bg-[#3a3020] text-[#f8edd6] outline-[#c9a45c]!",
      )}
    >
      {duration(minutes)} open
    </div>
  );
}

const TimeRow = ({ at, children }: { at: string; children: ReactNode }) => (
  <div className="grid grid-cols-[52px_minmax(0,1fr)]">
    <span className="pt-3 text-[12px] leading-[19.5px] text-[#807e77] tabular-nums">{at}</span>
    {children}
  </div>
);

type Shared = { selected: string | null; look: TaskLook; actions: TaskActions; dragging: boolean };

export function DayView({ plan, calendar, past, onDrop, selected, look, actions, dragging }: Shared & { plan: DayPlan; calendar: "ready" | "loading" | "failed"; past: boolean; onDrop: (id: string, at?: number) => void }) {
  const drop = useDrop((id) => onDrop(id), !past);
  const meetings = calendar !== "ready" ? (calendar === "failed" ? "Meetings didn’t load." : "Loading meetings…") : plan.meetings ? `${plan.meetings} meeting${plan.meetings === 1 ? "" : "s"}, ${duration(plan.meetingMinutes)}.` : "No meetings.";
  const tasks = plan.taskMinutes ? `Tasks, ${duration(plan.taskMinutes)}.` : "No tasks yet.";
  const card = { selected, look, actions };
  const open = plan.gaps.reduce((sum, g) => sum + g.end - g.start, 0);
  return (
    <div {...drop.props} data-day={plan.day}>
      <p className="m-0 mb-5 text-[#a09e97]">
        <span className="font-semibold text-[#f4f2ec]">
          {weekday(plan.day)}, {shortDay(plan.day)}
        </span>
        <span className="ml-3">
          {plan.closed ? "Closed. " : ""}
          {meetings} {tasks}
        </span>
        {plan.allDay.length > 0 && <span className="ml-1">{plan.allDay.join(", ")}.</span>}
      </p>
      {plan.untimed.length > 0 && (
        <TimeRow at="No time">
          <div>
            {plan.untimed.map((t) => (
              <Card key={t.id} task={t} hideDue={t.dueDay === plan.day} {...card} />
            ))}
            {calendar === "ready" && !past && !plan.closed && (
              <p data-fit className={cn("mt-1 mb-2 px-3 text-[12px] text-[#a09e97]", plan.overMinutes > 0 && "text-[#e5674e]")}>
                {duration(plan.untimedMinutes)} of untimed tasks{open ? ` still need to fit in ${duration(open)}` : ", and no open time left"}
              </p>
            )}
          </div>
        </TimeRow>
      )}
      {plan.rows.map((r) => {
        if (r.kind === "event") {
          return (
            <TimeRow key={`e-${r.id}-${r.start}`} at={clock(r.start)}>
              <div
                className={cn(
                  "my-1 flex justify-between gap-3 border-0 border-l-2 border-solid border-[#4f7fae] py-2 pr-11 pl-2.5 text-[#c9c6be]",
                  r.optional && "border-dotted border-[#5b5952] text-[#8f8d86]",
                )}
              >
                <span className="min-w-0 truncate">{r.title}</span>
                <span className="shrink-0 px-1 text-[#a09e97] tabular-nums">{r.optional ? "optional" : duration(r.end - r.start)}</span>
              </div>
            </TimeRow>
          );
        }
        if (r.kind === "free") {
          return (
            <TimeRow key={`f-${r.start}`} at={clock(r.start)}>
              <Gap minutes={r.end - r.start} dragging={dragging} onDrop={(id) => onDrop(id, r.start)} />
            </TimeRow>
          );
        }
        return (
          <TimeRow key={r.task.id} at={clock(r.start)}>
            <Card task={r.task} hideDue={r.task.dueDay === plan.day} clash={r.clash} onDropHere={(id) => onDrop(id, r.start)} {...card} />
          </TimeRow>
        );
      })}
    </div>
  );
}

/** Next week: tasks without a place in a day. */
export function LooseView({ title, hint, tasks, onDrop, selected, look, actions, dragging }: Shared & { title: string; hint: string; tasks: PlanTask[]; onDrop: (id: string) => void }) {
  const drop = useDrop(onDrop);
  return (
    <div {...drop.props} className="rounded-lg">
      <p className="m-0 mb-5 text-[#a09e97]">
        <span className="mr-3 font-semibold text-[#f4f2ec]">{title}</span>
        {hint}
      </p>
      {tasks.map((t) => (
        <Card key={t.id} task={t} selected={selected} look={look} actions={actions} />
      ))}
      {(tasks.length === 0 || dragging) && (
        <div
          className={cn(
            "my-1 rounded-lg px-3 py-6 text-center text-[#8f8d86] outline-1 outline-dashed outline-white/10",
            dragging && "outline-[#c9a45c]/40",
            drop.over && "bg-[#3a3020] text-[#f8edd6] outline-[#c9a45c]!",
          )}
        >
          Drag a task here, or press + on one.
        </div>
      )}
    </div>
  );
}

/** Type a task that isn't in Todoist yet. */
export function NewTaskField({ where, className, onAdd }: { where: string; className?: string; onAdd: (title: string) => void }) {
  const [text, setText] = useState("");
  return (
    <div className={cn("relative mt-2", className)}>
      <Plus className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-[#807e77]" />
      <input
        aria-label="New task"
        placeholder={`New task for ${where}`}
        value={text}
        className={cn(textField, "w-full rounded-lg bg-transparent py-2 pr-3 pl-9")}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.nativeEvent.isComposing || !text.trim()) return;
          onAdd(text.trim());
          setText("");
        }}
      />
    </div>
  );
}
