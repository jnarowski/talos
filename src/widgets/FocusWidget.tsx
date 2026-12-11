import { invoke } from "@tauri-apps/api/core";
import { Pause, Play, Square } from "lucide-react";
import { type ReactNode, useContext, useEffect, useEffectEvent, useRef, useState } from "react";
import { subscribe } from "../sdk/events";
import { FocusLogContext } from "../sdk/focusLog";
import {
  DEFAULT_MESSAGE,
  type FocusRecord,
  PRESET_MINUTES,
  type Session,
  daySummary,
  formatClock,
  formatMinutes,
  isFinished,
  pauseSession,
  remainingMs,
  resumeSession,
  startSession,
  weekMinutes,
} from "./focus";
import { startSlackFocus, stopSlackFocus } from "./slack";
import { completeHabits, dayKey, fetchHabits, habitColor, logFocusSession } from "./habitherd";
import type { WidgetModule, WidgetProps } from "./types";
import { Bar, BarChart, Cell, XAxis } from "recharts";
import { type ChartConfig, ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";

type MenuCommand = { owner: string; action: "start" | "pause" | "resume" | "end"; minutes: number | null };

const message = (e: unknown) => String(e instanceof Error ? e.message : e);

/** Sized as a container so the layout can follow the widget's size, however small (see App.css). */
const Shell = ({ className, children }: { className?: string; children: ReactNode }) => (
  <div className="focus-mode">
    <div className={className ? `focus-mode-body ${className}` : "focus-mode-body"}>{children}</div>
  </div>
);

/** The clock inside a ring that empties as the session runs down. */
function FocusRing({ left, total, paused }: { left: number; total: number; paused?: boolean }) {
  return (
    <div className={paused ? "focus-mode-ring paused" : "focus-mode-ring"}>
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle className="focus-mode-ring-track" cx="50" cy="50" r="46" />
        <circle className="focus-mode-ring-left" cx="50" cy="50" r="46" pathLength="1" strokeDasharray="1" strokeDashoffset={1 - left / total} />
      </svg>
      <div className="focus-mode-clock">{formatClock(left)}</div>
    </div>
  );
}

const plural = (n: number) => `${n} session${n === 1 ? "" : "s"}`;

function Stat({ label, minutes, sessions }: { label: string; minutes: number; sessions: number }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <span className="text-[11px] font-medium text-muted-foreground">{label}</span>
      <span className="text-lg leading-tight font-semibold text-foreground tabular-nums">{formatMinutes(minutes)}</span>
      <span className="text-[11px] text-muted-foreground tabular-nums">{plural(sessions)}</span>
    </div>
  );
}

const chartConfig = { minutes: { label: "Focused", color: "var(--primary)" } } satisfies ChartConfig;

/** Today's and this week's totals over a bar per day, today in full brass. */
function FocusStats({ sessions, now }: { sessions: FocusRecord[]; now: Date }) {
  const week = weekMinutes(sessions, now);
  const today = dayKey(now);
  const days = new Set(week.map((d) => d.date));
  const todays = sessions.filter((r) => r.date === today);
  return (
    <div className="focus-mode-stats flex-1 rounded-xl border border-solid border-border/60 bg-foreground/[0.03] p-3">
      <div className="grid grid-cols-2 gap-3">
        <Stat label="Today" minutes={week.find((d) => d.date === today)?.minutes ?? 0} sessions={todays.length} />
        <Stat label="This week" minutes={week.reduce((m, d) => m + d.minutes, 0)} sessions={sessions.filter((r) => days.has(r.date)).length} />
      </div>
      <ChartContainer config={chartConfig} className="focus-mode-chart mt-auto aspect-auto h-16 w-full">
        <BarChart data={week} margin={{ top: 2, right: 0, bottom: 0, left: 0 }} maxBarSize={14}>
          <XAxis dataKey="letter" height={20} tickLine={false} axisLine={false} tickMargin={4} interval={0} fontSize={10} />
          <ChartTooltip
            cursor={false}
            content={<ChartTooltipContent hideIndicator labelFormatter={(_, p) => p[0]?.payload.label} formatter={(v) => formatMinutes(Number(v))} />}
          />
          <Bar dataKey="minutes" radius={3} minPointSize={2} isAnimationActive={false}>
            {week.map((d) => (
              <Cell key={d.date} fill="var(--color-minutes)" fillOpacity={d.date === today ? 1 : d.minutes ? 0.45 : 0.15} />
            ))}
          </Bar>
        </BarChart>
      </ChartContainer>
    </div>
  );
}

