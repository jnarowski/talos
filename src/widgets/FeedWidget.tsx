import { invoke } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import { ArrowUpRight, BookOpen, ChevronRight, CircleCheck, FileText, Flame, Hash, Layers, Mail, Mic, PenLine, SquareKanban, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";
import { subscribe } from "../sdk/events";
import { usePopover } from "../sdk/popover";
import { useSource } from "../sdk/useSource";
import { readConfigFile } from "./configFiles";
import {
  byProject,
  daysAgo,
  byWeek,
  feedStaleDays,
  goalHealth,
  goalMilestones,
  headline,
  markRead,
  parseFeed,
  readSet,
  shortDate,
  staleDays,
  unread,
  unreadCount,
  weekLabel,
  type ActivityType,
  type EffortWeek,
  type Feed,
  type FeedActivity,
  type FeedGoal,
  type FeedHealth,
  type FeedLinear,
  type FeedProject,
  type GoalHealthBadge,
  type MilestoneCounts,
} from "./feed";
import type { PopoverProps, WidgetModule, WidgetProps } from "./types";

/** null until the first /pulse run writes feed.json. */
const loadFeed = async (): Promise<Feed | null> => {
  const file = await readConfigFile("feed.json");
  if (!file) return null;
  const feed = parseFeed(file.content);
  if (!feed) throw new Error("feed.json is malformed or another version");
  return feed;
};

/** Mark-read requests travel as an event so the popover (another window) and the widget stay in step. */
const FEED_READ = "feed-read";
type ReadEvent = { instance: string; ids: string[] };
const requestRead = (instance: string, ids: string[]) => emit(FEED_READ, { instance, ids } satisfies ReadEvent);

const TYPE: Record<ActivityType, { icon: LucideIcon; label: string }> = {
  linear: { icon: SquareKanban, label: "Linear update" },
  meeting: { icon: Mic, label: "Meeting" },
  slack: { icon: Hash, label: "Slack" },
  email: { icon: Mail, label: "Email" },
  task: { icon: CircleCheck, label: "Task" },
  slite: { icon: FileText, label: "Slite" },
  note: { icon: PenLine, label: "Your note" },
  journal: { icon: BookOpen, label: "Journal" },
};

const HEALTH: Record<FeedHealth, { dot: string; text: string; label: string }> = {
  onTrack: { dot: "bg-emerald-500", text: "text-emerald-400", label: "On track" },
  atRisk: { dot: "bg-warning", text: "text-warning", label: "At risk" },
  offTrack: { dot: "bg-red-500", text: "text-red-400", label: "Off track" },
  none: { dot: "bg-muted-foreground/50", text: "text-muted-foreground", label: "No Linear update" },
};

const plain = "cursor-pointer appearance-none border-0 bg-transparent p-0 text-left text-inherit [font-family:inherit]";
const quietButton =
  "h-6 cursor-pointer appearance-none border-0 bg-transparent px-2 text-[11px] font-normal text-muted-foreground [font-family:inherit] hover:bg-white/10 hover:text-foreground dark:hover:bg-white/10";

function TypeIcon({ type, className }: { type: ActivityType; className?: string }) {
  const t = TYPE[type];
  if (!t) return null;
  return <t.icon className={className} aria-label={t.label} />;
}

const HEALTH_TONE: Record<GoalHealthBadge["tone"], { dot: string; text: string }> = {
  ok: { dot: "bg-emerald-500", text: "text-emerald-400" },
  warn: { dot: "bg-warning", text: "text-warning" },
  alert: { dot: "bg-red-500", text: "text-red-400" },
  muted: { dot: "bg-muted-foreground/50", text: "text-muted-foreground" },
};

/** Deterministic segmented ring showing done/total milestones (no AI percentage estimates). */
function MilestoneRing({ milestones }: { milestones: MilestoneCounts }) {
  const r = 17.5;
  const c = 2 * Math.PI * r;
  const total = Math.max(1, milestones.total);
  const done = Math.min(milestones.done, total);
  const gap = total > 1 ? Math.min(4, c / total / 3) : 0;
  const seg = c / total - gap;
  return (
    <span
      className="feed-ring feed-milestone-ring relative flex size-10 shrink-0 items-center justify-center"
      title={`${done} of ${total} milestones done`}
      aria-label={`${done} of ${total} milestones`}
    >
      <svg viewBox="0 0 40 40" className="absolute inset-0 -rotate-90" aria-hidden="true">
        {Array.from({ length: total }, (_, i) => {
          const offset = -(i * (seg + gap));
          return (
            <circle
              key={i}
              cx="20"
              cy="20"
              r={r}
              fill="none"
              strokeWidth="2.5"
              strokeLinecap={total > 1 ? "round" : "butt"}
              strokeDasharray={`${Math.max(1, seg)} ${c}`}
              strokeDashoffset={offset}
              className={i < done ? "stroke-primary" : "stroke-foreground/15"}
            />
          );
        })}
      </svg>
      <span className="text-[9.5px] font-medium tracking-tight text-foreground/85 tabular-nums">
        {done}/{total}
      </span>
    </span>
  );
}

/** Compact quarter momentum sparkline: one bar per week of recorded activity. */
function EffortSparkline({ weeks, className }: { weeks: EffortWeek[]; className?: string }) {
  if (!weeks.length) return null;
  const max = Math.max(1, ...weeks.map((w) => w.count));
  const total = weeks.reduce((n, w) => n + w.count, 0);
  const w = 56;
  const h = 14;
  const gap = 1.5;
  const barW = Math.max(2, (w - gap * (weeks.length - 1)) / weeks.length);
  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      width={w}
      height={h}
      className={cn("feed-sparkline shrink-0", className)}
      role="img"
      aria-label={`${total} actions across ${weeks.length} weeks`}
    >
      <title>{`${total} actions across ${weeks.length} weeks`}</title>
      {weeks.map((wk, i) => {
        const x = i * (barW + gap);
        const barH = wk.count > 0 ? Math.max(3, (wk.count / max) * (h - 1)) : 1.5;
        const isLast = i === weeks.length - 1;
        return (
          <rect
            key={wk.week}
            x={x}
            y={h - barH}
            width={barW}
            height={barH}
            rx={1}
            className={wk.count === 0 ? "fill-foreground/15" : isLast ? "fill-primary" : "fill-primary/60"}
          />
        );
      })}
    </svg>
  );
}

