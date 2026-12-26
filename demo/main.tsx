import "./fakeDate";
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "../src/App.css";
import { FocusLogContext } from "../src/sdk/focusLog";
import WeeklyStudioApp from "../src/studio/WeeklyStudioApp";
import { NOTE_COLORS } from "../src/widgets/NoteWidget";
import { registry } from "../src/widgets/registry";
import type { Attention, Config } from "../src/widgets/types";
import feed from "./fixtures/feed.json";
import focus from "./fixtures/quarterly-focus.json";
import prep from "./fixtures/meeting-prep.json";
import week from "./fixtures/week.json";

const at = (h: number, m = 0, day = 18) => new Date(2027, 1, day, h, m).getTime();
const ev = (id: string, title: string, s: number, e: number, color: string, extra: object = {}) => ({
  id, title, start: s, end: e, allDay: false, calendar: "Work", color, optional: false, seriesId: id, url: null, location: null, notes: null, ...extra,
});
const EVENTS = [
  // Earlier in This Week (Mon Feb 15 – Wed Feb 17)
  ev("mon-kickoff", "Weekly search kickoff", at(9, 30, 15), at(10, 15, 15), "#4f8cc9"),
  ev("mon-design", "Schema review w/ Jordan", at(13, 0, 15), at(13, 45, 15), "#c98a4f"),
  ev("tue-standup", "Search standup", at(11, 0, 16), at(11, 30, 16), "#4f8cc9"),
  ev("tue-cutover", "Tenant cutover checkpoint", at(13, 30, 16), at(14, 15, 16), "#4f8cc9"),
  ev("wed-sync", "Data + Search architecture", at(10, 0, 17), at(11, 0, 17), "#4f8cc9"),
  ev("wed-1on1-sam", "1:1 with Sam", at(13, 30, 17), at(14, 0, 17), "#c98a4f"),
  // Thu Feb 18 & Fri Feb 19 (pinned demo day + tomorrow)
  ev("standup", "Search standup", at(9, 30), at(9, 45), "#4f8cc9"),
  ev("series-1on1-priya", "1:1 with Priya", at(10), at(10, 30), "#4f8cc9", { url: "https://meet.example.com/abc" }),
  ev("focus", "Deep work: ranking dashboard", at(11), at(12, 30), "#8a7fbf"),
  ev("series-search-sync", "Search sync", at(13), at(13, 45), "#4f8cc9", { url: "https://meet.example.com/def" }),
  ev("northwind", "Intro: Northwind Analytics", at(15, 30), at(16), "#c98a4f", { seriesId: null }),
  ev("weekly", "Write the weekly update", at(9, 0, 19), at(9, 30, 19), "#8a7fbf"),
  ev("planning", "Eng planning", at(11, 0, 19), at(12, 0, 19), "#4f8cc9"),
  // Next Week (Mon Feb 22 – Fri Feb 26)
  ev("next-mon-kickoff", "Weekly search kickoff", at(9, 30, 22), at(10, 15, 22), "#4f8cc9"),
  ev("next-mon-triage", "Ranking v2 triage", at(13, 0, 22), at(13, 45, 22), "#4f8cc9"),
  ev("next-tue-1on1", "1:1 with Priya", at(11, 30, 23), at(12, 0, 23), "#4f8cc9"),
  ev("next-wed-demo", "Search latency demo", at(10, 30, 24), at(11, 30, 24), "#c98a4f"),
  ev("next-thu-sync", "Search sync", at(13, 0, 25), at(13, 45, 25), "#4f8cc9"),
  ev("next-fri-retro", "Sprint wrap & retro", at(11, 0, 26), at(12, 0, 26), "#4f8cc9"),
];
let demoEvents = [...EVENTS];
let nextDemoEventSeq = 1;

