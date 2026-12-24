import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { usePopover } from "../sdk/popover";
import { subscribe } from "../sdk/events";
import { useSource } from "../sdk/useSource";
import { Segmented } from "./AgendaWidget";
import {
  type Action,
  HABITS_CHANGED,
  type Habit,
  LEVEL_NAMES,
  type View,
  VIEWS,
  applyAction,
  completedDays,
  countOn,
  dayKey,
  fetchGrid,
  fetchHerds,
  NO_HERD,
  type Teammate,
  habitColor,
  habitIcon,
  isDone,
  isDue,
  sendAction,
  viewDays,
  weekLevels,
  weekOf,
  weeklyGoal,
} from "./habitherd";
import type { PopoverProps, WidgetModule, WidgetProps } from "./types";

type PopoverData = { habit: Habit; date: string };
type Popover = ReturnType<typeof usePopover>;
type Act = (habit: Habit, date: string, action: Action) => void;

const message = (e: unknown) => String(e instanceof Error ? e.message : e);

function dayLabel(date: string) {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
}

/** Like HabitHerd's grid: an empty day completes in one click; a completed day opens its details. */
function HabitCell({ habit, day, level, today, popover, act }: { habit: Habit; day: Date; level: number; today: string; popover: Popover; act?: Act }) {
  const date = dayKey(day);
  const count = countOn(habit, date);
  const note = habit.completionNotes[date];
  const classes = ["habit-cell", count > 0 && "done", date === today && "today", !isDue(habit, day) && "off", note && "noted"];
  const title = [`${habit.name}, ${dayLabel(date)}`, note].filter(Boolean).join("\n");
  // A teammate's day: shown, not editable.
  if (!act)
    return <span className={[...classes, "readonly"].filter(Boolean).join(" ")} style={{ "--habit": habitColor(habit.color, level) } as React.CSSProperties} title={title} />;
  return (
    <button
      className={classes.filter(Boolean).join(" ")}
      style={{ "--habit": habitColor(habit.color, level) } as React.CSSProperties}
      disabled={date > today}
      title={title}
      onClick={(e) => {
        if (count === 0) act(habit, date, habit.trackingMode === "COUNT" ? "increment" : "toggle");
        else popover.open(`${habit.id}:${date}`, e.currentTarget, { habit, date } satisfies PopoverData);
      }}
    />
  );
}

/** Tinted like HabitHerd's: the level's shade, with a white glyph once that shade turns dark. */
function HabitIcon({ habit, level }: { habit: Habit; level: number }) {
  const Icon = habitIcon(habit.icon);
  return (
    <span
      className={level >= 3 ? "habit-icon dark" : "habit-icon"}
      style={{ "--habit": habitColor(habit.color, level) } as React.CSSProperties}
    >
      <Icon size={14} />
    </span>
  );
}

function HabitLabel({ habit, level }: { habit: Habit; level: number }) {
  return (
    <span className="habit-label">
      <span className="habit-name" title={habit.name}>
        {habit.name}
      </span>
      <span className="habit-level" title={LEVEL_NAMES[level]}>
        Lvl {level}
      </span>
    </span>
  );
}

function TodayList({ habits, day, now, popover, act }: { habits: Habit[]; day: Date; now: Date; popover: Popover; act?: Act }) {
  const date = dayKey(day);
  if (!habits.length) return <div className="status-msg">Nothing due today</div>;
  return (
    <>
      {habits.map((h) => {
        const level = weekLevels(h, [day], now).get(weekOf(day)) ?? 0;
        return (
          <div className={isDone(h, date) ? "habit-row done" : "habit-row"} key={h.id}>
            <HabitCell habit={h} day={day} level={level} today={date} popover={popover} act={act} />
            <HabitIcon habit={h} level={level} />
            <HabitLabel habit={h} level={level} />
            {h.trackingMode === "COUNT" && (
              <>
                <span className="habit-progress">{h.dailyTarget ? `${countOn(h, date)}/${h.dailyTarget}` : countOn(h, date)}</span>
                {act && (
                  <button className="habit-add" title="Add one" onClick={() => act(h, date, "increment")}>
                    +
                  </button>
                )}
              </>
            )}
            {h.currentStreak > 0 && (
              <span className="habit-streak" title={`${h.currentStreak}-week streak`}>
                {h.currentStreak}w
              </span>
            )}
          </div>
        );
      })}
    </>
  );
}

