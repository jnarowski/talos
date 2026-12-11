import { Check, ChevronLeft, ChevronRight, Flame } from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { useSource } from "../sdk/useSource";
import { Segmented } from "@/components/Segmented";
import { dayKey } from "./habitherd";
import {
  type ActivityDay,
  type DayStatus,
  DEFAULT_GOALS,
  DEFAULT_KEY_RING,
  type Ring,
  type Goals,
  RINGS,
  RING_META,
  type View,
  VIEWS,
  dayStatus,
  fetchActivity,
  historyStart,
  isClosed,
  progress,
  ringValue,
  shiftAnchor,
  streak,
  viewDays,
} from "./rings";
import type { WidgetModule, WidgetProps } from "./types";

/** Concentric rings, outermost first. `day` undefined draws empty tracks (a future day). */
function Rings({ day, goals, size }: { day: ActivityDay | undefined; goals: Goals; size: number }) {
  const stroke = size * 0.11;
  const gap = stroke * 0.18;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="shrink-0 -rotate-90">
      {RINGS.map((ring, i) => {
        const r = size / 2 - stroke / 2 - i * (stroke + gap);
        const length = 2 * Math.PI * r;
        const p = Math.min(progress(day, ring, goals), 1);
        const color = RING_META[ring].color;
        return (
          <g key={ring} className={`ring-${ring}`}>
            <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeOpacity={0.2} strokeWidth={stroke} />
            {p > 0 && (
              <circle
                cx={size / 2}
                cy={size / 2}
                r={r}
                fill="none"
                stroke={color}
                strokeWidth={stroke}
                strokeLinecap="round"
                strokeDasharray={`${p * length} ${length}`}
              />
            )}
          </g>
        );
      })}
    </svg>
  );
}

const fmt = (n: number) => Math.round(n).toLocaleString();
/** A closed day is green whichever ring counts, so a good month reads green. */
const CLOSED = "#30d158";