const DEMO_PROJECTS = [
  { id: "proj-inbox", name: "Inbox", is_inbox_project: true },
  { id: "proj-qf", name: "Quarterly Focus", is_inbox_project: false },
  { id: "proj-agent", name: "Agent", is_inbox_project: false },
];
const DEMO_SECTIONS = [
  { id: "sec-search", project_id: "proj-qf", name: "Make search fast" },
  { id: "sec-lead", project_id: "proj-qf", name: "Lead a project end to end" },
  { id: "sec-stronger", project_id: "proj-qf", name: "Get stronger" },
  { id: "sec-agent-ready", project_id: "proj-agent", name: "Ready" },
  { id: "sec-agent-review", project_id: "proj-agent", name: "Review" },
];

type DemoTask = {
  id: string;
  content: string;
  priority: number;
  due: { date: string; string?: string; is_recurring?: boolean; timezone?: string | null } | null;
  labels: string[];
  description: string;
  checked: boolean;
  project_id?: string;
  section_id?: string | null;
};

const task = (id: string, content: string, due: string | null, extra: Partial<DemoTask> = {}): DemoTask => ({
  id, content, priority: 1, due: due ? { date: due } : null, labels: [], description: "", checked: false, ...extra,
});
const TASKS: DemoTask[] = [
  task("t1", "Review Priya's backfill fix", "2027-02-18", { priority: 4, project_id: "proj-qf", section_id: "sec-search" }),
  task("t2", "Draft the events-column ticket for Ranking v2", "2027-02-18", { priority: 3, project_id: "proj-qf", section_id: "sec-search" }),
  task("t3", "Book the half marathon", "2027-02-18", { project_id: "proj-qf", section_id: "sec-stronger" }),
  task("t4", "Send weekly update", "2027-02-17", { priority: 2, project_id: "proj-qf", section_id: "sec-lead" }),
  task("t5", "Run, 5k easy", "2027-02-18T07:00:00", { project_id: "proj-qf", section_id: "sec-stronger" }),
];
const OVERDUE_EXTRA: DemoTask[] = [
  task("o2", "Audit stale search fallback flags", "2027-02-16", { priority: 3, project_id: "proj-qf", section_id: "sec-search" }),
];
const INBOX_TASKS: DemoTask[] = [
  task("i1", "Write post-cutover tenant runbook note", null, { priority: 2, project_id: "proj-inbox" }),
  task("i2", "Confirm dentist follow-up appointment", null, { priority: 1, project_id: "proj-inbox" }),
];
const GOAL_EXTRA: DemoTask[] = [
  task("g1", "Cut over tenants #8–#10 to new search index", "2027-02-19", { priority: 4, project_id: "proj-qf", section_id: "sec-search" }),
];
const BACKLOG_TASKS: DemoTask[] = [
  task("b1", "Evaluate query cache warming strategy", null, { priority: 2 }),
  task("b2", "Clean up legacy telemetry alert dashboards", null, { priority: 1 }),
];
const SUGGESTED: DemoTask[] = [
  task("s1", "Ask Sam to scope the nightly load test", null, {
    labels: ["suggested"],
    project_id: "proj-agent",
    section_id: "sec-agent-review",
    description: "Sam offered to help if load tests are scoped to one nightly job.\n\nDue: friday\nFrom [Eng planning](https://example.com/meeting/1)",
  }),
  task("s2", "Send Jordan the events schema proposal", null, {
    labels: ["suggested"],
    project_id: "proj-agent",
    section_id: "sec-agent-review",
    description: "Open question from the Ranking v2 review: who owns the events schema.\n\nFrom [Ranking v2 review](https://example.com/meeting/2)",
  }),
];
const AGENT_PROPOSALS: DemoTask[] = [
  task("ap1", "Prepare rollback verification script for tenants #8–#10", null, {
    priority: 3,
    labels: ["proposal"],
    project_id: "proj-agent",
    section_id: "sec-agent-review",
    description: "Orin proposal in Agent > Review for Make search fast cutover.",
  }),
  task("ap2", "Summarize Ranking v2 events-column trade-offs for Jordan", null, {
    priority: 2,
    labels: ["proposal"],
    project_id: "proj-agent",
    section_id: "sec-agent-review",
    description: "Orin proposal in Agent > Review synthesized from Wednesday architecture notes.",
  }),
];
const demoTasks = new Map<string, DemoTask>(
  [...TASKS, ...OVERDUE_EXTRA, ...INBOX_TASKS, ...GOAL_EXTRA, ...BACKLOG_TASKS, ...SUGGESTED, ...AGENT_PROPOSALS].map(
    (t) => [t.id, { ...t, labels: [...t.labels], due: t.due ? { ...t.due } : null }],
  ),
);
let nextDemoTaskSeq = 1;
const iso = (ms: number) => new Date(ms).toISOString();
const CHECKS = [
  ["Daily brief", "up", at(7, 31)], ["Pulse", "up", at(7, 34)], ["Action items", "up", at(7, 36)],
  ["Backups", "up", at(3)], ["Meeting prep", "up", at(7, 35)], ["Weekly recap", "up", at(18, 0, 14)],
].map(([name, status, last]) => ({ name, slug: String(name).toLowerCase(), desc: "", status, started: false, last_ping: iso(last as number), next_ping: null, schedule: null }));

