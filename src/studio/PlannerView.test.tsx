// @vitest-environment happy-dom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { TurnPage, TurnStatus } from "../ai/assistant";
import type { Task } from "../widgets/todoist";
import { type WeekData, parseWeek } from "../widgets/week";
import weekFixture from "../widgets/fixtures/week.json";
import PlannerView, { type PlannerViewProps } from "./PlannerView";
import {
  FOCUS_BLOCK_CALENDAR_NOTE,
  WEEKEND_LOCKED_BY_RECAP_MESSAGE,
  applyPlanPatch,
  buildStagedDecision,
  buildTaskCatalog,
  createInitialStagedState,
  emptyBuckets,
  isAgentProposalItem,
  resolveWeekSwitcher,
  syncLockedWeek,
  weeklyPlanThreadId,
} from "./plannerUtils";
import { makeInitialDirectionDraft } from "./recapUtils";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ emit: vi.fn(), listen: vi.fn(async () => () => {}) }));

const at = (day: number, h: number, m = 0) => new Date(2026, 10, day, h, m).getTime();

const PROJECTS = [
  { id: "proj-inbox", name: "Inbox", is_inbox_project: true },
  { id: "proj-qf", name: "Quarterly Focus", is_inbox_project: false },
  { id: "proj-agent", name: "Agent", is_inbox_project: false },
];

const SECTIONS = [
  { id: "sec-reliable", project_id: "proj-qf", name: "Ship a reliable product" },
  { id: "sec-agent-ready", project_id: "proj-agent", name: "Ready" },
  { id: "sec-agent-review", project_id: "proj-agent", name: "Review" },
];

const OVERDUE_TASKS = [
  { id: "ov-1", content: "Close flaky checkout timeout test", priority: 4, due: { date: "2026-11-14" }, labels: [] },
];
const INBOX_TASKS = [
  { id: "in-1", content: "Reply to Riley on staging logs", priority: 2, due: null, labels: [], project_id: "proj-inbox" },
];
const GOAL_TASKS = [
  {
    id: "gl-1",
    content: "Verify release candidate checklist",
    priority: 3,
    due: { date: "2026-11-18" },
    labels: [],
    project_id: "proj-qf",
    section_id: "sec-reliable",
  },
];
const BACKLOG_TASKS = [
  { id: "bl-1", content: "Archive old staging seed scripts", priority: 1, due: null, labels: [] },
];
const SCHEDULED_BACKLOG_TASKS = [
  {
    id: "bl-scheduled-1",
    content: "Previously scheduled backlog audit",
    priority: 2,
    due: { date: "2026-11-19" },
    labels: [],
  },
];
const SUGGESTED_TASKS = [
  {
    id: "sug-1",
    content: "Pair with Riley on reliable checkout staging smoke test",
    priority: 3,
    due: null,
    labels: ["suggested"],
    project_id: "proj-agent",
    section_id: "sec-agent-review",
    description:
      "Agreed in triage to automate the checkout smoke test.\n\nDue: thursday\nFrom [Release triage](https://example.com/meeting/99)",
  },
];
const AGENT_PROPOSAL_TASKS = [
  {
    id: "ag-1",
    content: "Draft reliable product rollback runbook",
    priority: 3,
    due: null,
    labels: ["proposal"],
    project_id: "proj-agent",
    section_id: "sec-agent-review",
  },
  // Guardrail: even if a @suggested item leaks into Agent query, PlannerView excludes it from Agent Proposals.
  {
    id: "sug-1",
    content: "Pair with Riley on reliable checkout staging smoke test",
    priority: 3,
    due: null,
    labels: ["suggested", "proposal"],
    project_id: "proj-agent",
    section_id: "sec-agent-review",
  },
];

const CAL_EVENTS = [
  {
    id: "ev-this-mon@1",
    title: "Release standup",
    start: at(16, 11, 0),
    end: at(16, 11, 30),
    allDay: false,
    calendar: "Work",
    color: "#4f8cc9",
    optional: false,
  },
  {
    id: "ev-next-mon@1",
    title: "Post-release retrospective",
    start: at(23, 10, 0),
    end: at(23, 11, 0),
    allDay: false,
    calendar: "Work",
    color: "#c98a4f",
    optional: false,
  },
];

const BASE_WEEK: WeekData = {
  ...(weekFixture as unknown as WeekData),
  plan: {
    ...(weekFixture as unknown as WeekData).plan!,
    status: "draft",
    confirmedAt: null,
    focusBlocks: (weekFixture as unknown as WeekData).plan!.focusBlocks.map((b) => ({ ...b, calendarId: null })),
  },
  feeds: [
    {
      id: "recap-only-feed",
      title: "Recap Only Notes",
      placement: "recap",
      items: [{ title: "Should not appear in Plan" }],
    },
    {
      id: "plan-only-feed",
      title: "Monday Triage Queue",
      placement: "plan",
      items: [{ title: "Review two pending PRs", subtitle: "Data team", date: "2026-11-23", url: null }],
    },
    {
      id: "both-feed",
      title: "Local Weekend Events",
      placement: "both",
      items: [{ title: "Saturday Farmers Market", subtitle: "9:00 AM", date: "2026-11-21", url: "https://example.com/market" }],
    },
  ],
};

let turns: Array<{ message: string; lines: string[]; status: TurnStatus; error?: string }>;
let sendCalls: Array<Record<string, unknown>>;
let todoistGetUrls: string[];
let syncHttpCalls: Array<{ url: string; method: string; body?: string }>;
let createCalCalls: Array<Record<string, unknown>>;
let deleteCalCalls: Array<Record<string, unknown>>;
let writeConfigCalls: Array<Record<string, unknown>>;
let failCreateTitle: string | null;
let failWriteConfigError: string | null;
let failSyncOnce: boolean;
let failCalendarFetch: string | null;
let failTodoistOverdue: string | null;
let mockProjects: typeof PROJECTS;
let mockSections: typeof SECTIONS;
let mockOverdueTasks: Task[];
let mockSuggestedTasks: Task[];
let mockAgentProposalTasks: Task[];
let mockCalEvents: typeof CAL_EVENTS;
let createdSeq: number;
let sourceGate: Promise<void> | null;

function makeDataTransfer() {
  const store = new Map<string, string>();
  return {
    effectAllowed: "all",
    setData: (type: string, value: string) => {
      store.set(type, value);
    },
    getData: (type: string) => store.get(type) ?? "",
  };
}

function dispatchDrag(
  el: Element,
  type: "dragstart" | "dragover" | "drop" | "dragend",
  dt: ReturnType<typeof makeDataTransfer>,
) {
  const event = new Event(type, { bubbles: true, cancelable: true }) as Event & { dataTransfer: typeof dt };
  Object.defineProperty(event, "dataTransfer", { value: dt });
  el.dispatchEvent(event);
}

function decodeSyncCommands(): Array<{ type: string; uuid: string; args: Record<string, any> }> {
  return syncHttpCalls
    .filter((c) => c.url.includes("/sync"))
    .flatMap((c) => {
      const params = new URLSearchParams(c.body ?? "");
      return JSON.parse(params.get("commands") ?? "[]") as Array<{
        type: string;
        uuid: string;
        args: Record<string, any>;
      }>;
    });
}