function HabitGrid({ view, habits, days, now, popover, act, head = true }: { view: View; habits: Habit[]; days: Date[]; now: Date; popover: Popover; act?: Act; head?: boolean }) {
  const today = dayKey(now);
  const columns = { "--days": days.length } as React.CSSProperties;
  return (
    <div className={`habit-grid ${view}`} style={columns}>
      {view === "week" && head && (
        <div className="habit-grid-row habit-grid-head">
          <span />
          <span className="habit-cells">
            {days.map((d) => (
              <span key={dayKey(d)} className={dayKey(d) === today ? "today" : undefined}>
                {d.toLocaleDateString(undefined, { weekday: "narrow" })}
              </span>
            ))}
          </span>
          <span className="habit-progress" />
        </div>
      )}
      {habits.map((h) => {
        const done = completedDays(h, days);
        const levels = weekLevels(h, days, now);
        return (
          <div className="habit-grid-row" key={h.id}>
            <span className="habit-title">
              <HabitIcon habit={h} level={levels.get(weekOf(now)) ?? 0} />
              <HabitLabel habit={h} level={levels.get(weekOf(now)) ?? 0} />
            </span>
            <span className="habit-cells">
              {days.map((d) => (
                <HabitCell key={dayKey(d)} habit={h} day={d} level={levels.get(weekOf(d)) ?? 0} today={today} popover={popover} act={act} />
              ))}
            </span>
            <span className="habit-progress" title={view === "week" ? "Days done of this week's goal" : "Days done this month"}>
              {view === "week" ? `${done}/${weeklyGoal(h)}` : done}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/** How a set of habits is doing in the view: today's due habits done, or this week's goals met. */
function progress(view: View, habits: Habit[], days: Date[], today: string): string | null {
  if (view === "today") {
    const due = habits.filter((h) => isDue(h, days[0]));
    return `${due.filter((h) => isDone(h, today)).length} of ${due.length} done`;
  }
  if (view === "week") return `${habits.filter((h) => completedDays(h, days) >= weeklyGoal(h)).length} of ${habits.length} goals met`;
  return null;
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("");

function Avatar({ name, image }: { name: string; image: string | null }) {
  const [failed, setFailed] = useState(false);
  if (image && !failed) return <img src={image} alt="" className="size-5 flex-none rounded-full object-cover" onError={() => setFailed(true)} />;
  return <span className="grid size-5 flex-none place-items-center rounded-full bg-accent text-[9px] font-medium text-muted-foreground">{initials(name)}</span>;
}

/** A teammate's habits under a header with their name and progress, like HabitHerd's team grid. */
function TeammateSection({ mate, view, days, now, popover, first }: { mate: Teammate; view: View; days: Date[]; now: Date; popover: Popover; first?: boolean }) {
  const today = dayKey(now);
  const due = view === "today" ? mate.habits.filter((h) => isDue(h, days[0])) : mate.habits;
  const summary = mate.habits.length ? progress(view, mate.habits, days, today) : null;
  return (
    <section className={cn("habit-mate", first ? "mt-4" : "mt-3 border-0 border-t border-solid border-white/10 pt-2.5")}>
      <div className="mb-1.5 flex items-center gap-2">
        <Avatar name={mate.name} image={mate.image} />
        <span className="min-w-0 flex-1 truncate text-xs font-medium">{mate.name}</span>
        {summary && <span className="habit-mate-progress flex-none text-xs text-muted-foreground tabular-nums">{summary}</span>}
      </div>
      {!mate.habits.length ? (
        <div className="status-msg">No shared habits</div>
      ) : view === "today" ? (
        <TodayList habits={due} day={days[0]} now={now} popover={popover} />
      ) : (
        <HabitGrid view={view} habits={mate.habits} days={days} now={now} popover={popover} head={false} />
      )}
    </section>
  );
}

// Habits for today, this week or this month. Click an empty day to complete it, a completed day
// for its count and note. Teammates in the chosen herd follow, read-only. Key: HABITHERD_API_KEY in ~/.config/talos/.env.
function HabitHerdWidget({ config, setConfig, setAttention }: WidgetProps) {
  const view = (String(config.view) in VIEWS ? config.view : "today") as View;
  const intervalSec = Math.max(60, Number(config.intervalSec ?? 300));
  const now = new Date();
  const today = dayKey(now);
  const days = viewDays(view, now);
  const from = dayKey(days[0]);
  const to = dayKey(days[days.length - 1]);
  const herd = typeof config.herd === "string" ? config.herd : undefined;
  const { data: grid, error, refresh } = useSource(() => fetchGrid(from, to, herd), { intervalSec, key: `${from}:${to}:${herd ?? ""}` });
  const data = grid?.mine;
  /** Completions made here, shown until the next fetch confirms them. */
  const [local, setLocal] = useState<Habit[] | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const popover = usePopover("habitherd");
  const habits = local ?? data;

  useEffect(() => setLocal(null), [grid]);
  useEffect(() => subscribe(HABITS_CHANGED, refresh), [refresh]);
  useEffect(() => {
    if (error && !data) setAttention("warn", "HabitHerd check failed");
    else setAttention("ok");
  }, [error, data]);

  const act: Act = (habit, date, action) => {
    setActionError(null);
    setLocal((habits ?? []).map((h) => (h.id === habit.id ? applyAction(h, date, action) : h)));
    sendAction(habit.id, date, action).catch((e) => {
      setLocal(null);
      setActionError(message(e));
    });
  };

  const due = (habits ?? []).filter((h) => isDue(h, days[0]));
  const summary = progress(view, habits ?? [], days, today);

  return (
    <div className="habits">
      <div className="agenda-filters">
        <Segmented options={Object.entries(VIEWS)} active={view} onPick={(key) => setConfig({ view: key })} />
        {habits && summary && <span className="agenda-free">{summary}</span>}
      </div>
      <div className="habits-body">
        {error && !habits && <div className="status-msg">⚠︎ {error}</div>}
        {!error && !habits && <div className="status-msg">Loading…</div>}
        {actionError && <div className="status-msg">⚠︎ {actionError}</div>}
        {habits &&
          (view === "today" ? (
            <TodayList habits={due} day={days[0]} now={now} popover={popover} act={act} />
          ) : (
            <HabitGrid view={view} habits={habits} days={days} now={now} popover={popover} act={act} />
          ))}
        {grid && grid.herds.length > 1 && (
          <div className="habit-herds mt-3 flex flex-wrap gap-1 border-0 border-t border-solid border-white/10 pt-2.5">
            {grid.herds.map((h) => (
              <button
                key={h.value}
                className={cn(
                  "habit-herd cursor-pointer appearance-none rounded-full border-0 px-2.5 py-0.5 text-xs",
                  h.value === grid.herd ? "bg-accent text-foreground" : "bg-transparent text-muted-foreground hover:text-foreground",
                )}
                aria-pressed={h.value === grid.herd}
                onClick={() => setConfig({ herd: h.value })}
              >
                {h.label}
              </button>
            ))}
          </div>
        )}
        {grid?.teammates.map((mate, i) => (
          <TeammateSection key={mate.userId} mate={mate} view={view} days={days} now={now} popover={popover} first={i === 0 && grid.herds.length > 1} />
        ))}
      </div>
    </div>
  );
}

function CompletionDetails({ data, close }: { data: PopoverData; close: () => void }) {
  const { date } = data;
  const [habit, setHabit] = useState(data.habit);
  const [error, setError] = useState<string | null>(null);
  const initialNote = data.habit.completionNotes[date] ?? "";
  const [note, setNote] = useState(initialNote);
  const draft = useRef(initialNote);
  const saved = useRef(initialNote);
  const count = countOn(habit, date);

  const run = (action: Action, text?: string) => {
    const next = applyAction(habit, date, action, text);
    setHabit(next);
    setError(null);
    return sendAction(habit.id, date, action, text).catch((e) => {
      setHabit(habit);
      setError(message(e));
      throw e;
    });
  };

  const saveNote = () => {
    const text = draft.current.trim();
    if (text === saved.current) return;
    saved.current = text;
    sendAction(data.habit.id, date, "update-note", text).catch((e) => setError(message(e)));
  };
  // Escape and picking another day close without a blur.
  useEffect(() => saveNote, []);

  // The note goes with the completion, and the server rejects notes on a day with none.
  const remove = (action: Action) => {
    draft.current = saved.current;
    run(action).then(close, () => {});
  };

  return (
    <div className="habit-details">
      <div className="habit-details-title">{habit.name}</div>
      <div className="cal-detail-line">{dayLabel(date)}</div>
      {habit.trackingMode === "COUNT" && (
        <div className="habit-count">
          <button title="Remove one" onClick={() => (count > 1 ? run("decrement").catch(() => {}) : remove("decrement"))}>
            −
          </button>
          <span>{habit.dailyTarget ? `${count}/${habit.dailyTarget}` : count}</span>
          <button title="Add one" onClick={() => run("increment").catch(() => {})}>
            +
          </button>
        </div>
      )}
      <textarea
        value={note}
        maxLength={500}
        placeholder="Add a note…"
        onChange={(e) => {
          draft.current = e.target.value;
          setNote(e.target.value);
        }}
        onBlur={saveNote}
      />
      {error && <div className="cal-detail-line">⚠︎ {error}</div>}
      <button className="habit-clear" onClick={() => remove("clear")}>
        Mark not done
      </button>
    </div>
  );
}

// The host keeps one popover mounted across requests, so each day needs its own state.
function HabitPopover({ data, close }: PopoverProps) {
  const d = data as PopoverData;
  return <CompletionDetails key={`${d.habit.id}:${d.date}`} data={d} close={close} />;
}

export const habitHerdWidget: WidgetModule = {
  type: "habitherd",
  name: "HabitHerd",
  icon: "🐐",
  description: "Your habits and your herd's for today, this week or this month; check off and add notes",
  look: "panel",
  defaults: { title: "Habits", w: 360, h: 280, config: { view: "today", intervalSec: 300 } },
  fields: [
    {
      key: "herd",
      label: "Herd",
      kind: "select",
      options: [
        { value: "", label: "Newest herd" },
        { value: NO_HERD, label: "Just me" },
      ],
      loadOptions: fetchHerds,
      help: "Teammates' habits show below yours. Their private habits stay hidden.",
    },
    {
      key: "intervalSec",
      label: "Refresh every (seconds)",
      kind: "number",
      min: 60,
      max: 3600,
      help: "Needs HABITHERD_API_KEY in ~/.config/talos/.env.",
    },
  ],
  component: HabitHerdWidget,
  popover: HabitPopover,
};