const LINEAR = [
  { id: "p1", slugId: "a1b2c3d4e5f6", name: "Indexing pipeline", url: "https://linear.app/acme/project/indexing-pipeline-a1b2c3d4e5f6", targetDate: "2027-03-15", progress: 0.72,
    status: { name: "In Progress", type: "started", color: "#f2c94c" },
    lastUpdate: { health: "onTrack", body: "Seven of ten large tenants now read from the new index. p95 dropped from 410 ms to 240 ms.", createdAt: "2027-02-17T16:20:00Z" } },
  { id: "p2", slugId: "b2c3d4e5f6a1", name: "Ranking v2", url: "https://linear.app/acme/project/ranking-v2-b2c3d4e5f6a1", targetDate: "2027-03-28", progress: 0.48,
    status: { name: "In Progress", type: "started", color: "#f2c94c" },
    lastUpdate: { health: "atRisk", body: "Experiment flag is in. The dashboard slipped a week: the events table needs a new column.", createdAt: "2027-02-12T18:00:00Z" } },
];

// HabitHerd: Alex's habits for the "Get stronger" goal, with a believable history up to today (Feb 18).
const dk = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const DAYS = Array.from({ length: 90 }, (_, i) => new Date(2027, 1, 18 - i));
/** Done on day i (0 = today) when the pattern says so: deterministic, so screenshots don't change. */
const history = (pattern: (i: number, d: Date) => boolean) =>
  Object.fromEntries(DAYS.filter((d, i) => pattern(i, d)).map((d) => [dk(d), 1]));
const habit = (id: string, name: string, icon: string, color: string, streak: number, done: Record<string, number>, schedule: object = {}) => ({
  id, name, icon, color, currentStreak: streak, trackingMode: "BOOLEAN", dailyTarget: null,
  scheduleType: "DAILY", scheduleDays: [], scheduleTimesPerWeek: null, completionCounts: done, completionNotes: {}, ...schedule,
});
const HABITS = [
  habit("h1", "Move before work", "dumbbell", "orange", 6, history((i, d) => d.getDay() >= 1 && d.getDay() <= 5 && i !== 22), { scheduleType: "WEEKDAYS" }),
  habit("h5", "Protein with breakfast", "egg", "amber", 9, history((i) => i % 6 !== 4)),
  habit("h2", "Read 20 minutes", "book-open", "sky", 11, history((i) => i < 12 || i % 4 !== 0)),
  habit("h3", "Screens off at 9:30", "moon", "violet", 3, history((i) => i > 0 && (i < 4 || i % 3 !== 1))),
  habit("h4", "Walk after lunch", "footprints", "emerald", 0, history((i) => i > 0 && i % 5 !== 2), { scheduleType: "WEEKDAYS" }),
];
// Apple Health through HabitHerd: today is only a morning's worth.
const ACTIVITY = DAYS.map((d, i) =>
  i === 0
    ? { date: dk(d), activeCalories: 212, exerciseMinutes: 24, steps: 4180 }
    : { date: dk(d), activeCalories: 420 + ((i * 37) % 180), exerciseMinutes: 22 + ((i * 11) % 30), steps: 7600 + ((i * 1373) % 5200) },
);
// Focus sessions, which the app keeps in its own state: two this morning, a few earlier this week.
const session = (day: number, h: number, m: number, minutes: number) => {
  const startedAt = new Date(2027, 1, day, h, m).getTime();
  return { id: `f${day}${h}`, date: dk(new Date(startedAt)), startedAt, completedAt: startedAt + minutes * 60_000, durationMs: minutes * 60_000 };
};
const FOCUS = [session(15, 9, 0, 45), session(15, 14, 0, 25), session(16, 8, 30, 60), session(17, 10, 0, 45), session(18, 7, 45, 45), session(18, 8, 35, 25)];