function Bar({ progress, className }: { progress: number; className?: string }) {
  return <Progress value={progress} className={cn("h-1 bg-foreground/10 [&>[data-slot=progress-indicator]]:bg-primary", className)} />;
}

const NewBadge = ({ n }: { n: number }) => (
  <Badge className="feed-new h-[18px] shrink-0 rounded-full bg-primary/15 px-1.5 py-0 text-[10.5px] font-medium text-primary tabular-nums">{n} new</Badge>
);

type PopoverData = { instance: string; goal: FeedGoal; read: string[]; theme: string | null };

function FeedWidget({ config, setConfig, setAttention }: WidgetProps) {
  const { data: feed, error, loading } = useSource<Feed | null>(loadFeed, { intervalSec: 60, key: "feed" });
  const [instance] = useState(() => crypto.randomUUID());
  const popover = usePopover("feed");
  const savedRead = Array.isArray(config.readIds) ? (config.readIds as string[]) : undefined;

  // Apply mark-read requests from this widget's header or its popover.
  const latest = useRef({ feed, savedRead, setConfig });
  latest.current = { feed, savedRead, setConfig };
  useEffect(
    () =>
      subscribe<ReadEvent>(FEED_READ, (e) => {
        const { feed, savedRead, setConfig } = latest.current;
        if (e.instance === instance && feed) setConfig({ readIds: markRead(feed, savedRead, e.ids, new Date()) });
      }),
    [instance],
  );

  const now = new Date();
  const feedStale = feed ? feedStaleDays(feed, now) : null;
  const feedDate = feed?.date ?? null;
  const hasFeed = feed != null;
  const setAttentionRef = useRef(setAttention);
  setAttentionRef.current = setAttention;

  useEffect(() => {
    if (error && !hasFeed) setAttentionRef.current("warn", "Pulse unavailable");
    else if (feedDate && feedStale != null) setAttentionRef.current("warn", `Pulse stale (${shortDate(feedDate)})`);
    else setAttentionRef.current("ok");
  }, [error, hasFeed, feedDate, feedStale]);

  if (error && !feed) return <div className="px-(--pad) text-sm text-muted-foreground">⚠︎ {error}</div>;
  if (!feed && loading) return <div className="px-(--pad) text-sm text-muted-foreground">Loading…</div>;
  if (!feed)
    return (
      <div className="feed-empty px-(--pad) pt-1">
        <div className="text-[14px] font-medium">No pulse yet</div>
        <p className="m-0 mt-1.5 text-[12.5px] leading-relaxed text-muted-foreground">
          Your quarter's goals show up here after the first <code>/pulse</code> or daily brief run.
        </p>
      </div>
    );

  const read = readSet(feed, savedRead, now);
  const total = unreadCount(feed, read);
  const allUnread = feed.goals.flatMap((g) => unread(g, read).map((a) => a.id));

  return (
    <div className="feed box-border flex h-full flex-col overflow-y-auto px-(--pad) pt-0.5 pb-(--pad)">
      <div className="flex h-6 shrink-0 items-center gap-2 text-xs text-muted-foreground">
        {total > 0 ? (
          <>
            <span className="feed-count font-semibold text-primary tabular-nums">{total} new</span>
            {feedStale != null && <span className="feed-stale text-[11px] text-warning tabular-nums">· Stale ({shortDate(feed.date)})</span>}
            <Button variant="ghost" size="xs" className={cn("feed-mark-all -mr-2 ml-auto", quietButton)} onClick={() => requestRead(instance, allUnread)}>
              Mark all read
            </Button>
          </>
        ) : (
          <>
            <span className="feed-quiet">All caught up</span>
            {feedStale != null && <span className="feed-stale ml-auto text-[11px] text-warning tabular-nums">Stale ({shortDate(feed.date)})</span>}
          </>
        )}
      </div>
      {feed.goals.length === 0 && (
        <p className="feed-no-goals m-0 mt-2 text-[12.5px] leading-relaxed text-muted-foreground">
          No goals this quarter yet. Add one to <code>plan/quarter.md</code> and the next pulse picks it up.
        </p>
      )}
      <div className="mt-1 flex flex-col divide-y divide-white/[0.06]">
        {feed.goals.map((g) => {
          const h = headline(g, read);
          const fresh = unread(g, read).length;
          const isOpen = popover.openKey === g.goalId;
          const milestones = goalMilestones(g);
          const health = goalHealth(g, now);
          // With nothing new, the row reads the goal's summary instead of an old item.
          const line = h?.item.text ?? g.summary.split(/(?<=\.)\s/)[0];
          return (
            <button
              key={g.goalId}
              className={cn(plain, "feed-goal group -mx-2 flex items-center gap-3 rounded-lg px-2 py-2.5 hover:bg-white/[0.05]", isOpen && "bg-white/[0.05]")}
              onClick={(e) =>
                isOpen ? popover.close() : popover.open(g.goalId, e.currentTarget, { instance, goal: g, read: [...read], theme: feed.theme ?? null } satisfies PopoverData)
              }
            >
              {/* Goals with deterministic milestones get a segmented ring; personal goals a flame; others a calm stack. */}
              {milestones ? (
                <MilestoneRing milestones={milestones} />
              ) : (
                <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-full", g.personal ? "bg-primary/10 text-primary" : "bg-white/[0.06] text-muted-foreground")}>
                  {g.personal ? <Flame className="size-4" /> : <Layers className="size-4" />}
                </span>
              )}
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span className={cn("feed-goal-title min-w-0 flex-1 truncate text-[14px] font-medium group-hover:text-primary", isOpen && "text-primary")}>{g.title}</span>
                  {fresh > 0 && <NewBadge n={fresh} />}
                </span>
                {(health || (g.effortByWeek && g.effortByWeek.length > 0)) && (
                  <span className="mt-0.5 flex items-center gap-2 text-[11px]">
                    {health && (
                      <span className={cn("feed-goal-health inline-flex items-center gap-1 font-medium", HEALTH_TONE[health.tone].text)}>
                        <span className={cn("size-1.5 rounded-full", HEALTH_TONE[health.tone].dot)} />
                        {health.label}
                      </span>
                    )}
                    {g.effortByWeek && g.effortByWeek.length > 0 && <EffortSparkline weeks={g.effortByWeek} className={health ? "ml-auto" : undefined} />}
                  </span>
                )}
                {line && (
                  <span className={cn("feed-headline mt-0.5 block truncate text-[12px]", h ? "text-foreground/70" : "text-muted-foreground")}>{line}</span>
                )}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ---------- The goal panel ----------

// Every activity row has the same three lines: a header (icon, the source's own name, the date), the fact, and a
// footer saying where it came from (a Linear update's footer leads with its health). Only the footer's
// wording varies by type, so rows look alike whichever goal is open. The project is the heading above its rows.
const FOOTER: Partial<Record<ActivityType, (who: string | null) => string>> = {
  linear: (who) => (who ? `Status update · ${who}` : "Linear"),
  meeting: (who) => (who ? `Meeting · ${who}` : "Meeting"),
  slack: (who) => (who ? `Slack · ${who}` : "Slack"),
};

function ActivityRow({ item, project, isUnread, onOpen, onRead }: { item: FeedActivity; project?: string; isUnread: boolean; onOpen: (url: string) => void; onRead: () => void }) {
  const label = TYPE[item.type]?.label ?? item.type;
  const title = item.title ?? label;
  // Under the theme heading a row loses its project heading, so the footer names the project instead.
  const footer = [FOOTER[item.type]?.(item.who) ?? label, project].filter(Boolean).join(" · ");
  const body = (
    <>
      <span className="flex h-[18px] items-center">
        <TypeIcon type={item.type} className={cn("size-[18px]", isUnread ? "text-foreground/80" : "text-muted-foreground/40")} />
      </span>
      <span className="min-w-0">
        <span className="flex h-[18px] items-center gap-2">
          <span className={cn("feed-title truncate text-[12.5px] font-medium", isUnread ? "text-foreground" : "text-foreground/45")}>{title}</span>
          <span className={cn("feed-date ml-auto shrink-0 text-[11px] tabular-nums", isUnread ? "text-muted-foreground" : "text-muted-foreground/60")}>{shortDate(item.date)}</span>
          {/* Unread sits after the date; on hover the open arrow takes its place. */}
          <span className="flex size-3 shrink-0 items-center justify-center">
            {item.url && <ArrowUpRight className="hidden size-3 text-primary group-hover:block" />}
            {isUnread && <span className={cn("feed-unread size-[6px] rounded-full bg-primary", item.url && "group-hover:hidden")} />}
          </span>
        </span>
        <span className={cn("feed-text mt-0.5 line-clamp-2 text-[12.5px] leading-snug", isUnread ? "text-foreground/85" : "text-foreground/35")}>{item.text}</span>
        <span className={cn("feed-footer mt-1 flex items-center gap-1 text-[11px]", isUnread ? "text-muted-foreground" : "text-muted-foreground/60")}>
          {/* A Linear update leads its footer with its health: "● On track · Jon Montgomery". */}
          {item.health ? (
            <>
              <span className={cn("feed-health flex shrink-0 items-center gap-1 font-medium", HEALTH[item.health].text, !isUnread && "opacity-60")}>
                <span className={cn("size-1.5 rounded-full", HEALTH[item.health].dot)} />
                {HEALTH[item.health].label}
              </span>
              <span className="truncate">{item.who && `· ${item.who}`}</span>
            </>
          ) : (
            <span className="truncate">{footer}</span>
          )}
        </span>
      </span>
    </>
  );
  const cls = "feed-activity group grid w-full grid-cols-[18px_minmax(0,1fr)] gap-x-3 rounded-lg px-2.5 py-2";
  return item.url ? (
    <button className={cn(plain, cls, "hover:bg-white/[0.07]")} title={`${label}: open`} onClick={() => (onRead(), onOpen(item.url!))}>
      {body}
    </button>
  ) : (
    <div className={cn(cls, isUnread && "cursor-pointer hover:bg-white/[0.07]")} title={isUnread ? `${label}: mark read` : label} onClick={onRead}>
      {body}
    </div>
  );
}

// The Projects table: one aligned row per project (name, Linear due date, status and last update, optional verified issues). An
// umbrella over several Linear projects collapses to one row with a rolled-up status, and expands to its Linear
// projects. A Linear project with no update in STALE_DAYS (or none ever) and a passed due date show in amber.
const COLS_3 = "grid grid-cols-[minmax(0,1fr)_96px_96px] items-center gap-x-3";
const COLS_4 = "grid grid-cols-[minmax(0,1fr)_96px_96px_48px] items-center gap-x-3";

/** A Linear project's flags: quiet (no recent update) and overdue (due date passed, not done). */
function flags(l: FeedLinear, now: Date) {
  const stale = staleDays(l, now);
  const finished = l.state === "Completed" || l.state === "Canceled";
  return {
    finished,
    stale,
    quiet: !finished && (stale != null || !l.lastUpdate),
    overdue: !finished && !!l.targetDate && daysAgo(l.targetDate, now) > 0,
  };
}

function Due({ l, now }: { l: FeedLinear; now: Date }) {
  const f = flags(l, now);
  if (f.finished) return <span className="whitespace-nowrap">{l.state}</span>;
  if (!l.targetDate) return <span className="whitespace-nowrap text-muted-foreground/40">None</span>;
  return <span className={cn("whitespace-nowrap", f.overdue && "font-medium text-warning")}>{f.overdue ? `Passed ${shortDate(l.targetDate)}` : shortDate(l.targetDate)}</span>;
}

/** The health dot and last update date; the health's name shows on hover. A quiet project says so in amber. */
function Status({ l, now }: { l: FeedLinear; now: Date }) {
  const f = flags(l, now);
  if (f.quiet) return <span className="font-medium whitespace-nowrap text-warning">{f.stale != null ? `No update ${f.stale}d` : "No update yet"}</span>;
  const health = l.health === "none" ? "No health" : HEALTH[l.health].label;
  return (
    <span className="flex items-center gap-1.5 whitespace-nowrap" title={`${health}${l.lastUpdate ? `, last update ${shortDate(l.lastUpdate)}` : ""}`}>
      <span className={cn("size-1.5 shrink-0 rounded-full", HEALTH[l.health].dot)} />
      {l.lastUpdate ? shortDate(l.lastUpdate) : health}
    </span>
  );
}

function ProjectsTable({ projects, now, onOpen, label }: { projects: FeedProject[]; now: Date; onOpen: (url: string) => void; label: string }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (id: string) => setOpen((o) => (o.has(id) ? new Set([...o].filter((x) => x !== id)) : new Set([...o, id])));
  // One line per name, full name on hover; Linear projects under an umbrella are a touch smaller.
  const name = (text: string, url: string | null, sub = false) => {
    const cls = cn("truncate", sub ? "text-[12.5px] text-muted-foreground" : "text-[14px] font-medium text-foreground/90");
    return url ? (
      <button className={cn(plain, cls, "hover:text-primary")} title={text} onClick={() => onOpen(url)}>
        {text}
      </button>
    ) : (
      <span className={cls} title={text}>
        {text}
      </span>
    );
  };

  const hasIssues = projects.some((p) => p.issues != null && p.issues.total > 0);
  const cols = hasIssues ? COLS_4 : COLS_3;
  return (
    <div className="feed-projects mt-4 text-[13px] text-muted-foreground">
      <div className={cn(cols, "pb-1.5")}>
        <span className={label}>Projects</span>
        <span className={label}>Due</span>
        <span className={label}>Status</span>
        {hasIssues && <span className={cn(label, "text-right")}>Issues</span>}
      </div>
      <div className="divide-y divide-white/[0.07] border-0 border-t border-solid border-white/[0.07]">
        {projectRows(projects, now).map(({ p, umbrella, flagged }) => {
          const isOpen = open.has(p.projectId);
          return (
            <div key={p.projectId} className="feed-project py-1.5">
              <div className={cols}>
                {/* Every row keeps the chevron's slot so names line up. */}
                <span className="flex min-w-0 items-center gap-1">
                  {umbrella ? (
                    <button className={cn(plain, "feed-expand flex size-4 shrink-0 items-center justify-center hover:text-foreground")} title={isOpen ? "Collapse" : "Expand"} onClick={() => toggle(p.projectId)}>
                      <ChevronRight className={cn("size-3.5 transition-transform", isOpen && "rotate-90")} />
                    </button>
                  ) : (
                    <span className="size-4 shrink-0" />
                  )}
                  {name(p.label, p.url)}
                </span>
                <span className="tabular-nums">{!umbrella && p.linear[0] ? <Due l={p.linear[0]} now={now} /> : null}</span>
                <span className="min-w-0 tabular-nums">
                  {umbrella ? (
                    <span className={cn("feed-rollup whitespace-nowrap", flagged && "font-medium text-warning")}>
                      {flagged ? `${flagged} of ${p.linear.length} flagged` : "All on track"}
                    </span>
                  ) : p.linear[0] ? (
                    <Status l={p.linear[0]} now={now} />
                  ) : null}
                </span>
                {hasIssues && (
                  <span className="text-right tabular-nums">
                    {p.issues && p.issues.total > 0 ? `${p.issues.done}/${p.issues.total}` : ""}
                  </span>
                )}
              </div>
              {umbrella && isOpen && (
                <div className="mt-1">
                  {p.linear.map((l) => (
                    <div key={l.name} className={cn(cols, "feed-linear py-1 pl-5")}>
                      {name(l.name, l.url, true)}
                      <span className="tabular-nums">
                        <Due l={l} now={now} />
                      </span>
                      <span className="min-w-0 tabular-nums">
                        <Status l={l} now={now} />
                      </span>
                      {hasIssues && <span />}
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Each project with whether it's an umbrella and how many of its Linear projects are flagged. */
function projectRows(projects: FeedProject[], now: Date) {
  return projects.map((p) => {
    const umbrella = p.linear.length > 1;
    const flagged = p.linear.filter((l) => {
      const f = flags(l, now);
      return f.quiet || f.overdue || l.health === "atRisk" || l.health === "offTrack";
    }).length;
    return { p, umbrella, flagged };
  });
}

function GoalPanel({ instance, goal, read: initialRead, theme }: PopoverData) {
  const [read, setRead] = useState(() => new Set(initialRead));
  const [openError, setOpenError] = useState<string | null>(null);
  const now = new Date();
  // With one project, a heading adds nothing, so its rows go straight under the week.
  const projects = new Map(goal.projects.length > 1 ? goal.projects.map((p) => [p.projectId, p.label]) : []);
  const openUrl = (url: string) => invoke("open_external", { url }).catch((e) => setOpenError(String(e)));

  // Hear marks from the widget's own header too, so this panel never shows stale unread dots.
  useEffect(() => subscribe<ReadEvent>(FEED_READ, (e) => e.instance === instance && setRead((r) => new Set([...r, ...e.ids]))), [instance]);
  const mark = (ids: string[]) => {
    setRead((r) => new Set([...r, ...ids]));
    requestRead(instance, ids);
  };

  const fresh = goal.activity.filter((a) => !read.has(a.id));
  const milestones = goalMilestones(goal);
  const health = goalHealth(goal, now);
  const label = "text-[11px] font-medium tracking-[0.08em] text-muted-foreground uppercase";
  // The popover scrolls as one block: the summary and the Projects list scroll away, and only the title and progress
  // bar stick to the top. The panel adds 6px to the popover's 14px side padding. Negative margins cover that padding
  // so scrolled rows don't show around the pinned header. Its sticky offset counts from inside the popover's 12px
  // padding, so it's 24px (-top-6) to reach the edge. Checked in headless Chrome screenshots only; WKWebView should match but
  // hasn't been looked at.
  const pinned = "sticky z-[1] -mx-5 bg-popover px-5";
  return (
    <div className="feed-panel px-1.5">
      <div className={cn(pinned, "-top-6 -mt-6 pt-7 pb-3")}>
        <div className="flex items-center gap-2 pr-6">
          <div className="text-[15px] leading-snug font-semibold">{goal.title}</div>
          {health && (
            <span className={cn("inline-flex shrink-0 items-center gap-1 text-[11px] font-medium", HEALTH_TONE[health.tone].text)}>
              <span className={cn("size-1.5 rounded-full", HEALTH_TONE[health.tone].dot)} />
              {health.label}
            </span>
          )}
        </div>
        {milestones && (
          <div className="mt-2.5 flex items-center gap-2.5">
            <Bar progress={Math.round((milestones.done / milestones.total) * 100)} className="flex-1" />
            <span className="text-xs text-muted-foreground tabular-nums">
              {milestones.done}/{milestones.total} milestones
            </span>
          </div>
        )}
      </div>
      {goal.summary && <p className="feed-summary m-0 mt-1 rounded-lg bg-white/[0.04] px-3.5 py-3 text-[13px] leading-relaxed text-foreground/85">{goal.summary}</p>}
      {goal.effortByWeek && goal.effortByWeek.length > 0 && (
        <div className="mt-3 flex items-center justify-between rounded-lg bg-white/[0.03] px-3 py-2 text-[11.5px] text-muted-foreground">
          <span className="tabular-nums">
            Quarter momentum · {goal.effortByWeek.reduce((n, w) => n + w.count, 0)} actions across {goal.effortByWeek.length}w
          </span>
          <EffortSparkline weeks={goal.effortByWeek} />
        </div>
      )}
      {goal.projects.length > 0 && <ProjectsTable projects={goal.projects} now={now} onOpen={openUrl} label={label} />}
      <div className="mt-5 flex items-center gap-2 pb-1">
        <span className={label}>Latest activity</span>
        {fresh.length > 0 && <NewBadge n={fresh.length} />}
        {fresh.length > 0 && (
          <Button variant="ghost" size="xs" className={cn("feed-panel-mark-all -mr-2 ml-auto", quietButton)} onClick={() => mark(fresh.map((a) => a.id))}>
            Mark all read
          </Button>
        )}
      </div>
      {goal.activity.length === 0 && <p className="m-0 mt-3 text-[12.5px] text-muted-foreground">Nothing recorded yet.</p>}
      {byWeek(goal.activity).map(({ week, items }) => {
        const groupUnread = items.filter((a) => !read.has(a.id));
        return (
          <section key={week} className="feed-week mt-4 border-0 border-t border-solid border-white/[0.08] pt-3 first-of-type:border-t-0 first-of-type:pt-0">
            <div className="mb-1 flex h-6 items-center">
              <span className={cn("text-[13px] font-semibold", groupUnread.length ? "text-foreground" : "text-muted-foreground")}>{weekLabel(week, now)}</span>
              {groupUnread.length > 0 && (
                <Button variant="ghost" size="xs" className={cn("feed-mark-week -mr-2 ml-auto", quietButton)} onClick={() => mark(groupUnread.map((a) => a.id))}>
                  Mark read
                </Button>
              )}
            </div>
            {/* Theme moments (personal goal) lead the week under the theme's name; the rest group by project. */}
            {[
              ...(items.some((a) => a.theme) ? [{ key: "theme", name: theme ?? "Theme", items: items.filter((a) => a.theme), isTheme: true }] : []),
              ...byProject(items.filter((a) => !a.theme)).map((g) => ({ key: g.projectId ?? "goal", name: (g.projectId && projects.get(g.projectId)) || null, items: g.items, isTheme: false })),
            ].map((group) => {
              const name = group.name;
              return (
                <div key={group.key} className="feed-project-group mt-1.5 first-of-type:mt-0">
                  {name && (
                    <div className={cn("feed-project-name mt-2 mb-0.5 truncate text-[11px] font-medium tracking-[0.04em] uppercase", group.isTheme ? "feed-theme text-primary" : "text-muted-foreground")}>
                      {name}
                    </div>
                  )}
                  <div className="-mx-2.5 flex flex-col gap-0.5">
                    {group.items.map((a) => (
                      <ActivityRow
                        key={a.id}
                        item={a}
                        project={(group.isTheme && a.projectId && projects.get(a.projectId)) || undefined}
                        isUnread={!read.has(a.id)}
                        onOpen={openUrl}
                        onRead={() => !read.has(a.id) && mark([a.id])}
                      />
                    ))}
                  </div>
                </div>
              );
            })}
          </section>
        );
      })}

      {openError && <div className="mt-1.5 text-xs text-warning">⚠︎ {openError}</div>}
    </div>
  );
}

// The host keeps one popover mounted across requests, so each goal gets fresh state.
function FeedPopover({ data }: PopoverProps) {
  const d = data as PopoverData;
  return <GoalPanel key={`${d.instance}:${d.goal.goalId}`} {...d} />;
}

export const feedWidget: WidgetModule = {
  type: "feed",
  name: "Pulse",
  icon: "📰",
  description: "Each goal's progress, project status and latest activity from the pulse (feed.json), with read state",
  look: "panel",
  defaults: { title: "Pulse", w: 380, h: 420, config: {} },
  component: FeedWidget,
  popover: FeedPopover,
  popoverWidth: 540,
  quietFreshness: true,
};