beforeEach(() => {
  turns = [];
  sendCalls = [];
  todoistGetUrls = [];
  syncHttpCalls = [];
  createCalCalls = [];
  deleteCalCalls = [];
  writeConfigCalls = [];
  failCreateTitle = null;
  failWriteConfigError = null;
  failSyncOnce = false;
  failCalendarFetch = null;
  failTodoistOverdue = null;
  mockProjects = PROJECTS;
  mockSections = SECTIONS;
  mockOverdueTasks = OVERDUE_TASKS;
  mockSuggestedTasks = SUGGESTED_TASKS;
  mockAgentProposalTasks = AGENT_PROPOSAL_TASKS;
  mockCalEvents = CAL_EVENTS;
  createdSeq = 0;
  sourceGate = null;

  vi.mocked(invoke).mockReset().mockImplementation(async (cmd, args) => {
    const a = (args ?? {}) as Record<string, any>;
    if (cmd === "calendar_events") {
      await sourceGate;
      if (failCalendarFetch) throw new Error(failCalendarFetch);
      return mockCalEvents;
    }
    if (cmd === "calendar_list") return [{ id: "wrong-first-cal", title: "Secondary", source: "Google", color: "#4f8cc9" }];
    if (cmd === "calendar_create_event") {
      createCalCalls.push(a);
      if (failCreateTitle && String(a.title).includes(failCreateTitle)) {
        throw new Error("Calendar write permission rejected");
      }
      createdSeq += 1;
      return {
        id: `EK-CREATED-${createdSeq}`,
        title: a.title,
        start: a.startMs,
        end: a.endMs,
        calendarId: a.calendarId ?? "eventkit-default",
        calendar: "Default",
        notes: a.notes ?? null,
      };
    }
    if (cmd === "calendar_delete_event") {
      deleteCalCalls.push(a);
      if (String(a.eventId).includes("@")) throw new Error("Composite occurrence IDs cannot be deleted");
      return undefined;
    }
    if (cmd === "write_config_file") {
      writeConfigCalls.push(a);
      if (failWriteConfigError) throw new Error(failWriteConfigError);
      return 42;
    }
    if (cmd === "assistant_threads") {
      return { threads: [], folder: "/Users/alex/notes", folder_exists: true, claude_found: true };
    }
    if (cmd === "assistant_read") {
      const t = turns[Number(a.turn) - 1];
      if (!t) return null;
      return {
        message: t.message,
        lines: t.lines.slice(Number(a.offset ?? 0)),
        offset: t.lines.length,
        status: t.status,
        error: t.error ?? null,
      } satisfies TurnPage;
    }
    if (cmd === "assistant_send") {
      sendCalls.push(a);
      return turns.push({ message: String(a.message ?? ""), lines: [], status: "working" });
    }
    if (cmd === "assistant_new") {
      turns = [];
      return undefined;
    }
    if (cmd === "http_request") {
      const req = a.request as { url: string; method: string; body?: string };
      const url = decodeURIComponent(req.url);
      if (req.method === "POST") {
        syncHttpCalls.push(req);
        if (url.includes("/sync")) {
          if (failSyncOnce) {
            failSyncOnce = false;
            return { status: 500, body: "Todoist sync transient failure" };
          }
          const params = new URLSearchParams(req.body ?? "");
          const cmds = JSON.parse(params.get("commands") ?? "[]") as Array<{ uuid: string }>;
          return {
            status: 200,
            body: JSON.stringify({ sync_status: Object.fromEntries(cmds.map((c) => [c.uuid, "ok"])) }),
          };
        }
        if (url.endsWith("/tasks")) {
          const body = JSON.parse(req.body ?? "{}") as { content?: string };
          return { status: 200, body: JSON.stringify({ id: "new-task-1", content: body.content ?? "Task", priority: 1, due: null }) };
        }
        return { status: 200, body: "{}" };
      }
      await sourceGate;
      todoistGetUrls.push(url);
      if (url.includes("/projects")) return { status: 200, body: JSON.stringify({ results: mockProjects }) };
      if (url.includes("/sections")) return { status: 200, body: JSON.stringify({ results: mockSections }) };
      if (url.includes("ids=")) {
        return { status: 200, body: JSON.stringify({ results: mockSuggestedTasks }) };
      }
      if (url.includes("due after:") && url.includes("due before:")) {
        return { status: 200, body: JSON.stringify({ results: SCHEDULED_BACKLOG_TASKS }) };
      }
      if (url.includes("no date")) return { status: 200, body: JSON.stringify({ results: BACKLOG_TASKS }) };
      if (url.includes("#Agent") && url.includes("/Review") && url.includes("@proposal")) {
        return { status: 200, body: JSON.stringify({ results: mockAgentProposalTasks }) };
      }
      if (url.includes("@suggested") && !url.includes("!@suggested")) {
        return { status: 200, body: JSON.stringify({ results: mockSuggestedTasks }) };
      }
      if (url.includes("overdue")) {
        if (failTodoistOverdue) return { status: 503, body: failTodoistOverdue };
        return { status: 200, body: JSON.stringify({ results: mockOverdueTasks }) };
      }
      if (url.includes("#Inbox")) return { status: 200, body: JSON.stringify({ results: INBOX_TASKS }) };
      if (url.includes("#Quarterly Focus")) return { status: 200, body: JSON.stringify({ results: GOAL_TASKS }) };
      return { status: 200, body: JSON.stringify({ results: [] }) };
    }
    return undefined;
  });
});

let root: Root | undefined;
let host: HTMLDivElement | undefined;

afterEach(async () => {
  await act(async () => {
    root?.unmount();
  });
  host?.remove();
  root = undefined;
  host = undefined;
});

const settle = (ms = 80) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));

async function renderPlanner(overrides: Partial<PlannerViewProps> = {}) {
  const onOpenRecap = vi.fn();
  const onWeekSaved = vi.fn();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  const week = overrides.week ?? BASE_WEEK;
  await act(async () => {
    root!.render(
      <PlannerView
        week={week}
        weekMtime={7}
        directionDraft={makeInitialDirectionDraft(week)}
        onOpenRecap={onOpenRecap}
        onWeekSaved={onWeekSaved}
        {...overrides}
      />,
    );
  });
  await settle();
  return { el: host, onOpenRecap, onWeekSaved };
}

async function requestPatch(el: HTMLElement, patch: object) {
  await act(async () => void el.querySelector<HTMLButtonElement>(".planner-starter-prompt")!.click());
  const text = ["Plan", "```talos-plan-patch", JSON.stringify(patch), "```"].join("\n");
  turns[0].lines.push(JSON.stringify({
    type: "assistant", message: { id: "patch", content: [{ type: "text", text }] },
  }));
  turns[0].status = "replied";
  await settle(400);
}