/** One finished "Ask Claude" chat, on the first task. */
const CHAT = [
  { type: "assistant", message: { id: "m1", content: [{ type: "tool_use", id: "u1", name: "Read", input: { file_path: "/notes/Search standup.md" } }] } },
  { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "u1" }] } },
  { type: "assistant", message: { id: "m2", content: [{ type: "tool_use", id: "u2", name: "Edit", input: { file_path: "/notes/Search standup.md" } }] } },
  { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "u2" }] } },
  { type: "assistant", message: { id: "m3", content: [{ type: "text", text: "Added the review notes to **Search standup**. Here's a draft for Priya:\n\n> The backfill fix looks good. Can you add a test for empty tenants before merging?" }] } },
].map((l) => JSON.stringify(l));

function http(url: string, method = "GET", body?: string): unknown {
  if (url.includes("habitherd.com/api/habits/grid")) return { data: HABITS };
  if (url.includes("habitherd.com/api/health/monthly")) return { data: ACTIVITY };
  if (url.includes("api.linear.app")) return { data: { projects: { nodes: LINEAR } } };
  if (url.includes("healthchecks.io")) return { checks: CHECKS };
  if (url.includes("/labels")) return { results: [{ name: "suggested", color: "grey" }] };
  if (url.includes("todoist")) {
    const decoded = decodeURIComponent(url);
    const activeTasks = () => [...demoTasks.values()].filter((t) => !t.checked);
    const dueDayOf = (t: DemoTask) => (t.due?.date ? t.due.date.slice(0, 10) : null);
    if (url.includes("/projects")) return { results: DEMO_PROJECTS };
    if (url.includes("/sections")) return { results: DEMO_SECTIONS };
    if (url.includes("/sync") && method === "POST") {
      const params = new URLSearchParams(body ?? "");
      const commands = JSON.parse(params.get("commands") ?? "[]") as Array<{
        type: string;
        uuid?: string;
        args?: Record<string, any>;
      }>;
      const sync_status: Record<string, string> = {};
      for (const cmd of commands) {
        if (!cmd.uuid) continue;
        const t = cmd.args?.id ? demoTasks.get(String(cmd.args.id)) : undefined;
        if (t) {
          if (cmd.type === "item_update") {
            if ("due" in cmd.args!) t.due = cmd.args!.due ? { ...cmd.args!.due } : null;
            if (Array.isArray(cmd.args!.labels)) t.labels = [...cmd.args!.labels];
          } else if (cmd.type === "item_move") {
            if (cmd.args!.section_id) {
              const sec = DEMO_SECTIONS.find((s) => s.id === cmd.args!.section_id);
              t.section_id = String(cmd.args!.section_id);
              if (sec) t.project_id = sec.project_id;
            } else if (cmd.args!.project_id) {
              t.project_id = String(cmd.args!.project_id);
              t.section_id = null;
            }
          } else if (cmd.type === "item_close") {
            t.checked = true;
          }
        }
        sync_status[cmd.uuid] = "ok";
      }
      return { sync_status };
    }
    if (url.includes("/close") && method === "POST") {
      const match = /\/tasks\/([^/]+)\/close/.exec(decoded);
      if (match && demoTasks.has(match[1])) demoTasks.get(match[1])!.checked = true;
      return {};
    }
    if (method === "POST" && url.endsWith("/tasks")) {
      const payload = JSON.parse(body ?? "{}") as {
        content?: string;
        description?: string;
        due_string?: string;
        priority?: number;
        project_id?: string;
        section_id?: string;
      };
      const dueIso =
        payload.due_string && /^\d{4}-\d{2}-\d{2}$/.test(payload.due_string)
          ? payload.due_string
          : payload.due_string === "friday"
            ? "2027-02-19"
            : null;
      const sec = payload.section_id ? DEMO_SECTIONS.find((s) => s.id === payload.section_id) : undefined;
      const created = task(`created-${nextDemoTaskSeq++}`, payload.content ?? "Created task", dueIso, {
        description: payload.description ?? "",
        priority: payload.priority ?? 1,
        project_id: payload.project_id ?? sec?.project_id ?? "proj-inbox",
        section_id: payload.section_id ?? null,
      });
      demoTasks.set(created.id, created);
      return created;
    }
    if (decoded.includes("ids=")) {
      const ids = (decoded.split("ids=")[1] ?? "").split("&")[0].split(",");
      return { results: activeTasks().filter((t) => ids.includes(t.id)) };
    }
    const rangeMatch = /due after:\s*(\d{4}-\d{2}-\d{2})\s*&\s*due before:\s*(\d{4}-\d{2}-\d{2})/.exec(decoded);
    if (rangeMatch) {
      const [, after, before] = rangeMatch;
      return {
        results: activeTasks().filter((t) => {
          const d = dueDayOf(t);
          return d !== null && d > after && d < before && !t.labels.includes("suggested") && t.project_id !== "proj-agent";
        }),
      };
    }
    if (decoded.includes("no date & !#Inbox")) {
      return {
        results: activeTasks().filter(
          (t) =>
            !dueDayOf(t) &&
            t.project_id !== "proj-inbox" &&
            t.project_id !== "proj-qf" &&
            t.project_id !== "proj-agent" &&
            !t.labels.includes("suggested"),
        ),
      };
    }
    if (decoded.includes("#Agent") && decoded.includes("/Review") && decoded.includes("@proposal")) {
      return {
        results: activeTasks().filter(
          (t) =>
            t.project_id === "proj-agent" &&
            t.section_id === "sec-agent-review" &&
            t.labels.includes("proposal") &&
            !t.labels.includes("suggested"),
        ),
      };
    }
    if (decoded.includes("@suggested") && !decoded.includes("!@suggested")) {
      return { results: activeTasks().filter((t) => t.labels.includes("suggested")) };
    }
    if (decoded.includes("overdue & !@suggested")) {
      return {
        results: activeTasks().filter((t) => {
          const d = dueDayOf(t);
          return d !== null && d < "2027-02-18" && !t.labels.includes("suggested") && t.project_id !== "proj-agent";
        }),
      };
    }
    if (decoded.includes("#Inbox")) {
      return {
        results: activeTasks().filter((t) => t.project_id === "proj-inbox" && !t.labels.includes("suggested")),
      };
    }
    if (decoded.includes("#Quarterly Focus")) {
      return {
        results: activeTasks().filter((t) => t.project_id === "proj-qf" && !t.labels.includes("suggested")),
      };
    }
    return { results: TASKS };
  }
  return {};
}