function DayView({ day, goals, keyRing, isToday }: { day: ActivityDay | undefined; goals: Goals; keyRing: Ring; isToday: boolean }) {
  const key = RING_META[keyRing];
  const closed = isClosed(day, goals, keyRing);
  const short = `${fmt(Math.max(goals[keyRing] - ringValue(day, keyRing), 0))} ${key.unit}`;
  return (
    <div className="flex h-full items-center gap-4">
      <Rings day={day} goals={goals} size={104} />
      <div className="flex min-w-0 flex-col gap-1.5">
        <div className="rings-verdict flex items-center gap-1 text-[11px] font-medium" style={closed ? { color: CLOSED } : undefined}>
          {closed ? <Check size={12} strokeWidth={3} /> : null}
          <span className={cn(!closed && "text-muted-foreground")}>{closed ? `${key.label} closed` : isToday ? `${short} to close ${key.label}` : `${key.label} missed by ${short}`}</span>
        </div>
        {RINGS.map((ring) => {
          const { label, unit, color } = RING_META[ring];
          return (
            <div key={ring} className="rings-stat leading-tight">
              <div className="text-[11px] text-muted-foreground">
                {unit === label.toLowerCase() ? label : `${label} · ${unit}`}
              </div>
              <div className="flex items-center gap-1 whitespace-nowrap text-[15px] font-semibold tabular-nums" style={{ color }}>
                <span>
                  {fmt(ringValue(day, ring))}
                  <span className="font-normal text-muted-foreground">/{fmt(goals[ring])}</span>
                </span>
                {progress(day, ring, goals) >= 1 && <Check className="ring-met" size={13} strokeWidth={3} />}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

type GridProps = { days: Date[]; byDate: Map<string, ActivityDay>; goals: Goals; keyRing: Ring; today: string };

/** Each ring's goal per day as a dot: filled in the ring's colour when met, an outline when not. */
function WeekView({ days, byDate, goals, keyRing, today }: GridProps) {
  const cols = { gridTemplateColumns: "auto repeat(7, minmax(0, 1fr)) auto" };
  const past = days.filter((d) => dayKey(d) <= today);
  /** The day picked for the bottom line; null shows today when this week holds it. */
  const [selected, setSelected] = useState<string | null>(null);
  const todayCol = days.findIndex((d) => dayKey(d) === today);
  const shown = selected ?? (todayCol >= 0 ? today : null);
  const shownCol = days.findIndex((d) => dayKey(d) === shown);
  const shownDay = shown ? byDate.get(shown) : undefined;
  return (
    <div className="flex flex-col gap-2">
      <div className="rings-week relative isolate grid items-center gap-x-1 gap-y-1.5 pt-1" style={cols}>
        {/* The shown day's column, from its weekday down through its goal dots; absolute, so it takes no grid cell. */}
        {shownCol >= 0 && (
          <span
            className="rings-today-col pointer-events-none absolute -inset-y-1 inset-x-0 -z-10 rounded-md bg-foreground/[0.06]"
            style={{ gridColumn: `${shownCol + 2} / span 1`, gridRow: "1 / span 6" }}
          />
        )}
        {/* A click target over each past day's whole column: pick it for the bottom line, or click again to go back. */}
        {days.map((d, i) => {
          const key = dayKey(d);
          if (key > today) return null;
          return (
            <button
              key={`pick-${key}`}
              className="rings-pick absolute -inset-y-1 inset-x-0 z-10 cursor-pointer rounded-md border-0 bg-transparent p-0 hover:bg-foreground/[0.04]"
              style={{ gridColumn: `${i + 2} / span 1`, gridRow: "1 / span 6" }}
              title={d.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" })}
              onClick={() => setSelected(shown === key ? null : key)}
            />
          );
        })}
        <span />
        {days.map((d) => (
          <span key={dayKey(d)} className={cn("text-center text-[11px] text-muted-foreground", dayKey(d) === today && "font-semibold text-foreground")}>
            {d.toLocaleDateString(undefined, { weekday: "narrow" })}
          </span>
        ))}
        <span />
        <span />
        {days.map((d) => {
          const key = dayKey(d);
          const data = key <= today ? byDate.get(key) : undefined;
          const status = dayStatus(key, today, data, goals, keyRing);
          return (
            <span key={key} className={cn("rings-day flex justify-center", status, status === "future" && "opacity-15")}>
              <Rings day={data} goals={goals} size={24} />
            </span>
          );
        })}
        <span />
        <span className="h-1.5" style={{ gridColumn: "1 / -1" }} />
        {RINGS.map((ring) => {
          const { label, unit, color } = RING_META[ring];
          const met = past.filter((d) => progress(byDate.get(dayKey(d)), ring, goals) >= 1).length;
          return [
            <span key={`${ring}-label`} className={cn("pr-1 text-[11px]", ring === keyRing ? "font-semibold text-foreground" : "text-muted-foreground")}>
              {label}
            </span>,
            ...days.map((d) => {
              const key = dayKey(d);
              if (key > today) return <span key={`${ring}-${key}`} />;
              const day = byDate.get(key);
              const done = progress(day, ring, goals) >= 1;
              return (
                <span key={`${ring}-${key}`} className="flex justify-center" title={`${label}: ${fmt(ringValue(day, ring))}/${fmt(goals[ring])} ${unit}`}>
                  <span
                    className={cn("rings-goal size-2.5 rounded-full", done ? "met" : "unmet")}
                    style={done ? { background: color } : { boxShadow: `inset 0 0 0 1.5px ${color}55` }}
                  />
                </span>
              );
            }),
            <span key={`${ring}-count`} className="pl-1 text-right text-[11px] tabular-nums text-muted-foreground" style={met ? { color } : undefined}>
              {met}/{past.length}
            </span>,
          ];
        })}
      </div>
      {shown && (
        <div className="rings-today flex items-end justify-between gap-2 border-t border-border pt-1.5 text-[11px] tabular-nums">
          <span className="rings-shown whitespace-nowrap font-semibold text-foreground">
            {shown === today ? "Today" : `${days[shownCol].toLocaleDateString(undefined, { weekday: "short" })} ${days[shownCol].getDate()}`}
          </span>
          {RINGS.map((ring) => {
            const { label, unit, color } = RING_META[ring];
            return (
              <span key={ring} className="flex flex-col whitespace-nowrap leading-tight">
                <span className={cn("rings-stat-label text-[10px]", ring === keyRing ? "font-semibold text-foreground" : "text-muted-foreground")}>{label}</span>
                <span>
                  <span className="font-semibold" style={{ color }}>
                    {fmt(ringValue(shownDay, ring))}
                  </span>
                  <span className="text-muted-foreground">
                    /{fmt(goals[ring])} {unit}
                  </span>
                </span>
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** A date inside a thin progress ring for the ring that counts; solid green once it's closed. */
function DateRing({ date, status, progress: p, color, today }: { date: number; status: DayStatus; progress: number; color: string; today: boolean }) {
  const size = 22;
  const r = size / 2 - 1.5;
  const length = 2 * Math.PI * r;
  const closed = status === "closed";
  return (
    <span className={cn("rings-date relative grid place-items-center", status === "future" && "opacity-40")} style={{ width: size, height: size }}>
      <svg width={size} height={size} className="absolute inset-0 -rotate-90">
        {closed ? (
          <circle cx={size / 2} cy={size / 2} r={size / 2} fill={CLOSED} />
        ) : (
          <>
            <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeOpacity={0.18} strokeWidth={2} />
            {p > 0 && status !== "future" && (
              <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeDasharray={`${Math.min(p, 1) * length} ${length}`} />
            )}
          </>
        )}
      </svg>
      <span className={cn("relative text-[10px] tabular-nums", closed ? "font-semibold text-black" : today ? "font-semibold text-foreground" : "text-muted-foreground")}>
        {date}
      </span>
    </span>
  );
}

function MonthView({ days, byDate, goals, keyRing, today, month }: GridProps & { month: number }) {
  const past = days.filter((d) => d.getMonth() === month && dayKey(d) <= today);
  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-7 gap-x-1 gap-y-1">
        {days.slice(0, 7).map((d) => (
          <span key={`h${dayKey(d)}`} className="text-center text-[10px] text-muted-foreground">
            {d.toLocaleDateString(undefined, { weekday: "narrow" })}
          </span>
        ))}
        {days.map((d) => {
          const key = dayKey(d);
          if (d.getMonth() !== month) return <span key={key} />;
          const data = key <= today ? byDate.get(key) : undefined;
          const status = dayStatus(key, today, data, goals, keyRing);
          return (
            <div key={key} className={cn("rings-day flex justify-center", status)} title={`${key}: ${fmt(ringValue(data, keyRing))}/${fmt(goals[keyRing])} ${RING_META[keyRing].unit}`}>
              <DateRing date={d.getDate()} status={status} progress={progress(data, keyRing, goals)} color={RING_META[keyRing].color} today={key === today} />
            </div>
          );
        })}
      </div>
      <div className="rings-month-stats flex justify-around text-[11px] tabular-nums">
        {RINGS.map((ring) => {
          const { label, color } = RING_META[ring];
          const met = past.filter((d) => progress(byDate.get(dayKey(d)), ring, goals) >= 1).length;
          return (
            <span key={ring} className="flex items-baseline gap-1" title={`Days this month ${label} was closed`}>
              <span className={cn(ring === keyRing ? "font-semibold text-foreground" : "text-muted-foreground")}>{label}</span>
              <span className="font-semibold" style={{ color }}>
                {met}
                <span className="font-normal text-muted-foreground">/{past.length}</span>
              </span>
            </span>
          );
        })}
      </div>
    </div>
  );
}

const shortDate = (d: Date) => d.toLocaleDateString(undefined, { month: "short", day: "numeric" });

/** What the pager shows: "Today", "This week", or the period paged to. */
function periodLabel(view: View, offset: number, days: Date[], anchor: Date): string {
  if (view === "day") return offset === 0 ? "Today" : offset === -1 ? "Yesterday" : anchor.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  if (view === "week") {
    if (offset === 0) return "This week";
    const [first, last] = [days[0], days[6]];
    return first.getMonth() === last.getMonth() ? `${shortDate(first)}–${last.getDate()}` : `${shortDate(first)} – ${shortDate(last)}`;
  }
  const sameYear = anchor.getFullYear() === new Date().getFullYear();
  return anchor.toLocaleDateString(undefined, sameYear ? { month: "long" } : { month: "short", year: "numeric" });
}

// Activity rings from HabitHerd's Apple Health sync: Move (active kcal), Exercise (minutes) and Steps.
// A day is closed when its key ring is (Steps unless settings pick another); the streak counts closed days in a row.
// HabitHerd doesn't sync Stand hours or Apple's own goals, so the goals are set here.
function RingsWidget({ config, setConfig, setAttention }: WidgetProps) {
  const view = (String(config.view) in VIEWS ? config.view : "day") as View;
  const intervalSec = Math.max(60, Number(config.intervalSec ?? 300));
  const goals: Goals = {
    move: Number(config.moveGoal) || DEFAULT_GOALS.move,
    exercise: Number(config.exerciseGoal) || DEFAULT_GOALS.exercise,
    steps: Number(config.stepsGoal) || DEFAULT_GOALS.steps,
  };
  const keyRing = (RINGS.includes(config.keyRing as Ring) ? config.keyRing : DEFAULT_KEY_RING) as Ring;
  const now = new Date();
  const today = dayKey(now);
  /** Days, weeks or months back from now; 0 shows the current one. */
  const [offset, setOffset] = useState(0);
  const anchor = shiftAnchor(view, now, offset);
  const days = viewDays(view, anchor);
  const recentFrom = historyStart(now);
  const { data, error } = useSource(() => fetchActivity(historyStart(new Date()), new Date()), { intervalSec, key: `rings:${today}` });
  // A period older than the recent history is fetched on its own; past days don't change, so rarely.
  const olderFrom = days[0] < recentFrom ? days[0] : null;
  const olderTo = days[days.length - 1] < recentFrom ? days[days.length - 1] : recentFrom;
  const older = useSource(() => (olderFrom ? fetchActivity(olderFrom, olderTo) : Promise.resolve([])), {
    intervalSec: 3600,
    key: `rings:${olderFrom ? dayKey(olderFrom) : "none"}`,
  });

  useEffect(() => {
    if (error && !data) setAttention("warn", "HabitHerd health check failed");
    else setAttention("ok");
  }, [error, data, setAttention]);

  const byDate = new Map([...(older.data ?? []), ...(data ?? [])].map((d) => [d.date, d]));
  const loading = !data || (olderFrom && !older.data);
  const run = streak(byDate, goals, keyRing, now);

  return (
    <div className="habits">
      <div className="agenda-filters">
        <Segmented
          options={Object.entries(VIEWS)}
          active={view}
          onPick={(key) => {
            setOffset(0);
            setConfig({ view: key });
          }}
        />
        <span className="rings-nav ml-auto flex items-center gap-0.5 text-[11px] tabular-nums text-muted-foreground">
          <button className="rings-prev grid place-items-center cursor-pointer border-0 bg-transparent p-0 text-inherit [font:inherit] hover:text-foreground" title="Earlier" onClick={() => setOffset(offset - 1)}>
            <ChevronLeft className="size-3.5" />
          </button>
          <button className="rings-period min-w-[64px] whitespace-nowrap text-center cursor-pointer border-0 bg-transparent p-0 text-inherit [font:inherit] hover:text-foreground" title="Back to now" onClick={() => setOffset(0)}>
            {periodLabel(view, offset, days, anchor)}
          </button>
          <button className="rings-next grid place-items-center cursor-pointer border-0 bg-transparent p-0 text-inherit [font:inherit] hover:text-foreground disabled:cursor-default disabled:opacity-30" title="Later" disabled={offset >= 0} onClick={() => setOffset(offset + 1)}>
            <ChevronRight className="size-3.5" />
          </button>
        </span>
        {data && (
          <span className="rings-summary flex items-center gap-2 text-[11px] tabular-nums text-muted-foreground">
            <span className={cn("flex items-center gap-0.5", run > 0 && "text-foreground")} title={`Days in a row with the ${RING_META[keyRing].label} ring closed`}>
              <Flame className={cn("size-3", run > 0 && "text-[#fa114f]")} />
              {run}d
            </span>
          </span>
        )}
      </div>
      <div className="habits-body">
        {(error || older.error) && loading && <div className="status-msg">⚠︎ {error ?? older.error}</div>}
        {!error && !older.error && loading && <div className="status-msg">Loading…</div>}
        {!loading &&
          (view === "day" ? (
            <DayView day={byDate.get(dayKey(anchor))} goals={goals} keyRing={keyRing} isToday={offset === 0} />
          ) : view === "week" ? (
            <WeekView key={dayKey(days[0])} days={days} byDate={byDate} goals={goals} keyRing={keyRing} today={today} />
          ) : (
            <MonthView days={days} byDate={byDate} goals={goals} keyRing={keyRing} today={today} month={anchor.getMonth()} />
          ))}
      </div>
    </div>
  );
}

export const ringsWidget: WidgetModule = {
  type: "rings",
  name: "Activity Rings",
  icon: "⭕",
  description: "Move, Exercise and Steps rings from HabitHerd's Apple Health sync, with your closing streak",
  look: "panel",
  defaults: { title: "Rings", w: 320, h: 220, config: { view: "day", keyRing: DEFAULT_KEY_RING, intervalSec: 300, moveGoal: DEFAULT_GOALS.move, exerciseGoal: DEFAULT_GOALS.exercise, stepsGoal: DEFAULT_GOALS.steps } },
  fields: [
    {
      key: "keyRing",
      label: "Ring that counts",
      kind: "select",
      options: [
        { value: "steps", label: "Steps" },
        { value: "exercise", label: "Exercise" },
        { value: "move", label: "Move" },
      ],
      help: "A day is closed, and the streak grows, when this ring's goal is met.",
    },
    { key: "moveGoal", label: "Move goal (kcal)", kind: "number", min: 1, max: 5000 },
    { key: "exerciseGoal", label: "Exercise goal (minutes)", kind: "number", min: 1, max: 600 },
    { key: "stepsGoal", label: "Steps goal", kind: "number", min: 1, max: 100000 },
    {
      key: "intervalSec",
      label: "Refresh every (seconds)",
      kind: "number",
      min: 60,
      max: 3600,
      help: "Needs HABITHERD_API_KEY in ~/.config/talos/.env and Apple Health sync on in the HabitHerd app.",
    },
  ],
  component: RingsWidget,
};