describe("PlannerView", () => {
  it("warns Claude while Calendar and Todoist are loading", async () => {
    let release!: () => void;
    sourceGate = new Promise((resolve) => { release = resolve; });
    const { el } = await renderPlanner();
    await act(async () => void el.querySelector<HTMLButtonElement>(".planner-starter-prompt")!.click());
    expect(sendCalls[0].context).toContain("CALENDAR LOADING");
    expect(sendCalls[0].context).toContain("TODOIST LOADING");
    expect(sendCalls[0].context).not.toContain("no calendar meetings");
    await act(async () => release());
  });

  it("sends scheduled-only tasks to Claude and supersedes Later with exact due dates", async () => {
    const { el } = await renderPlanner();
    await act(async () => void el.querySelector<HTMLButtonElement>(".planner-action-later")!.click());
    await requestPatch(el, {
      scheduleTasks: [{ taskId: "ov-1", day: "2026-11-20" }, { taskId: "bl-scheduled-1", day: "2026-11-17" }],
    });
    expect(String(sendCalls[0].context).match(/\[bl-scheduled-1\]/g)).toHaveLength(1);
    expect(el.querySelector('[data-drop-kind="day-strip"][data-day="2026-11-20"]')?.textContent).toContain(OVERDUE_TASKS[0].content);
    expect(el.querySelector('[data-drop-kind="day-strip"][data-day="2026-11-17"]')?.textContent).toContain(SCHEDULED_BACKLOG_TASKS[0].content);
    await act(async () => void el.querySelector<HTMLButtonElement>(".planner-lock-sync-btn")!.click());
    expect(decodeSyncCommands().map(({ args }) => [args.id, args.due.date])).toEqual([
      ["ov-1", "2026-11-20"], ["bl-scheduled-1", "2026-11-17"],
    ]);
  });

  it("rejects invisible adds and updates while allowing blocks inside the configured grid", async () => {
    const { el } = await renderPlanner({ week: { ...BASE_WEEK, workHours: { start: 8, end: 16 } } });
    await requestPatch(el, {
      updateFocusBlocks: [
        { id: "fb-mon-1", start: "02:00", end: "03:00" },
        { id: "fb-wed-1", date: "2026-11-22" },
      ],
      addFocusBlocks: [
        { title: "Late", date: "2026-11-16", start: "15:30", end: "16:01" },
        { title: "Saturday", date: "2026-11-28", start: "09:00", end: "10:00" },
        { title: "Early", date: "2026-11-19", start: "08:00", end: "09:00" },
      ],
    });
    expect(el.querySelector(".planner-patch-rejected")?.textContent).toContain("outside visible work days or hours");
    await act(async () => void el.querySelector<HTMLButtonElement>(".planner-lock-sync-btn")!.click());
    expect(createCalCalls.map((c) => c.startMs)).toEqual([at(16, 9), at(18, 10), at(19, 8)]);
  });

  it("never files explicit Claude goals into another project's section, even when it has the right name", async () => {
    mockProjects = [PROJECTS[0]];
    mockSections = [{ ...SECTIONS[0], project_id: "shared-project" }];
    const { el } = await renderPlanner({
      week: { ...BASE_WEEK, plan: { ...BASE_WEEK.plan!, focusBlocks: [] } },
    });
    await requestPatch(el, { decisions: [{ taskId: "sug-1", action: "accept", targetGoalId: "ship-a-reliable-product" }] });
    await act(async () => void el.querySelector<HTMLButtonElement>(".planner-lock-sync-btn")!.click());
    const taskPost = syncHttpCalls.find((c) => c.url.endsWith("/tasks"));
    expect(taskPost).toBeDefined();
    const payload = JSON.parse(taskPost!.body ?? "{}") as Record<string, unknown>;
    expect(payload.section_id).toBeUndefined();
    expect(payload.project_id).toBeUndefined();
  });

  it("reuses the confirmed placement when the same task is dropped onto it again", async () => {
    const { el } = await renderPlanner({ week: { ...BASE_WEEK, plan: { ...BASE_WEEK.plan!, focusBlocks: [] } } });
    await act(async () => void el.querySelector<HTMLButtonElement>('[data-bucket="inbox"]')!.click());
    for (let i = 0; i < 2; i++) {
      const task = el.querySelector('[data-task-id="in-1"]')!;
      const slot = el.querySelector('[data-drop-kind="time-slot"][data-day="2026-11-16"][data-start="13:00"]')!;
      const dt = makeDataTransfer();
      await act(async () => {
        dispatchDrag(task, "dragstart", dt);
        dispatchDrag(slot, "drop", dt);
        dispatchDrag(task, "dragend", dt);
      });
      await act(async () => void el.querySelector<HTMLButtonElement>(".planner-lock-sync-btn")!.click());
    }
    expect(createCalCalls).toHaveLength(1);
    expect(writeConfigCalls).toHaveLength(2);
    for (const write of writeConfigCalls) {
      const blocks = parseWeek(String(write.content))!.plan!.focusBlocks;
      expect(blocks.map((b) => [b.id, b.calendarEventId])).toEqual([["fb-stage-in-1-2026-11-16-1300", "EK-CREATED-1"]]);
    }
  });

  it("rejects duplicate block IDs before writing to Todoist, Calendar or disk", async () => {
    const [one, two] = BASE_WEEK.plan!.focusBlocks;
    const { el } = await renderPlanner({
      week: { ...BASE_WEEK, plan: { ...BASE_WEEK.plan!, focusBlocks: [one, { ...two, id: one.id }] } },
    });
    await act(async () => void el.querySelector<HTMLButtonElement>(".planner-action-later")!.click());
    await act(async () => void el.querySelector<HTMLButtonElement>(".planner-lock-sync-btn")!.click());
    expect(el.textContent).toContain("Duplicate focus block IDs");
    expect([...createCalCalls, ...syncHttpCalls, ...writeConfigCalls]).toEqual([]);
  });

  it("keeps same-title, same-time meetings visible without a matching event ID", async () => {
    const [proposal, synced] = BASE_WEEK.plan!.focusBlocks;
    mockCalEvents = [
      { ...CAL_EVENTS[0], id: "other", title: proposal.title, start: at(16, 9), end: at(16, 10, 30) },
      { ...CAL_EVENTS[0], id: "event@local", title: synced.title, start: at(18, 10), end: at(18, 11, 30) },
      { ...CAL_EVENTS[0], id: "event" },
    ];
    const { el } = await renderPlanner({
      week: { ...BASE_WEEK, plan: { ...BASE_WEEK.plan!, focusBlocks: [proposal, { ...synced, calendarEventId: "event" }] } },
    });
    expect(el.querySelector('[data-event-id="other"]')).not.toBeNull();
    expect(el.querySelector('[data-event-id="event@local"]')).not.toBeNull();
    expect(el.querySelector('[data-event-id="event"]')).toBeNull();
  });

  it("renders 3-column layout, switches This Week <-> Next Week, shows 2-week scheduled tasks, and links whisper to Recap", async () => {
    const { el, onOpenRecap } = await renderPlanner();

    expect(el.querySelector(".planner-task-rail")).not.toBeNull();
    expect(el.querySelector(".planner-calendar-column")).not.toBeNull();
    expect(el.querySelector(".planner-chat-rail")).not.toBeNull();

    // Separate Priorities and Practice segments both rendered in the 1-line whisper
    expect(el.querySelector(".planner-whisper-priorities")?.textContent).toContain("Close the top 5 staging regressions");
    expect(el.querySelector(".planner-whisper-practice")?.textContent).toContain("Start every morning with one 90-minute maker block");
    await act(async () => void el.querySelector<HTMLButtonElement>(".planner-recap-link")!.click());
    expect(onOpenRecap).toHaveBeenCalledOnce();

    // Independent 2-week scheduled Todoist task appears in Thu 2026-11-19 Tasks strip
    expect(el.querySelector('[data-drop-kind="day-strip"][data-day="2026-11-19"]')?.textContent).toContain(
      "Previously scheduled backlog audit",
    );

    // This Week shows Mon-Fri, shutdown label, and This Week events/blocks
    expect(el.querySelectorAll("[data-day-header]").length).toBe(5);
    expect(el.querySelector(".planner-shutdown-label")?.textContent).toContain("3:00 PM Shutdown");
    expect(el.textContent).toContain("Release standup");
    expect(el.textContent).not.toContain("Post-release retrospective");

    // Switch to Next Week
    await act(async () => void el.querySelector<HTMLButtonElement>('[data-week-toggle="next"]')!.click());
    expect(el.querySelector(".planner-week-range")?.textContent).toContain("Nov 23");
    expect(el.textContent).toContain("Post-release retrospective");
    expect(el.textContent).not.toContain("Release standup");

    // Weekend toggle expands to 7 days
    await act(async () => void el.querySelector<HTMLButtonElement>(".planner-weekend-toggle")!.click());
    expect(el.querySelectorAll("[data-day-header]").length).toBe(7);
  });

  it("switches all 6 Todoist filters, keeps Suggested and Agent Proposals strictly distinct, and stages inline actions without external writes", async () => {
    const { el } = await renderPlanner();

    const switchBucket = async (id: string) => {
      await act(async () => void el.querySelector<HTMLButtonElement>(`[data-bucket="${id}"]`)!.click());
    };

    expect(el.querySelector(".planner-task-list")?.textContent).toContain("Close flaky checkout timeout test");

    await switchBucket("inbox");
    expect(el.querySelector(".planner-task-list")?.textContent).toContain("Reply to Riley on staging logs");

    await switchBucket("goals");
    expect(el.querySelector(".planner-task-list")?.textContent).toContain("Verify release candidate checklist");

    await switchBucket("backlog");
    expect(el.querySelector(".planner-task-list")?.textContent).toContain("Archive old staging seed scripts");

    await switchBucket("suggested");
    const suggestedText = el.querySelector(".planner-task-list")?.textContent ?? "";
    expect(suggestedText).toContain("Pair with Riley on reliable checkout staging smoke test");
    expect(suggestedText).toContain("From Release triage");
    expect(suggestedText).not.toContain("Draft reliable product rollback runbook");

    await act(async () => void el.querySelector<HTMLButtonElement>('[data-task-id="sug-1"] .planner-action-accept')!.click());
    expect(el.querySelector('[data-task-id="sug-1"]')?.textContent).toContain("Accepted → Ship a reliable product");

    await switchBucket("agent");
    const agentText = el.querySelector(".planner-task-list")?.textContent ?? "";
    expect(agentText).toContain("Draft reliable product rollback runbook");
    expect(agentText).not.toContain("Pair with Riley on reliable checkout staging smoke test");

    expect(syncHttpCalls).toHaveLength(0);
    expect(createCalCalls).toHaveLength(0);
  });

  it("supports drag-to-strip, drag-to-slot, click/keyboard fallback, picker week reset, and removes linked proposed blocks on Task Undo/Dismiss/Later", async () => {
    const { el } = await renderPlanner();

    // 1. Drag Overdue task onto Tue Tasks strip
    const taskCard = el.querySelector<HTMLElement>('[data-task-id="ov-1"]')!;
    const tueStrip = el.querySelector<HTMLElement>('[data-drop-kind="day-strip"][data-day="2026-11-17"]')!;
    const dt1 = makeDataTransfer();
    await act(async () => {
      dispatchDrag(taskCard, "dragstart", dt1);
      dispatchDrag(tueStrip, "dragover", dt1);
      dispatchDrag(tueStrip, "drop", dt1);
      dispatchDrag(taskCard, "dragend", dt1);
    });
    expect(tueStrip.textContent).toContain("Close flaky checkout timeout test");

    // 2. Drag Inbox task onto Thu 10:00 slot -> creates proposed focus block + due date
    await act(async () => void el.querySelector<HTMLButtonElement>('[data-bucket="inbox"]')!.click());
    const inboxCard = el.querySelector<HTMLElement>('[data-task-id="in-1"]')!;
    const thuSlot = el.querySelector<HTMLElement>(
      '[data-drop-kind="time-slot"][data-day="2026-11-19"][data-start="10:00"]',
    )!;
    const dt2 = makeDataTransfer();
    await act(async () => {
      dispatchDrag(inboxCard, "dragstart", dt2);
      dispatchDrag(thuSlot, "dragover", dt2);
      dispatchDrag(thuSlot, "drop", dt2);
      dispatchDrag(inboxCard, "dragend", dt2);
    });
    expect(el.querySelector('[data-day-column="2026-11-19"]')?.textContent).toContain("Reply to Riley on staging logs");

    // Task Undo removes BOTH due date and linked unsynced proposed Focus Block
    await act(async () => void el.querySelector<HTMLButtonElement>('[data-task-id="in-1"] .planner-task-undo')!.click());
    expect(el.querySelector('[data-day-column="2026-11-19"]')?.textContent).not.toContain("Reply to Riley on staging logs");

    // Re-stage via click/keyboard picker, then Dismiss removes the linked Focus Block too
    await act(async () => void el.querySelector<HTMLButtonElement>('[data-task-id="in-1"] .planner-action-schedule')!.click());
    // Switching week while picker is open closes/resets picker so stale This Week day cannot be staged on Next Week
    await act(async () => void el.querySelector<HTMLButtonElement>('[data-week-toggle="next"]')!.click());
    expect(el.querySelector(".planner-schedule-picker")).toBeNull();
    await act(async () => void el.querySelector<HTMLButtonElement>('[data-week-toggle="this"]')!.click());

    await act(async () => void el.querySelector<HTMLButtonElement>('[data-task-id="in-1"] .planner-action-schedule')!.click());
    const daySelect = el.querySelector<HTMLSelectElement>('select[aria-label="Schedule day"]')!;
    const slotSelect = el.querySelector<HTMLSelectElement>('select[aria-label="Schedule placement"]')!;
    await act(async () => {
      daySelect.value = "2026-11-20";
      daySelect.dispatchEvent(new Event("change", { bubbles: true }));
      slotSelect.value = "13:00";
      slotSelect.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => void el.querySelector<HTMLButtonElement>(".planner-schedule-confirm")!.click());
    expect(el.querySelector('[data-day-column="2026-11-20"]')?.textContent).toContain("Reply to Riley on staging logs");

    await act(async () => void el.querySelector<HTMLButtonElement>('[data-task-id="in-1"] .planner-action-dismiss')!.click());
    expect(el.querySelector('[data-day-column="2026-11-20"]')?.textContent).not.toContain("Reply to Riley on staging logs");
  });

  it("renders feeds[] placed in plan or both, and excludes recap-only feeds", async () => {
    const { el } = await renderPlanner();
    const feedStrip = el.querySelector(".planner-feeds-strip");
    expect(feedStrip?.textContent).toContain("Monday Triage Queue");
    expect(feedStrip?.textContent).toContain("Local Weekend Events");
    expect(feedStrip?.textContent).not.toContain("Recap Only Notes");
  });

  it("deduplicates EventKit events mirroring synced Focus Blocks and lays out genuinely overlapping items side-by-side", async () => {
    const weekWithSynced: WeekData = {
      ...BASE_WEEK,
      plan: {
        ...BASE_WEEK.plan!,
        focusBlocks: [
          {
            id: "fb-synced",
            title: "Focus: Bug bash regression fixes",
            date: "2026-11-16",
            start: "09:00",
            end: "10:30",
            calendarEventId: "EK-SYNCED-99",
          },
          {
            id: "fb-overlap",
            title: "Focus: Deep review",
            date: "2026-11-16",
            start: "11:00",
            end: "12:00",
            calendarEventId: null,
          },
        ],
      },
    };
    mockCalEvents = [
      // Mirrors fb-synced with EventKit @<timestamp> suffix -> must be excluded from meetings & grid duplicates
      {
        id: "EK-SYNCED-99@1794844800000",
        title: "Focus: Bug bash regression fixes",
        start: at(16, 9, 0),
        end: at(16, 10, 30),
        allDay: false,
        calendar: "Work",
        color: "#c9a45c",
        optional: false,
      },
      // Genuinely overlaps fb-overlap (11:00-11:30 vs 11:00-12:00) -> must lay out in 2 side-by-side lanes
      CAL_EVENTS[0],
    ];

    const { el } = await renderPlanner({ week: weekWithSynced });

    // Only 0.5h meeting (Release standup 11:00-11:30), NOT 2.0h!
    expect(el.textContent).toContain("0.5h mtg");
    // Mirrored EventKit event is not rendered as a duplicate .planner-cal-event
    expect(el.querySelector('[data-event-id="EK-SYNCED-99@1794844800000"]')).toBeNull();
    // Overlapping meeting + focus block share 2 side-by-side lanes
    expect(el.querySelector('[data-event-id="ev-this-mon@1"]')?.getAttribute("data-lane-count")).toBe("2");
    expect(el.querySelector('[data-focus-block-id="fb-overlap"]')?.getAttribute("data-lane-count")).toBe("2");
  });

  it("handles update/remove/rejected Claude patches, protects synced blocks, invalidates AI Undo after manual edits, and dedupes starter prompts across New chat", async () => {
    const weekWithSynced: WeekData = {
      ...BASE_WEEK,
      plan: {
        ...BASE_WEEK.plan!,
        focusBlocks: [
          { ...BASE_WEEK.plan!.focusBlocks[0], calendarEventId: "EK-LOCKED-1" },
          { ...BASE_WEEK.plan!.focusBlocks[1], calendarEventId: null },
        ],
      },
    };
    const { el } = await renderPlanner({ week: weekWithSynced });

    expect(weeklyPlanThreadId(weekWithSynced)).toBe("weekly-plan-2026-w47");
    expect(weeklyPlanThreadId(weekWithSynced)).toMatch(/^[A-Za-z0-9_-]{1,128}$/);

    // Click a starter prompt chip once
    await act(async () => void el.querySelector<HTMLButtonElement>(".planner-starter-prompt")!.click());
    await settle(150);
    expect(sendCalls).toHaveLength(1);
    expect(sendCalls[0].refreshContext).toBe(true);
    expect(sendCalls[0].mode).toBe("weekly-plan");

    // Reply contains: valid update + valid add + REJECTED synced removal + REJECTED out-of-window date
    const mixedReply = [
      "Proposed a rearrangement.",
      "```talos-plan-patch",
      JSON.stringify({
        summary: "Moved Wed block to 13:00 and added Tue focus block",
        updateFocusBlocks: [{ id: "fb-wed-1", start: "13:00", end: "14:30" }],
        addFocusBlocks: [
          { id: "fb-ai-tue", title: "Focus: Checkout fix", date: "2026-11-17", start: "09:00", end: "10:30" },
          { id: "fb-bad-date", title: "Too far out", date: "2026-12-25", start: "09:00", end: "10:00" },
        ],
        removeFocusBlockIds: ["fb-mon-1"],
      }),
      "```",
    ].join("\n");

    turns[0].lines.push(
      JSON.stringify({ type: "assistant", message: { id: "ai-1", content: [{ type: "text", text: mixedReply }] } }),
    );
    turns[0].status = "replied";
    await settle(400);

    // Synced block fb-mon-1 was protected and NOT removed; rejection notice surfaced visibly
    expect(el.querySelector('[data-focus-block-id="fb-mon-1"]')).not.toBeNull();
    expect(el.querySelector('[data-focus-block-id="fb-ai-tue"]')).not.toBeNull();
    expect(el.querySelector('[data-focus-block-id="fb-bad-date"]')).toBeNull();
    expect(el.querySelector('[data-focus-block-id="fb-wed-1"]')?.textContent).toContain("13:00–14:30");
    expect(el.querySelector(".planner-patch-rejected")?.textContent).toContain("Cannot remove already-synced block");
    expect(el.querySelector(".planner-patch-rejected")?.textContent).toContain("outside the 2-week planning window");

    // Manual edit invalidates AI patch Undo banner
    expect(el.querySelector(".planner-patch-banner")).not.toBeNull();
    await act(async () => void el.querySelector<HTMLButtonElement>('[data-task-id="ov-1"] .planner-action-later')!.click());
    expect(el.querySelector(".planner-patch-banner")).toBeNull();

    // Clicking New chat must NOT replay the consumed starter prompt!
    const newChatBtn = [...el.querySelectorAll<HTMLButtonElement>("button")].find(
      (b) => b.getAttribute("aria-label") === "New chat",
    )!;
    await act(async () => void newChatBtn.click());
    await settle(150);
    expect(sendCalls).toHaveLength(1);
  });

  it("renders Plan update rejected (never Staged update) when every patch item is rejected", async () => {
    const { el } = await renderPlanner();

    const box = el.querySelector<HTMLTextAreaElement>(".planner-chat-rail textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "Bad patch");
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    await settle(150);

    const badOnlyReply = [
      "Trying a date outside the window.",
      "```talos-plan-patch",
      JSON.stringify({
        summary: "Bogus update",
        addFocusBlocks: [{ id: "bad-1", title: "Bad", date: "2026-12-30", start: "10:00", end: "09:00" }],
      }),
      "```",
    ].join("\n");

    turns[0].lines.push(
      JSON.stringify({ type: "assistant", message: { id: "ai-bad", content: [{ type: "text", text: badOnlyReply }] } }),
    );
    turns[0].status = "replied";
    await settle(400);

    expect(el.querySelector(".planner-chat-rail")?.textContent).toContain("Plan update rejected");
    expect(el.querySelector(".planner-chat-rail")?.textContent).not.toContain("Staged update");
  });

  it("Lock Week & Sync sends exact decoded /sync commands, uses null calendarId by default, and confirms parseWeek-valid week.json", async () => {
    const { el, onWeekSaved } = await renderPlanner();

    // Stage Overdue due date -> Tue 2026-11-17
    const taskCard = el.querySelector<HTMLElement>('[data-task-id="ov-1"]')!;
    const tueStrip = el.querySelector<HTMLElement>('[data-drop-kind="day-strip"][data-day="2026-11-17"]')!;
    const dt = makeDataTransfer();
    await act(async () => {
      dispatchDrag(taskCard, "dragstart", dt);
      dispatchDrag(tueStrip, "drop", dt);
      dispatchDrag(taskCard, "dragend", dt);
    });

    // Stage Suggested Accept -> auto-filed to sec-reliable
    await act(async () => void el.querySelector<HTMLButtonElement>('[data-bucket="suggested"]')!.click());
    await act(async () => void el.querySelector<HTMLButtonElement>('[data-task-id="sug-1"] .planner-action-accept')!.click());

    // Stage Agent Proposal Accept -> moves strictly to Agent > Ready (sec-agent-ready), never Auto-filed to Goals
    await act(async () => void el.querySelector<HTMLButtonElement>('[data-bucket="agent"]')!.click());
    expect(el.textContent).toContain("Agent > Review proposals");
    expect(el.textContent).toContain("Agent · Review");
    await act(async () => void el.querySelector<HTMLButtonElement>('[data-task-id="ag-1"] .planner-action-accept')!.click());
    expect(el.querySelector('[data-task-id="ag-1"]')?.textContent).toContain("Accepted → Agent > Ready");

    await act(async () => void el.querySelector<HTMLButtonElement>(".planner-lock-sync-btn")!.click());
    await settle();

    // Exact Agent Proposals query used #Agent & /Review & @proposal & !@suggested
    expect(todoistGetUrls.some((u) => u.includes("#Agent & /Review & @proposal & !@suggested"))).toBe(true);

    // Calendar create passes calendarId: null and fixed static note (never block.notes)
    expect(createCalCalls).toHaveLength(2);
    expect(createCalCalls[0].calendarId).toBeNull();
    expect(createCalCalls[1].calendarId).toBeNull();
    expect(createCalCalls[0].notes).toBe(FOCUS_BLOCK_CALENDAR_NOTE);
    expect(createCalCalls[1].notes).toBe(FOCUS_BLOCK_CALENDAR_NOTE);

    // Exact decoded /sync command assertions
    const cmds = decodeSyncCommands();
    expect(cmds.some((c) => c.type === "item_move" && c.args.id === "ag-1" && c.args.section_id === "sec-agent-ready")).toBe(true);
    expect(cmds.some((c) => c.type === "item_update" && c.args.id === "ov-1" && c.args.due?.date === "2026-11-17")).toBe(true);
    expect(cmds.some((c) => c.type === "item_close" && c.args.id === "sug-1")).toBe(true);

    // Persisted week.json is parseWeek-valid and confirmed
    expect(writeConfigCalls).toHaveLength(1);
    const saved = parseWeek(String(writeConfigCalls[0].content));
    expect(saved).not.toBeNull();
    expect(saved!.plan!.status).toBe("confirmed");
    expect(saved!.plan!.confirmedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(onWeekSaved).toHaveBeenCalledOnce();
  });

  it("handles approvePending partial failure without duplicating tasks on retry, and fails Agent Proposal Accept when no destination exists", async () => {
    // 1. approvePending partial failure: POST /tasks succeeds, /sync resolve fails once -> retry only calls /sync!
    failSyncOnce = true;
    const { el } = await renderPlanner({
      week: { ...BASE_WEEK, plan: { ...BASE_WEEK.plan!, focusBlocks: [] } },
    });

    await act(async () => void el.querySelector<HTMLButtonElement>('[data-bucket="suggested"]')!.click());
    await act(async () => void el.querySelector<HTMLButtonElement>('[data-task-id="sug-1"] .planner-action-accept')!.click());

    await act(async () => void el.querySelector<HTMLButtonElement>(".planner-lock-sync-btn")!.click());
    await settle();

    expect(syncHttpCalls.filter((c) => c.url.endsWith("/tasks"))).toHaveLength(1);
    expect(el.querySelector(".planner-sync-report")?.textContent).toContain("Created task (new-task-1)");
    expect(el.querySelector(".planner-sync-report")?.textContent).toContain("Retry will only close the suggestion");

    // Retry Lock Week & Sync -> ZERO duplicate POST /tasks!
    await act(async () => void el.querySelector<HTMLButtonElement>(".planner-lock-sync-btn")!.click());
    await settle();

    expect(syncHttpCalls.filter((c) => c.url.endsWith("/tasks"))).toHaveLength(1);
    expect(el.querySelector(".planner-sync-report")?.textContent).toContain("Week locked & synced");

    // 2. Agent Proposal Accept fails explicitly when Agent > Ready cannot be resolved (never falls back to Inbox or another project's Ready section)
    await act(async () => root?.unmount());
    host?.remove();
    mockProjects = [
      { id: "proj-inbox", name: "Inbox", is_inbox_project: true },
      { id: "proj-qf", name: "Quarterly Focus", is_inbox_project: false },
      { id: "proj-other", name: "Other", is_inbox_project: false },
    ];
    mockSections = [
      { id: "sec-reliable", project_id: "proj-qf", name: "Ship a reliable product" },
      { id: "sec-other-ready", project_id: "proj-other", name: "Ready" },
    ];
    syncHttpCalls = [];
    const second = await renderPlanner({
      week: { ...BASE_WEEK, plan: { ...BASE_WEEK.plan!, focusBlocks: [] } },
    });
    await act(async () => void second.el.querySelector<HTMLButtonElement>('[data-bucket="agent"]')!.click());
    await act(async () => void second.el.querySelector<HTMLButtonElement>('[data-task-id="ag-1"] .planner-action-accept')!.click());
    await act(async () => void second.el.querySelector<HTMLButtonElement>(".planner-lock-sync-btn")!.click());
    await settle();

    expect(second.el.querySelector(".planner-sync-report")?.textContent).toContain("Agent project's Ready section");
    expect(decodeSyncCommands()).toEqual([]);
    expect(writeConfigCalls).toHaveLength(1); // Only the first test's write succeeded

    // 3. Agent Proposal Dismiss closes the proposal card
    await act(async () => void second.el.querySelector<HTMLButtonElement>('[data-task-id="ag-1"] .planner-action-dismiss')!.click());
    await act(async () => void second.el.querySelector<HTMLButtonElement>(".planner-lock-sync-btn")!.click());
    await settle();
    expect(syncHttpCalls.some((c) => c.url.includes("/tasks/ag-1/close"))).toBe(true);
  });

  it("retains cumulative Calendar undo ledger across failed retries and pre-validates week.json before any external write", async () => {
    // 1. Pre-sync parseWeek failure aborts before ANY external write
    const invalidWeek: WeekData = {
      ...BASE_WEEK,
      plan: {
        ...BASE_WEEK.plan!,
        focusBlocks: [
          {
            id: "fb-bad",
            title: "Invalid time",
            date: "2026-11-16",
            start: "23:00",
            end: "24:00",
            calendarEventId: null,
          },
        ],
      },
    };
    const first = await renderPlanner({ week: invalidWeek });
    await act(async () => void first.el.querySelector<HTMLButtonElement>(".planner-lock-sync-btn")!.click());
    await settle();
    expect(createCalCalls).toHaveLength(0);
    expect(syncHttpCalls).toHaveLength(0);
    expect(first.el.querySelector(".planner-sync-report")?.textContent).toContain("failed schema validation before sync");

    // 2. Cumulative Calendar ledger across retry + mtime conflict: Undo cleans up BOTH EK-CREATED-1 and EK-CREATED-2
    await act(async () => root?.unmount());
    host?.remove();
    failCreateTitle = "Access review checklist";
    const second = await renderPlanner();

    // Attempt 1: EK-CREATED-1 succeeds, block 2 fails
    await act(async () => void second.el.querySelector<HTMLButtonElement>(".planner-lock-sync-btn")!.click());
    await settle();
    expect(createCalCalls).toHaveLength(2);

    // Attempt 2: block 2 now succeeds (EK-CREATED-2), but week.json hits mtime conflict
    failCreateTitle = null;
    failWriteConfigError = "conflict";
    await act(async () => void second.el.querySelector<HTMLButtonElement>(".planner-lock-sync-btn")!.click());
    await settle();
    expect(createCalCalls).toHaveLength(3); // block 1 was NOT duplicated!
    expect(second.el.querySelector(".planner-undo-calendar-btn")?.textContent).toContain("Undo 2 created Calendar blocks");

    // 1-click Undo deletes BOTH created Calendar events
    await act(async () => void second.el.querySelector<HTMLButtonElement>(".planner-undo-calendar-btn")!.click());
    await settle();
    expect(deleteCalCalls).toEqual([{ eventId: "EK-CREATED-1" }, { eventId: "EK-CREATED-2" }]);
  });

  it("surfaces Calendar and Todoist fetch failures visibly with Retry and warns Claude in context, and supports workHours.end = 24", async () => {
    failCalendarFetch = "EventKit permission denied";
    failTodoistOverdue = "Todoist upstream timeout";
    const lateWeek: WeekData = {
      ...BASE_WEEK,
      workHours: { start: 21, end: 24, includeWeekend: false },
      plan: { ...BASE_WEEK.plan!, focusBlocks: [] },
    };

    const { el } = await renderPlanner({ week: lateWeek });

    // Visible error banners distinct from empty state
    expect(el.querySelector(".planner-calendar-error")?.textContent).toContain("EventKit permission denied");
    expect(el.querySelector(".planner-todoist-error")?.textContent).toContain("Todoist upstream timeout");

    // Final hourly slot for workHours.end = 24 is 23:00-23:59 (NEVER 24:00)
    const lastSlot = el.querySelector<HTMLElement>('[data-drop-kind="time-slot"][data-day="2026-11-16"][data-start="23:00"]')!;
    expect(lastSlot).not.toBeNull();
    expect(lastSlot.getAttribute("data-end")).toBe("23:59");

    // Drop an Inbox task onto 23:00 slot -> produces valid 23:00-23:59 focus block that passes parseWeek on sync
    await act(async () => void el.querySelector<HTMLButtonElement>('[data-bucket="inbox"]')!.click());
    const inboxCard = el.querySelector<HTMLElement>('[data-task-id="in-1"]')!;
    const dt = makeDataTransfer();
    await act(async () => {
      dispatchDrag(inboxCard, "dragstart", dt);
      dispatchDrag(lastSlot, "drop", dt);
      dispatchDrag(inboxCard, "dragend", dt);
    });
    expect(el.querySelector('[data-day-column="2026-11-16"]')?.textContent).toContain("23:00–23:59");

    // Claude context explicitly warns about unavailable Calendar & Todoist errors
    const box = el.querySelector<HTMLTextAreaElement>(".planner-chat-rail textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "Plan late evening");
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    await settle(150);
    expect(String(sendCalls[0].context)).toContain("CALENDAR UNAVAILABLE");
    expect(String(sendCalls[0].context)).toContain("EventKit permission denied");
    expect(String(sendCalls[0].context)).toContain("TODOIST PARTIAL LOAD ERRORS");

    // Lock Week & Sync persists valid 23:00-23:59 block through parseWeek
    await act(async () => void el.querySelector<HTMLButtonElement>(".planner-lock-sync-btn")!.click());
    await settle();
    const saved = parseWeek(String(writeConfigCalls[0].content));
    expect(saved?.plan?.focusBlocks[0]).toMatchObject({ start: "23:00", end: "23:59" });
  });

  it("strips Claude-supplied focus block notes so planningNote sentinels never reach week.json or Calendar", async () => {
    const SENTINEL = "PRIVATE_PLANNING_NOTE_SENTINEL";
    const directApplied = applyPlanPatch(
      createInitialStagedState(BASE_WEEK),
      {
        addFocusBlocks: [
          { id: "fb-direct", title: "Direct add", date: "2026-11-17", start: "09:00", end: "10:00", notes: SENTINEL },
        ],
        updateFocusBlocks: [{ id: "fb-mon-1", start: "09:30", end: "10:30", notes: SENTINEL }],
      },
      new Map(),
      {
        workHours: BASE_WEEK.workHours,
        weekStartIso: BASE_WEEK.period.start,
        nextWeekStart: "2026-11-23",
        goals: [],
        sections: [],
        quarterlyFocusProjectId: null,
        autoFileGoals: false,
      },
    );
    expect(directApplied.next.focusBlocks.find((b) => b.id === "fb-direct")?.notes).toBeNull();
    expect(directApplied.next.focusBlocks.find((b) => b.id === "fb-mon-1")?.notes).toBeNull();

    const { el } = await renderPlanner({
      week: {
        ...BASE_WEEK,
        personal: { ...BASE_WEEK.personal, planningNote: `Secret context: ${SENTINEL}` },
        plan: {
          ...BASE_WEEK.plan!,
          focusBlocks: [{ ...BASE_WEEK.plan!.focusBlocks[0], notes: null }],
        },
      },
    });

    await requestPatch(el, {
      summary: "Added Tue block and shifted Mon block",
      addFocusBlocks: [
        {
          id: "fb-ai-secret",
          title: "Deep work: release prep",
          date: "2026-11-17",
          start: "09:00",
          end: "10:30",
          notes: SENTINEL,
        },
      ],
      updateFocusBlocks: [{ id: "fb-mon-1", start: "09:30", end: "10:30", notes: SENTINEL }],
    });

    await act(async () => void el.querySelector<HTMLButtonElement>(".planner-lock-sync-btn")!.click());
    await settle();

    expect(createCalCalls).toHaveLength(2);
    for (const call of createCalCalls) {
      expect(call.notes).toBe(FOCUS_BLOCK_CALENDAR_NOTE);
      expect(JSON.stringify(call)).not.toContain(SENTINEL);
    }

    expect(writeConfigCalls).toHaveLength(1);
    const saved = parseWeek(String(writeConfigCalls[0].content))!;
    expect(saved.plan!.focusBlocks.find((b) => b.id === "fb-ai-secret")?.notes).toBeNull();
    expect(saved.plan!.focusBlocks.find((b) => b.id === "fb-mon-1")?.notes).toBeNull();
    expect(JSON.stringify(saved.plan!.focusBlocks)).not.toContain(SENTINEL);
  });

  it("computes saved plan.capacity for the active planned week (not overloaded recap week) and persists + Weekend toggle", async () => {
    // Overload offset 0 (Mon-Fri Nov 16-20: 6h/day = 30h meetings -> overloaded), keep offset 1 (Nov 23-27) open (1h -> light)
    mockCalEvents = [
      ...[16, 17, 18, 19, 20].map((day) => ({
        id: `heavy-${day}`,
        title: `All-day workshop ${day}`,
        start: at(day, 9, 0),
        end: at(day, 15, 0),
        allDay: false,
        calendar: "Work",
        color: "#4f8cc9",
        optional: false,
      })),
      {
        id: "next-light",
        title: "Light check-in",
        start: at(23, 10, 0),
        end: at(23, 11, 0),
        allDay: false,
        calendar: "Work",
        color: "#c98a4f",
        optional: false,
      },
    ];

    const cleanWeek: WeekData = {
      ...BASE_WEEK,
      workHours: { start: 9, end: 15, includeWeekend: false },
      plan: { ...BASE_WEEK.plan!, focusBlocks: [] },
    };

    const { el } = await renderPlanner({ week: cleanWeek });

    // Switch to Next Week (offset 1) and lock -> capacity reflects open Next Week ("light"), NOT overloaded offset 0
    await act(async () => void el.querySelector<HTMLButtonElement>('[data-week-toggle="next"]')!.click());
    await act(async () => void el.querySelector<HTMLButtonElement>(".planner-lock-sync-btn")!.click());
    await settle();

    const firstSaved = parseWeek(String(writeConfigCalls[0].content))!;
    expect(firstSaved.plan!.capacity).toMatchObject({
      workHours: 30,
      meetingHours: 1,
      focusHours: 0,
      openHours: 29,
      load: "light",
    });
    expect(firstSaved.workHours?.includeWeekend).toBe(false);

    // Toggle + Weekend -> counted as staged change and persisted to workHours.includeWeekend: true
    expect(el.textContent).toContain("0 staged");
    await act(async () => void el.querySelector<HTMLButtonElement>(".planner-weekend-toggle")!.click());
    expect(el.textContent).toContain("1 staged");

    await act(async () => void el.querySelector<HTMLButtonElement>(".planner-lock-sync-btn")!.click());
    await settle();

    const secondSaved = parseWeek(String(writeConfigCalls[1].content))!;
    expect(secondSaved.workHours).toEqual({ start: 9, end: 15, includeWeekend: true });
    expect(secondSaved.plan!.capacity).toMatchObject({
      workHours: 42,
      meetingHours: 1,
      focusHours: 0,
      openHours: 41,
      load: "light",
    });
  });

  it("derives dynamic Last Week / This Week labels on Monday after recap and defaults to This Week", async () => {
    expect(resolveWeekSwitcher("2027-02-15", "2027-02-18")).toEqual({
      labels: { 0: "This Week", 1: "Next Week" },
      defaultOffset: 0,
    });
    expect(resolveWeekSwitcher("2026-11-16", "2026-11-23")).toEqual({
      labels: { 0: "Last Week", 1: "This Week" },
      defaultOffset: 1,
    });

    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      vi.setSystemTime(new Date(2026, 10, 23, 9, 0));
      const { el } = await renderPlanner();
      const btn0 = el.querySelector<HTMLButtonElement>('[data-week-toggle="this"]')!;
      const btn1 = el.querySelector<HTMLButtonElement>('[data-week-toggle="next"]')!;
      expect(btn0.textContent?.trim()).toBe("Last Week");
      expect(btn1.textContent?.trim()).toBe("This Week");
      expect(btn0.getAttribute("aria-pressed")).toBe("false");
      expect(btn1.getAttribute("aria-pressed")).toBe("true");
      expect(el.querySelector(".planner-week-range")?.textContent).toContain("Nov 23");
    } finally {
      vi.useRealTimers();
    }
  });

  it("excludes overlapping overdue @proposal tasks from personal buckets, prioritizes agent/suggested in buildTaskCatalog, and never moves an Agent Proposal to Inbox when Agent project metadata is missing", async () => {
    const overlappingProposal = {
      id: "ag-overdue",
      content: "Overdue Orin proposal",
      priority: 3,
      due: { date: "2026-11-14" },
      labels: ["proposal"],
      project_id: "proj-agent",
      section_id: "sec-agent-review",
    };

    // Unit check: buildTaskCatalog gives agent/suggested precedence even when an item appears in overdue first.
    const dupWorkspace = {
      buckets: {
        ...emptyBuckets(),
        overdue: [{ id: "ag-overdue", title: overlappingProposal.content, bucket: "overdue" as const, task: overlappingProposal, dueDay: "2026-11-14" }],
        agent: [{ id: "ag-overdue", title: overlappingProposal.content, bucket: "agent" as const, task: overlappingProposal, dueDay: "2026-11-14" }],
      },
      scheduledTasks: [],
      projects: [],
      sections: [],
      quarterlyFocusProjectId: null,
      inboxProjectId: "proj-inbox",
      agentProjectId: null,
      agentReadySectionId: null,
      errors: [],
    };
    expect(buildTaskCatalog(dupWorkspace).get("ag-overdue")?.bucket).toBe("agent");

    // Integration check: projects omit Agent while overdue & agent queries both return ag-overdue.
    mockProjects = [PROJECTS[0], PROJECTS[1]]; // Inbox + Quarterly Focus only — Agent omitted!
    mockSections = [SECTIONS[0]];
    mockOverdueTasks = [...OVERDUE_TASKS, overlappingProposal];
    mockAgentProposalTasks = [overlappingProposal];

    const { el } = await renderPlanner({
      week: { ...BASE_WEEK, plan: { ...BASE_WEEK.plan!, focusBlocks: [] } },
    });

    // ag-overdue is excluded from Overdue and kept strictly in Agent Proposals
    expect(el.querySelector(".planner-task-list")?.textContent).not.toContain("Overdue Orin proposal");
    await act(async () => void el.querySelector<HTMLButtonElement>('[data-bucket="agent"]')!.click());
    expect(el.querySelector(".planner-task-list")?.textContent).toContain("Overdue Orin proposal");

    // Accept via Claude patch (and UI state) -> must FAIL explicitly with ZERO Todoist writes (never Inbox item_move!)
    await requestPatch(el, { decisions: [{ taskId: "ag-overdue", action: "accept" }] });
    await act(async () => void el.querySelector<HTMLButtonElement>(".planner-lock-sync-btn")!.click());
    await settle();

    expect(decodeSyncCommands()).toEqual([]);
    expect(el.querySelector(".planner-sync-report")?.textContent).toContain("Agent project's Ready section");

    // Once Agent project & Ready section become available and tasks refresh, Accept moves strictly to sec-agent-ready
    mockProjects = PROJECTS;
    mockSections = SECTIONS;
    await act(async () => void el.querySelector<HTMLButtonElement>('button[aria-label="Refresh Todoist tasks"]')!.click());
    await settle();

    await act(async () => void el.querySelector<HTMLButtonElement>(".planner-lock-sync-btn")!.click());
    await settle();

    expect(decodeSyncCommands()).toEqual([
      expect.objectContaining({
        type: "item_move",
        args: { id: "ag-overdue", section_id: "sec-agent-ready" },
      }),
    ]);
    expect(el.querySelector(".planner-sync-report")?.textContent).toContain("Week locked & synced");
  });

  it("blocks disabling weekends for a 7-day recap with an explicit explanation while allowing Lock Week & Sync to succeed cleanly", async () => {
    const sevenDayRecapWeek: WeekData = {
      ...BASE_WEEK,
      workHours: { start: 9, end: 15, includeWeekend: true },
      plan: { ...BASE_WEEK.plan!, focusBlocks: [] },
      recap: {
        ...BASE_WEEK.recap!,
        days: [
          ...BASE_WEEK.recap!.days,
          { date: "2026-11-21", weekday: "Sat", summary: "Saturday family hike and quiet reading." },
          { date: "2026-11-22", weekday: "Sun", summary: "Sunday prep for the week ahead." },
        ],
      },
    };

    // Programmatic preflight guard rejects includeWeekend: false with a specific explanation (never blaming focus-block times)
    const guarded = await syncLockedWeek({
      week: sevenDayRecapWeek,
      weekMtime: 7,
      staged: createInitialStagedState(sevenDayRecapWeek),
      events: mockCalEvents,
      includeWeekend: false,
    });
    expect(guarded.status).toBe("partial");
    expect(guarded.failed[0]?.error).toContain(WEEKEND_LOCKED_BY_RECAP_MESSAGE);
    expect(guarded.failed[0]?.error).not.toContain("focus block dates/times");
    expect(writeConfigCalls).toHaveLength(0);

    // UI toggle is disabled with an accessible title/message explaining why weekends stay on
    const { el } = await renderPlanner({ week: sevenDayRecapWeek });
    const toggle = el.querySelector<HTMLButtonElement>(".planner-weekend-toggle")!;
    expect(toggle.disabled).toBe(true);
    expect(toggle.getAttribute("title")).toContain(WEEKEND_LOCKED_BY_RECAP_MESSAGE);
    expect(toggle.getAttribute("aria-label")).toContain(WEEKEND_LOCKED_BY_RECAP_MESSAGE);
    expect(el.querySelectorAll("[data-day-header]").length).toBe(7);

    // Attempting to click the toggle does not disable weekends and Lock Week & Sync succeeds cleanly preserving all 7 recap days
    await act(async () => void toggle.click());
    expect(el.querySelectorAll("[data-day-header]").length).toBe(7);

    await act(async () => void el.querySelector<HTMLButtonElement>(".planner-lock-sync-btn")!.click());
    await settle();

    expect(writeConfigCalls).toHaveLength(1);
    const saved = parseWeek(String(writeConfigCalls[0].content))!;
    expect(saved.workHours?.includeWeekend).toBe(true);
    expect(saved.recap?.days).toHaveLength(7);
    expect(saved.plan?.status).toBe("confirmed");
    expect(el.querySelector(".planner-sync-report")?.textContent).toContain("Week locked & synced");
  });

  it("skips staged due-date Todoist writes and retains both Accept and due date for retry when Agent > Ready is unresolved", async () => {
    const proposalTask: Task = {
      id: "ag-due-1",
      content: "Draft reliable rollout script",
      priority: 3,
      due: null,
      labels: ["proposal"],
      project_id: "proj-agent",
      section_id: "sec-agent-review",
    };
    const item = {
      id: proposalTask.id,
      title: proposalTask.content,
      bucket: "agent" as const,
      task: proposalTask,
      dueDay: null,
    };
    const decision = buildStagedDecision(item, "accept", {
      nextWeekStart: "2026-11-23",
      goals: [{ id: "ship-a-reliable-product", title: "Ship a reliable product" }],
      sections: SECTIONS,
      quarterlyFocusProjectId: "proj-qf",
      autoFileGoals: true,
    });
    const cleanWeek: WeekData = { ...BASE_WEEK, plan: { ...BASE_WEEK.plan!, focusBlocks: [] } };
    const staged = {
      ...createInitialStagedState(cleanWeek),
      stagedDecisions: { [proposalTask.id]: decision },
      stagedDueDates: {
        [proposalTask.id]: {
          taskId: proposalTask.id,
          title: proposalTask.content,
          task: proposalTask,
          day: "2026-11-18",
          bucket: "agent" as const,
        },
      },
    };

    const report = await syncLockedWeek({
      week: cleanWeek,
      weekMtime: 7,
      staged,
      events: [],
      inboxProjectId: "proj-inbox",
      agentProjectId: null,
      agentReadySectionId: null,
    });

    expect(syncHttpCalls).toEqual([]);
    expect(report.status).toBe("partial");
    expect(report.succeeded).toHaveLength(0);
    expect(report.failed).toHaveLength(1);
    expect(report.failed[0]?.error).toContain("Agent project's Ready section");
    expect(report.remainingState.stagedDecisions[proposalTask.id]).toEqual(decision);
    expect(report.remainingState.stagedDueDates[proposalTask.id]?.day).toBe("2026-11-18");
  });

  it.each(["inline", "claude"] as const)(
    "uses identical classification and destination rules for %s Accept on dual-labeled suggested+proposal tasks and unresolved Agent Proposals",
    async (mode) => {
      // Case 1: task with BOTH `suggested` and `proposal` labels (bucket: "suggested" with pending) + autoFileGoals: true
      const dualTask: Task = {
        ...SUGGESTED_TASKS[0],
        labels: ["suggested", "proposal"],
      };
      const pendingObj = {
        id: dualTask.id,
        content: dualTask.content,
        priority: dualTask.priority,
        labels: dualTask.labels ?? [],
        meeting: "Release triage",
        url: "https://example.com/meeting/99",
        context: "Agreed in triage to automate the checkout smoke test.",
        due: "thursday",
        task: dualTask,
      };
      const dualItem = {
        id: dualTask.id,
        title: dualTask.content,
        bucket: "suggested" as const,
        task: dualTask,
        pending: pendingObj,
        dueDay: null,
      };

      expect(isAgentProposalItem(dualItem)).toBe(false);
      const inlineDecision = buildStagedDecision(dualItem, "accept", {
        nextWeekStart: "2026-11-23",
        goals: [{ id: "ship-a-reliable-product", title: "Ship a reliable product" }],
        sections: SECTIONS,
        quarterlyFocusProjectId: "proj-qf",
        autoFileGoals: true,
      });
      const patchRes = applyPlanPatch(
        createInitialStagedState(BASE_WEEK),
        { decisions: [{ taskId: dualTask.id, action: "accept" }] },
        new Map([[dualTask.id, dualItem]]),
        {
          workHours: BASE_WEEK.workHours,
          weekStartIso: BASE_WEEK.period.start,
          nextWeekStart: "2026-11-23",
          goals: [{ id: "ship-a-reliable-product", title: "Ship a reliable product" }],
          sections: SECTIONS,
          quarterlyFocusProjectId: "proj-qf",
          autoFileGoals: true,
        },
      );
      expect(patchRes.next.stagedDecisions[dualTask.id]).toEqual(inlineDecision);
      expect(inlineDecision.targetSectionId).toBe("sec-reliable");

      mockSuggestedTasks = [dualTask];
      const cleanWeek: WeekData = { ...BASE_WEEK, plan: { ...BASE_WEEK.plan!, focusBlocks: [] } };
      const first = await renderPlanner({ week: cleanWeek });

      if (mode === "inline") {
        await act(async () => void first.el.querySelector<HTMLButtonElement>('[data-bucket="suggested"]')!.click());
        await act(async () => void first.el.querySelector<HTMLButtonElement>('[data-task-id="sug-1"] .planner-action-accept')!.click());
      } else {
        await requestPatch(first.el, { decisions: [{ taskId: "sug-1", action: "accept" }] });
      }
      await act(async () => void first.el.querySelector<HTMLButtonElement>(".planner-lock-sync-btn")!.click());
      await settle();

      const createdTaskReq = syncHttpCalls.find((c) => c.url.endsWith("/tasks"));
      expect(createdTaskReq).toBeDefined();
      expect(JSON.parse(createdTaskReq!.body ?? "{}")).toMatchObject({
        project_id: "proj-qf",
        section_id: "sec-reliable",
      });
      expect(decodeSyncCommands().some((c) => c.type === "item_close" && c.args.id === "sug-1")).toBe(true);

      // Case 2: Agent Proposal with staged due date and missing Agent destination -> zero Todoist writes and both retained for retry
      await act(async () => root?.unmount());
      host?.remove();
      turns = [];
      sendCalls = [];
      syncHttpCalls = [];
      writeConfigCalls = [];
      mockSuggestedTasks = SUGGESTED_TASKS;
      mockProjects = [PROJECTS[0], PROJECTS[1]]; // omit Agent
      mockSections = [SECTIONS[0]];

      const second = await renderPlanner({ week: cleanWeek });
      if (mode === "inline") {
        await act(async () => void second.el.querySelector<HTMLButtonElement>('[data-bucket="agent"]')!.click());
        // Stage due date via drag onto Tue strip, then stage inline Accept
        const card = second.el.querySelector<HTMLElement>('[data-task-id="ag-1"]')!;
        const tueStrip = second.el.querySelector<HTMLElement>('[data-drop-kind="day-strip"][data-day="2026-11-17"]')!;
        const dt = makeDataTransfer();
        await act(async () => {
          dispatchDrag(card, "dragstart", dt);
          dispatchDrag(tueStrip, "drop", dt);
          dispatchDrag(card, "dragend", dt);
        });
        await act(async () => void second.el.querySelector<HTMLButtonElement>('[data-task-id="ag-1"] .planner-action-accept')!.click());
      } else {
        await requestPatch(second.el, {
          scheduleTasks: [{ taskId: "ag-1", day: "2026-11-17" }],
          decisions: [{ taskId: "ag-1", action: "accept" }],
        });
      }

      await act(async () => void second.el.querySelector<HTMLButtonElement>(".planner-lock-sync-btn")!.click());
      await settle();

      expect(syncHttpCalls).toEqual([]);
      expect(second.el.querySelector(".planner-sync-report")?.textContent).toContain("Agent project's Ready section");
      // Both Accept decision and staged due date are retained for retry (visible on card & Tasks strip)
      await act(async () => void second.el.querySelector<HTMLButtonElement>('[data-bucket="agent"]')!.click());
      expect(second.el.querySelector('[data-task-id="ag-1"]')?.textContent).toContain("Accepted → Agent > Ready");
      expect(second.el.querySelector('[data-task-id="ag-1"]')?.textContent).toContain("Nov 17");
      expect(second.el.querySelector('[data-drop-kind="day-strip"][data-day="2026-11-17"]')?.textContent).toContain(
        AGENT_PROPOSAL_TASKS[0].content,
      );
    },
  );
});