const demoPlanTurns = new Map<string, Array<{ message: string; lines: string[]; status: "replied" }>>();

const q = new URLSearchParams(location.search);

const initialWeek = q.get("personal") === "0" ? (() => { const { personal: _p, ...rest } = week; return rest; })() : week;
const demoFiles: Record<string, { content: string; mtime: number }> = {
  "feed.json": { content: JSON.stringify(feed), mtime: 1 },
  "quarterly-focus.json": { content: JSON.stringify(focus), mtime: 1 },
  "meeting-prep.json": { content: JSON.stringify(prep), mtime: 1 },
  "week.json": { content: JSON.stringify(initialWeek), mtime: 1 },
};

mockWindows(q.get("window") === "weekly-studio" ? "weekly-studio" : "canvas-demo");
mockIPC(
  (cmd, args) => {
    const a = (args ?? {}) as Record<string, any>;
    if (cmd === "read_config_file") {
      const f = demoFiles[a.name];
      return f ? { ...f } : null;
    }
    if (cmd === "write_config_file") {
      const current = demoFiles[a.name];
      if (typeof a.expectedMtime === "number" && current && current.mtime !== a.expectedMtime) {
        throw new Error("conflict");
      }
      const nextMtime = (current?.mtime ?? 0) + 1;
      demoFiles[a.name] = { content: String(a.content ?? ""), mtime: nextMtime };
      return nextMtime;
    }
    if (cmd === "open_weekly_studio" || cmd === "close_weekly_studio" || cmd === "open_external") {
      return null;
    }
    if (cmd === "http_request") {
      return { status: 200, body: JSON.stringify(http(a.request.url, a.request.method, a.request.body)) };
    }
    if (cmd === "calendar_events") return demoEvents.filter((e) => e.start >= a.start && e.start < a.end);
    if (cmd === "calendar_create_event") {
      const id = `demo-cal-${nextDemoEventSeq++}`;
      const created = {
        id,
        title: String(a.title ?? "Focus Block"),
        start: Number(a.startMs),
        end: Number(a.endMs),
        calendarId: String(a.calendarId ?? "work"),
        calendar: "Work",
        notes: a.notes ?? null,
      };
      demoEvents.push(ev(id, created.title, created.start, created.end, "#c9a45c"));
      return created;
    }
    if (cmd === "calendar_delete_event") {
      const id = String(a.eventId ?? "");
      if (id.includes("@")) throw new Error("Composite occurrence IDs containing '@' cannot be deleted safely.");
      demoEvents = demoEvents.filter((e) => e.id !== id);
      return null;
    }
    if (cmd === "assistant_threads") {
      return {
        threads: [{ id: "task-t1", status: "replied" }],
        folder: "/Users/alex/notes",
        folder_exists: true,
        claude_found: true,
      };
    }
    if (cmd === "assistant_send") {
      const thread = String(a.thread ?? "");
      const turns = demoPlanTurns.get(thread) ?? [];
      const replyText = [
        "I staged a protected 90-minute morning focus block on Wednesday before your architecture sync and scheduled the overdue fallback-flag audit for Tuesday.",
        "",
        "```talos-plan-patch",
        JSON.stringify(
          {
            summary: "Added Wed 9:00–10:00 focus block and scheduled overdue fallback audit for Tue",
            addFocusBlocks: [
              {
                id: "fb-wed-ai",
                title: "Deep work: tenant #8–#10 rollout",
                date: "2027-02-17",
                start: "09:00",
                end: "10:00",
                goalId: "make-search-fast",
                priorityId: "p-indexing",
              },
            ],
            scheduleTasks: [{ taskId: "o2", day: "2027-02-16" }],
          },
          null,
          2,
        ),
        "```",
      ].join("\n");
      turns.push({
        message: String(a.message ?? ""),
        lines: [JSON.stringify({ type: "assistant", message: { id: `m-plan-${turns.length + 1}`, content: [{ type: "text", text: replyText }] } })],
        status: "replied",
      });
      demoPlanTurns.set(thread, turns);
      return turns.length;
    }
    if (cmd === "assistant_new") {
      demoPlanTurns.delete(String(a.thread ?? ""));
      return null;
    }
    if (cmd === "assistant_stop") return null;
    if (cmd === "assistant_read") {
      const custom = demoPlanTurns.get(String(a.thread ?? ""))?.[Number(a.turn) - 1];
      if (custom) {
        return {
          message: custom.message,
          lines: custom.lines.slice(Number(a.offset ?? 0)),
          offset: custom.lines.length,
          status: custom.status,
          error: null,
        };
      }
      return a.thread === "task-t1" && a.turn === 1
        ? { message: "Add my review notes to the standup minutes and draft a reply to Priya", lines: CHAT.slice(a.offset), offset: CHAT.length, status: "replied", error: null }
        : null;
    }
    if (cmd === "calendar_list") return [{ id: "work", title: "Work", source: "Google", color: "#4f8cc9" }];
    return null;
  },
  { shouldMockEvents: true },
);