// A focus timer: closes the chosen apps until it ends, then can log the session to HabitHerd and
// complete habits there.
// Rust closes the apps (see focus.rs). The session lives in config, so it survives a restart.
function FocusWidget({ config, setConfig }: WidgetProps) {
  const session = (config.session as Session | null | undefined) ?? null;
  const { sessions, add } = useContext(FocusLogContext);
  const apps = (config.apps as string[] | undefined) ?? [];
  const habitIds = (config.habitIds as string[] | undefined) ?? [];
  const reminder = String(config.message || DEFAULT_MESSAGE);
  const [now, setNow] = useState(() => Date.now());
  const [minutes, setMinutes] = useState(String(config.minutes ?? 25));
  const [logError, setLogError] = useState<string | null>(null);
  const [slackError, setSlackError] = useState<string | null>(null);
  const [id] = useState(() => crypto.randomUUID());
  const logging = useRef(false);
  /** A retry after a later step fails mustn't log the session twice. */
  const sessionLogged = useRef(false);
  const endsAt = session?.endsAt ?? null;
  const finished = session !== null && isFinished(session, now);

  useEffect(() => {
    if (endsAt === null) return;
    const tick = () => setNow(Date.now());
    tick();
    const timer = setInterval(tick, 1000);
    const off = subscribe("focus-finished", tick);
    return () => {
      clearInterval(timer);
      off();
    };
  }, [endsAt]);

  // Also re-arms Rust after a restart. Deleting the widget ends the app closing with it.
  const active = session !== null && !finished;
  const appList = apps.join("\n");
  const startInRust = useEffectEvent(() => {
    invoke("focus_start", { apps, message: reminder, endsAtMs: endsAt, remainingMs: session!.remainingMs }).catch((e) => console.error("focus_start failed", e));
  });
  useEffect(() => {
    if (!active) return;
    startInRust();
    return () => void invoke("focus_stop").catch((e) => console.error("focus_stop failed", e));
  }, [active, endsAt, session?.remainingMs, appList, reminder]);

  // Lets the menu bar know it can start a session here.
  useEffect(() => {
    const ready = (value: boolean) => invoke("focus_widget_ready", { id, ready: value }).catch((e) => console.error("focus_widget_ready failed", e));
    ready(true);
    return () => void ready(false);
  }, [id]);

  /** Mirror the session in Slack, if enabled. Its status and snooze lapse on their own when a session finishes. */
  const slack = (task: () => Promise<void>) => {
    if (!config.slackStatus) return;
    setSlackError(null);
    task().catch((e) => setSlackError(message(e)));
  };

  const close = (s: Session, date: string) => {
    sessionLogged.current = false;
    add({ id: s.id, date, startedAt: s.startedAt, completedAt: s.endsAt!, durationMs: s.durationMs });
    setConfig({ session: null });
  };

  const finish = async () => {
    if (!session?.endsAt || logging.current) return;
    logging.current = true;
    setLogError(null);
    const date = dayKey(new Date(session.endsAt));
    try {
      if (config.logSession && !sessionLogged.current) {
        await logFocusSession(session.durationMs);
        sessionLogged.current = true;
      }
      // After logging, so habits its automations just completed aren't done twice.
      await completeHabits(habitIds, date);
      close(session, date);
    } catch (e) {
      setLogError(message(e));
    }
    logging.current = false;
  };

  const onFinished = useEffectEvent(() => void finish());
  useEffect(() => {
    if (finished) onFinished();
  }, [finished]);

  const start = (m: number) => {
    const t = Date.now();
    setNow(t);
    const s = startSession(m, t);
    setConfig({ session: s, minutes: m });
    slack(() => startSlackFocus(s.endsAt!, t));
  };
  const pause = () => {
    if (!session) return;
    setConfig({ session: pauseSession(session, Date.now()) });
    slack(stopSlackFocus);
  };
  const resume = () => {
    if (!session) return;
    const t = Date.now();
    setNow(t);
    const s = resumeSession(session, t);
    setConfig({ session: s });
    slack(() => startSlackFocus(s.endsAt!, t));
  };
  const end = () => {
    setConfig({ session: null });
    slack(stopSlackFocus);
  };

  // Runs from a subscription made once, so it needs the latest session.
  const onCommand = useRef<(c: MenuCommand) => void>(() => {});
  onCommand.current = ({ action, minutes: m }) => {
    if (action === "start" && !session && m) start(m);
    if (action === "pause" && session?.endsAt) pause();
    if (action === "resume" && session && session.endsAt === null) resume();
    if (action === "end" && session) end();
  };
  useEffect(() => subscribe<MenuCommand>("focus-command", (c) => c.owner === id && onCommand.current(c)), [id]);

  const custom = Number(minutes);
  const customValid = Number.isInteger(custom) && custom >= 1 && custom <= 480;
  const today = dayKey(new Date(now));

  if (finished) {
    return (
      <Shell className="session finishing">
        <FocusRing left={0} total={session.durationMs} />
        {logError ? (
          <>
            <div className="focus-mode-note">⚠︎ Couldn't update HabitHerd: {logError}</div>
            <div className="focus-mode-actions">
              <button onClick={finish}>Retry</button>
              <button onClick={() => close(session, dayKey(new Date(session.endsAt!)))}>Skip</button>
            </div>
          </>
        ) : (
          <div className="focus-mode-note">Finishing…</div>
        )}
      </Shell>
    );
  }

  if (session) {
    const left = remainingMs(session, now);
    const paused = session.endsAt === null;
    return (
      <Shell className="session">
        <FocusRing left={left} total={session.durationMs} paused={paused} />
        <div className="focus-mode-note">{paused ? "Paused" : reminder}</div>
        {slackError && <div className="focus-mode-note">⚠︎ Couldn't update Slack: {slackError}</div>}
        <div className="focus-mode-day">{daySummary(sessions, today)}</div>
        <div className="focus-mode-actions">
          {paused ? (
            <button onClick={resume} title="Resume">
              <Play size={14} />
              <span>Resume</span>
            </button>
          ) : (
            <button onClick={pause} title="Pause">
              <Pause size={14} />
              <span>Pause</span>
            </button>
          )}
          <button onClick={end} title="End">
            <Square size={14} />
            <span>End</span>
          </button>
        </div>
      </Shell>
    );
  }

  return (
    <Shell>
      <div className="focus-mode-presets">
        {PRESET_MINUTES.map((m) => (
          <button key={m} onClick={() => start(m)}>
            {m}m
          </button>
        ))}
      </div>
      <div className="focus-mode-custom">
        <label className="focus-mode-minutes">
          <input
            type="number"
            min={1}
            max={480}
            aria-label="Minutes"
            value={minutes}
            onChange={(e) => setMinutes(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && customValid && start(custom)}
          />
          <span>min</span>
        </label>
        <button disabled={!customValid} onClick={() => start(custom)}>
          Start
        </button>
      </div>
      <div className="focus-mode-note">{apps.length ? `Closes ${apps.join(", ")}` : "No apps restricted. Add some in this widget's settings."}</div>
      <FocusStats sessions={sessions} now={new Date(now)} />
    </Shell>
  );
}

export const focusWidget: WidgetModule = {
  type: "focus",
  name: "Focus",
  icon: "🎯",
  description: "A focus timer that closes distracting apps and can log sessions to HabitHerd",
  look: "panel",
  defaults: { title: "Focus", w: 240, h: 240, config: { minutes: 25, apps: [], message: "", slackStatus: false, logSession: false, habitIds: [] } },
  fields: [
    {
      key: "apps",
      label: "Apps to close",
      kind: "lines",
      placeholder: "Slack\nDiscord",
      help: "One per line, named as in the Dock. They're asked to quit as with Cmd-Q, so unsaved work gets a prompt.",
    },
    { key: "message", label: "Reminder", kind: "text", placeholder: DEFAULT_MESSAGE, help: "Shown with a quote when an app is closed." },
    {
      key: "slackStatus",
      label: "Set Slack status",
      kind: "toggle",
      help: "Shows 🎯 Focusing and pauses notifications until the session ends. Needs a Slack user token with users.profile:write and dnd:write as SLACK_USER_TOKEN in ~/.config/talos/.env.",
    },
    {
      key: "logSession",
      label: "Log sessions to HabitHerd",
      kind: "toggle",
      help: "Adds finished sessions to HabitHerd, which also runs its focus automations. Needs HABITHERD_API_KEY in ~/.config/talos/.env.",
    },
    {
      key: "habitIds",
      label: "Also complete in HabitHerd",
      kind: "checklist",
      help: "Marked done when a session finishes. Habits with a focus automation don't need this.",
      loadOptions: async () => {
        const today = dayKey(new Date());
        return (await fetchHabits(today, today)).map((h) => ({ value: h.id, label: h.name, color: habitColor(h.color, 2) }));
      },
    },
  ],
  component: FocusWidget,
};