// ?window=weekly-studio(&personal=0) renders the full-screen Friday Recap Studio.
// ?w=feed&width=380&height=420&title=Pulse&config={...}&click=.selector&clickText=Text&notitle=1&bg=%23hex&wall=NN
// ?scene=desktop lays out several widgets like a real desktop instead; center=1 centers the stage in the window.
// Page backdrop behind the frosted widgets: a CSS color (bg=%23101218), or wall=NN for one of the Quote widget's
// landscapes as a desktop wallpaper. Default: the app's own background.
const wall = q.get("wall");
document.body.style.background =
  q.get("window") === "weekly-studio"
    ? "#111110"
    : wall
      ? `center / cover no-repeat url(${new URL(`../src/assets/landscapes/${wall.padStart(2, "0")}.jpg`, import.meta.url).href})`
      : (q.get("bg") ?? "rgb(22 25 36)");
document.body.style.minHeight = "100vh";

type Placed = { type: string; x?: number; y?: number; w?: number; h?: number; title?: string; config?: Config };

// A desktop: Theme and Clock on the left, Pulse in the middle, Agenda on the right.
const NOTE_HTML = [
  "<h2>Search sync prep</h2>",
  '<p>Before the 1:1: <a data-todoist-task="t1" class="task-chip">Review Priya\'s backfill fix</a></p>',
  '<div data-linear-project="a1b2c3d4e5f6" data-url="https://linear.app/acme/project/indexing-pipeline-a1b2c3d4e5f6">Indexing pipeline</div>',
  '<div data-linear-project="b2c3d4e5f6a1" data-url="https://linear.app/acme/project/ranking-v2-b2c3d4e5f6a1">Ranking v2</div>',
  '<p>Background in <a data-wikilink="Search rewrite RFC">Search rewrite RFC</a></p>',
].join("");

// The desktop's scratch pad: the same prep plus a short list, so the tall note looks used.
const DESKTOP_NOTE =
  NOTE_HTML +
  [
    "<h3>Load tests</h3>",
    '<ul data-type="taskList">',
    '<li data-type="taskItem" data-checked="true">Pick the ten largest tenants</li>',
    '<li data-type="taskItem" data-checked="false">Find an owner (Sam?)</li>',
    '<li data-type="taskItem" data-checked="false">Nightly run against a copy</li>',
    "</ul>",
  ].join("");

const SMALL_NOTE = [
  '<p><a data-todoist-task="t1" class="task-chip">Review Priya\'s backfill fix</a></p>',
  '<div data-linear-project="a1b2c3d4e5f6" data-url="https://linear.app/acme/project/indexing-pipeline-a1b2c3d4e5f6">Indexing pipeline</div>',
].join("");

const SCENES: Record<string, Placed[]> = {
  note: [{ type: "note", x: 40, y: 40, w: 420, h: 400, title: "Scratch pad", config: { html: NOTE_HTML, color: "yellow" } }],
  // Today (notes, agenda), then the bigger picture (theme, goals), then health (focus, habits).
  desktop: [
    { type: "note", x: 40, y: 48, w: 300, h: 654, title: "Scratch pad", config: { html: DESKTOP_NOTE, color: "yellow" } },
    { type: "agenda", x: 364, y: 48, w: 360, h: 654 },
    { type: "theme", x: 748, y: 48, w: 290, h: 330 },
    { type: "feed", x: 748, y: 402, w: 290, h: 300 },
    { type: "focus", x: 1062, y: 48, w: 262, h: 240 },
    { type: "habitherd", x: 1062, y: 312, w: 262, h: 390, config: { herd: "none", view: "today" } },
  ],
};

function Widget({ type, x, y, w, h, title, config }: Placed) {
  const mod = registry[type];
  const [attention, setAtt] = useState<{ level: Attention; message?: string }>({ level: "ok" });
  const reportAttention = useCallback(
    (level: Attention, message?: string) =>
      setAtt((prev) => (prev.level === level && prev.message === message ? prev : { level, message })),
    [],
  );
  const [cfg, setCfg] = useState<Config>({ ...mod.defaults.config, ...config });
  const W = mod.component;
  // Same as WidgetFrame: notes take their paper color from config.
  const paper = mod.look === "note" ? NOTE_COLORS[String(cfg.color ?? "yellow")] : undefined;
  const placed = x === undefined ? { position: "relative" as const } : { position: "absolute" as const, left: x, top: y };
  return (
    <div
      className={`widget kind-${mod.look} attention-${attention.level}`}
      style={{ ...placed, width: w ?? mod.defaults.w, height: h ?? mod.defaults.h, background: paper, ["--note-bg" as string]: paper }}
    >
      {q.get("notitle") ? null : (
        <div className="widget-bar">
          <span className="widget-title">{title ?? mod.defaults.title}</span>
          {attention.message ? <span className="widget-attention">{attention.message}</span> : null}
        </div>
      )}
      <div className="widget-body">
        <W config={cfg} setConfig={(p) => setCfg((c) => ({ ...c, ...p }))} setAttention={reportAttention} setTitle={() => {}} />
      </div>
    </div>
  );
}

function Harness() {
  const [pop, setPop] = useState<{ type: string; data: unknown } | null>(null);
  useEffect(() => {
    const off = listen<{ type: string; data: unknown }>("popover", (e) => setPop(e.payload));
    // click=<css selector> or clickText=<exact text of the element to click>
    const sel = q.get("click");
    const text = q.get("clickText");
    const target = () =>
      text
        ? (document.evaluate(`//*[normalize-space(text())=${JSON.stringify(text)}]`, document, null, 9).singleNodeValue as HTMLElement | null)
        : sel
          ? (document.querySelector(sel) as HTMLElement | null)
          : null;
    if (sel || text) setTimeout(() => target()?.click(), 900);
    return () => void off.then((f) => f());
  }, []);
  const scene = SCENES[q.get("scene") ?? ""];
  if (scene) return <div style={{ position: "relative" }}>{scene.map((p) => <Widget key={p.type} {...p} />)}</div>;
  const P = pop ? registry[pop.type]?.popover : undefined;
  return (
    <div id="stage" className={q.get("center") ? "centered" : undefined}>
      <Widget
        type={q.get("w") ?? "feed"}
        w={q.get("width") ? Number(q.get("width")) : undefined}
        h={q.get("height") ? Number(q.get("height")) : undefined}
        title={q.get("title") ?? undefined}
        config={JSON.parse(q.get("config") ?? "{}")}
      />
      {P && pop ? (
        <div className="popover" style={{ width: registry[pop.type]?.popoverWidth ?? 400 }}>
          <P data={pop.data} close={() => setPop(null)} />
        </div>
      ) : null}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  q.get("window") === "weekly-studio" ? (
    <WeeklyStudioApp />
  ) : (
    <FocusLogContext.Provider value={{ sessions: FOCUS, add: () => {} }}>
      <Harness />
    </FocusLogContext.Provider>
  ),
);
