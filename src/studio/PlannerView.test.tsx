// @vitest-environment happy-dom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { TurnPage, TurnStatus } from "../ai/assistant";
import { type WeekData, parseWeek } from "../widgets/week";
import weekFixture from "../widgets/fixtures/week.json";
import PlannerView, { type PlannerViewProps } from "./PlannerView";
import { weeklyPlanThreadId } from "./plannerUtils";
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
    labels: [],
    project_id: "proj-agent",
    section_id: "sec-agent-ready",
  },
  // Guardrail test: even if a mislabeled @suggested item appeared in Agent query, PlannerView must exclude it from Agent Proposals.
  {
    id: "sug-1",
    content: "Pair with Riley on reliable checkout staging smoke test",
    priority: 3,
    due: null,
    labels: ["suggested"],
    project_id: "proj-agent",
    section_id: "sec-agent-ready",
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
let syncHttpCalls: Array<{ url: string; method: string; body?: string }>;
let createCalCalls: Array<Record<string, unknown>>;
let deleteCalCalls: Array<Record<string, unknown>>;
let writeConfigCalls: Array<Record<string, unknown>>;
let failCreateTitle: string | null;
let createdSeq: number;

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

function dispatchDrag(el: Element, type: "dragstart" | "dragover" | "drop" | "dragend", dt: ReturnType<typeof makeDataTransfer>) {
  const event = new Event(type, { bubbles: true, cancelable: true }) as Event & { dataTransfer: typeof dt };
  Object.defineProperty(event, "dataTransfer", { value: dt });
  el.dispatchEvent(event);
}

beforeEach(() => {
  turns = [];
  sendCalls = [];
  syncHttpCalls = [];
  createCalCalls = [];
  deleteCalCalls = [];
  writeConfigCalls = [];
  failCreateTitle = null;
  createdSeq = 0;

  vi.mocked(invoke).mockReset().mockImplementation(async (cmd, args) => {
    const a = (args ?? {}) as Record<string, any>;
    if (cmd === "calendar_events") return CAL_EVENTS;
    if (cmd === "calendar_list") return [{ id: "work-primary", title: "Work", source: "Google", color: "#4f8cc9" }];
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
        calendarId: a.calendarId ?? "work-primary",
        calendar: "Work",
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
      if (url.includes("/projects")) return { status: 200, body: JSON.stringify({ results: PROJECTS }) };
      if (url.includes("/sections")) return { status: 200, body: JSON.stringify({ results: SECTIONS }) };
      if (url.includes("ids=")) {
        return { status: 200, body: JSON.stringify({ results: SUGGESTED_TASKS }) };
      }
      if (url.includes("no date")) return { status: 200, body: JSON.stringify({ results: BACKLOG_TASKS }) };
      if (url.includes("#Agent") && url.includes("/Ready")) {
        return { status: 200, body: JSON.stringify({ results: AGENT_PROPOSAL_TASKS }) };
      }
      if (url.includes("@suggested") && !url.includes("!@suggested")) {
        return { status: 200, body: JSON.stringify({ results: SUGGESTED_TASKS }) };
      }
      if (url.includes("overdue")) return { status: 200, body: JSON.stringify({ results: OVERDUE_TASKS }) };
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
  await act(async () => {
    root!.render(
      <PlannerView
        week={BASE_WEEK}
        weekMtime={7}
        directionDraft={makeInitialDirectionDraft(BASE_WEEK)}
        onOpenRecap={onOpenRecap}
        onWeekSaved={onWeekSaved}
        {...overrides}
      />,
    );
  });
  await settle();
  return { el: host, onOpenRecap, onWeekSaved };
}

describe("PlannerView", () => {
  it("renders 3-column layout, switches This Week <-> Next Week, respects workHours/weekend toggle, and links whisper to Recap", async () => {
    const { el, onOpenRecap } = await renderPlanner();

    // 3 columns present
    expect(el.querySelector(".planner-task-rail")).not.toBeNull();
    expect(el.querySelector(".planner-calendar-column")).not.toBeNull();
    expect(el.querySelector(".planner-chat-rail")).not.toBeNull();

    // Thin 1-line Priorities + Practice whisper linking back to Recap
    const whisper = el.querySelector<HTMLButtonElement>(".planner-recap-link")!;
    expect(whisper.textContent).toContain("Close the top 5 staging regressions");
    expect(whisper.textContent).toContain("Start every morning with one 90-minute maker block");
    await act(async () => void whisper.click());
    expect(onOpenRecap).toHaveBeenCalledOnce();

    // This Week shows Mon-Fri (5 days), shutdown label, and This Week's EventKit meeting + focus block
    expect(el.querySelectorAll("[data-day-header]").length).toBe(5);
    expect(el.querySelector(".planner-shutdown-label")?.textContent).toContain("3:00 PM Shutdown");
    expect(el.textContent).toContain("Release standup");
    expect(el.textContent).toContain("Focus: Bug bash regression fixes");
    expect(el.textContent).not.toContain("Post-release retrospective");

    // Switch to Next Week
    const nextBtn = el.querySelector<HTMLButtonElement>('[data-week-toggle="next"]')!;
    await act(async () => void nextBtn.click());
    expect(el.querySelector(".planner-week-range")?.textContent).toContain("Nov 23");
    expect(el.textContent).toContain("Post-release retrospective");
    expect(el.textContent).not.toContain("Release standup");

    // Weekend extension hook expands to 7 days
    const weekendBtn = el.querySelector<HTMLButtonElement>(".planner-weekend-toggle")!;
    await act(async () => void weekendBtn.click());
    expect(el.querySelectorAll("[data-day-header]").length).toBe(7);

    // Switch back to This Week
    const thisBtn = el.querySelector<HTMLButtonElement>('[data-week-toggle="this"]')!;
    await act(async () => void thisBtn.click());
    expect(el.textContent).toContain("Release standup");
  });

  it("switches all 6 Todoist filters, keeps Suggested and Agent Proposals strictly distinct, and stages inline actions without external writes", async () => {
    const { el } = await renderPlanner();

    const switchBucket = async (id: string) => {
      const btn = el.querySelector<HTMLButtonElement>(`[data-bucket="${id}"]`)!;
      expect(btn).not.toBeNull();
      await act(async () => void btn.click());
    };

    // Overdue (default)
    expect(el.querySelector(".planner-task-list")?.textContent).toContain("Close flaky checkout timeout test");

    await switchBucket("inbox");
    expect(el.querySelector(".planner-task-list")?.textContent).toContain("Reply to Riley on staging logs");

    await switchBucket("goals");
    expect(el.querySelector(".planner-task-list")?.textContent).toContain("Verify release candidate checklist");
    expect(el.querySelector(".planner-task-list")?.textContent).toContain("Ship a reliable product");

    await switchBucket("backlog");
    expect(el.querySelector(".planner-task-list")?.textContent).toContain("Archive old staging seed scripts");

    // Suggested (via pendingTasks.ts)
    await switchBucket("suggested");
    const suggestedText = el.querySelector(".planner-task-list")?.textContent ?? "";
    expect(suggestedText).toContain("Pair with Riley on reliable checkout staging smoke test");
    expect(suggestedText).toContain("From Release triage");
    expect(suggestedText).not.toContain("Draft reliable product rollback runbook");

    // Accept on Suggested auto-matches goal section ("Ship a reliable product") and stays staged
    const acceptSug = el.querySelector<HTMLButtonElement>('[data-task-id="sug-1"] .planner-action-accept')!;
    await act(async () => void acceptSug.click());
    expect(el.querySelector('[data-task-id="sug-1"]')?.textContent).toContain("Accepted → Ship a reliable product");

    // Agent Proposals strictly excludes @suggested item
    await switchBucket("agent");
    const agentText = el.querySelector(".planner-task-list")?.textContent ?? "";
    expect(agentText).toContain("Draft reliable product rollback runbook");
    expect(agentText).not.toContain("Pair with Riley on reliable checkout staging smoke test");

    // Inline Later and Dismiss stay staged without mutating Todoist
    const laterBtn = el.querySelector<HTMLButtonElement>('[data-task-id="ag-1"] .planner-action-later')!;
    await act(async () => void laterBtn.click());
    expect(el.querySelector('[data-task-id="ag-1"]')?.textContent).toContain("Later");

    const dismissBtn = el.querySelector<HTMLButtonElement>('[data-task-id="ag-1"] .planner-action-dismiss')!;
    await act(async () => void dismissBtn.click());
    expect(el.querySelector('[data-task-id="ag-1"]')?.textContent).toContain("Staged: Dismiss");

    // Zero external Todoist or Calendar mutations during staging
    expect(syncHttpCalls).toHaveLength(0);
    expect(createCalCalls).toHaveLength(0);
  });

  it("supports drag-to-day-strip, drag-to-time-slot, and click/keyboard fallback scheduling without mutating external services", async () => {
    const { el } = await renderPlanner();

    // 1. Drag Overdue task onto Tue 2026-11-17 Tasks strip (stages due date only)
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

    // 2. Switch to Inbox and drag task onto Thu 2026-11-19 10:00 time slot (stages Focus Block + due date)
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
    const thuCol = el.querySelector<HTMLElement>('[data-day-column="2026-11-19"]')!;
    const thuStrip = el.querySelector<HTMLElement>('[data-drop-kind="day-strip"][data-day="2026-11-19"]')!;
    expect(thuCol.textContent).toContain("Reply to Riley on staging logs");
    expect(thuCol.textContent).toContain("10:00–11:00");
    expect(thuStrip.textContent).toContain("Reply to Riley on staging logs");

    // 3. Click/keyboard fallback on Backlog task -> stage focus block on Fri 2026-11-20 13:00
    await act(async () => void el.querySelector<HTMLButtonElement>('[data-bucket="backlog"]')!.click());
    await act(async () => void el.querySelector<HTMLButtonElement>('[data-task-id="bl-1"] .planner-action-schedule')!.click());
    const daySelect = el.querySelector<HTMLSelectElement>('select[aria-label="Schedule day"]')!;
    const slotSelect = el.querySelector<HTMLSelectElement>('select[aria-label="Schedule placement"]')!;
    await act(async () => {
      daySelect.value = "2026-11-20";
      daySelect.dispatchEvent(new Event("change", { bubbles: true }));
      slotSelect.value = "13:00";
      slotSelect.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => void el.querySelector<HTMLButtonElement>(".planner-schedule-confirm")!.click());
    expect(el.querySelector('[data-day-column="2026-11-20"]')?.textContent).toContain("Archive old staging seed scripts");

    expect(syncHttpCalls).toHaveLength(0);
    expect(createCalCalls).toHaveLength(0);
  });

  it("renders feeds[] placed in plan or both, and excludes recap-only feeds", async () => {
    const { el } = await renderPlanner();
    const feedStrip = el.querySelector(".planner-feeds-strip");
    expect(feedStrip).not.toBeNull();
    expect(feedStrip?.textContent).toContain("Monday Triage Queue");
    expect(feedStrip?.textContent).toContain("Review two pending PRs");
    expect(feedStrip?.textContent).toContain("Local Weekend Events");
    expect(feedStrip?.textContent).toContain("Saturday Farmers Market");
    expect(feedStrip?.textContent).not.toContain("Recap Only Notes");
    expect(feedStrip?.textContent).not.toContain("Should not appear in Plan");
  });

  it("sends full live planning context with strict assistant.rs threadId and applies structured plan-patch live without mutating external services", async () => {
    const { el } = await renderPlanner();

    const expectedThreadId = weeklyPlanThreadId(BASE_WEEK);
    expect(expectedThreadId).toBe("weekly-plan-2026-w47");
    expect(expectedThreadId).toMatch(/^[A-Za-z0-9_-]{1,128}$/);
    expect(expectedThreadId).not.toContain(":");

    const box = el.querySelector<HTMLTextAreaElement>(".planner-chat-rail textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(
        box,
        "Add a Tuesday morning focus block and schedule the overdue test fix for Tuesday.",
      );
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    });
    await settle(150);

    expect(sendCalls).toHaveLength(1);
    const sent = sendCalls[0];
    expect(sent.thread).toBe("weekly-plan-2026-w47");
    expect(sent.refreshContext).toBe(true);
    expect(sent.mode).toBe("weekly-plan");
    expect(String(sent.context)).toContain("Close the top 5 staging regressions");
    expect(String(sent.context)).toContain("Ship a reliable product");
    expect(String(sent.context)).toContain("Keep Friday afternoon light");
    expect(String(sent.context)).toContain("Close flaky checkout timeout test");
    expect(String(sent.context)).toContain("Post-release retrospective");

    const patchReply = [
      "I added a protected Tuesday focus block and moved your overdue test fix onto Tuesday.",
      "",
      "```talos-plan-patch",
      JSON.stringify({
        summary: "Added Tue 09:00–10:30 focus block & scheduled overdue checkout test for Tue",
        addFocusBlocks: [
          {
            id: "fb-ai-tue",
            title: "Focus: Staging checkout timeout",
            date: "2026-11-17",
            start: "09:00",
            end: "10:30",
          },
        ],
        scheduleTasks: [{ taskId: "ov-1", day: "2026-11-17" }],
      }),
      "```",
    ].join("\n");

    turns[0].lines.push(
      JSON.stringify({ type: "assistant", message: { id: "ai-1", content: [{ type: "text", text: patchReply }] } }),
    );
    turns[0].status = "replied";
    await settle(400);

    // Calendar and day strip updated live from patch
    expect(el.querySelector('[data-day-column="2026-11-17"]')?.textContent).toContain("Focus: Staging checkout timeout");
    expect(el.querySelector('[data-drop-kind="day-strip"][data-day="2026-11-17"]')?.textContent).toContain(
      "Close flaky checkout timeout test",
    );
    expect(el.querySelector(".planner-patch-banner")?.textContent).toContain("Added Tue 09:00–10:30 focus block");

    // No external mutation happened during Claude chat
    expect(syncHttpCalls).toHaveLength(0);
    expect(createCalCalls).toHaveLength(0);
    expect(writeConfigCalls).toHaveLength(0);
  });

  it("Lock Week & Sync confirms week.json, applies staged Todoist updates, and creates Calendar Focus Blocks", async () => {
    const { el, onWeekSaved } = await renderPlanner();

    // Stage a Suggested Accept (auto-filed to Ship a reliable product) and an Overdue due-date move
    const taskCard = el.querySelector<HTMLElement>('[data-task-id="ov-1"]')!;
    const tueStrip = el.querySelector<HTMLElement>('[data-drop-kind="day-strip"][data-day="2026-11-17"]')!;
    const dt = makeDataTransfer();
    await act(async () => {
      dispatchDrag(taskCard, "dragstart", dt);
      dispatchDrag(tueStrip, "drop", dt);
      dispatchDrag(taskCard, "dragend", dt);
    });

    await act(async () => void el.querySelector<HTMLButtonElement>('[data-bucket="suggested"]')!.click());
    await act(async () => void el.querySelector<HTMLButtonElement>('[data-task-id="sug-1"] .planner-action-accept')!.click());

    // Click Lock Week & Sync ✓
    await act(async () => void el.querySelector<HTMLButtonElement>(".planner-lock-sync-btn")!.click());
    await settle();

    // Both un-synced focus blocks from BASE_WEEK were created in Calendar
    expect(createCalCalls).toHaveLength(2);
    expect(createCalCalls[0].title).toBe("Focus: Bug bash regression fixes");
    expect(createCalCalls[1].title).toBe("Focus: Access review checklist");

    // Todoist calls ran for accepted suggestion (with auto-filed section_id) + rescheduled overdue task
    const addTaskCall = syncHttpCalls.find((c) => c.url.endsWith("/tasks"));
    expect(addTaskCall).toBeDefined();
    expect(JSON.parse(addTaskCall!.body!)).toMatchObject({
      content: "Pair with Riley on reliable checkout staging smoke test",
      project_id: "proj-qf",
      section_id: "sec-reliable",
    });
    expect(syncHttpCalls.some((c) => c.url.includes("/sync"))).toBe(true);

    // week.json written with status: "confirmed", ISO-8601 confirmedAt, and returned calendarEventIds
    expect(writeConfigCalls).toHaveLength(1);
    expect(writeConfigCalls[0].name).toBe("week.json");
    expect(writeConfigCalls[0].expectedMtime).toBe(7);
    const saved = parseWeek(String(writeConfigCalls[0].content));
    expect(saved).not.toBeNull();
    expect(saved!.plan!.status).toBe("confirmed");
    expect(saved!.plan!.confirmedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(saved!.plan!.focusBlocks[0].calendarEventId).toBe("EK-CREATED-1");
    expect(saved!.plan!.focusBlocks[1].calendarEventId).toBe("EK-CREATED-2");
    expect(onWeekSaved).toHaveBeenCalledOnce();

    expect(el.querySelector(".planner-sync-report")?.textContent).toContain("Week locked & synced");
  });

  it("surfaces exact succeeded and failed items on partial failure and supports 1-click undo via calendar_delete_event", async () => {
    failCreateTitle = "Access review checklist";
    const { el, onWeekSaved } = await renderPlanner();

    await act(async () => void el.querySelector<HTMLButtonElement>(".planner-lock-sync-btn")!.click());
    await settle();

    // First block succeeded (EK-CREATED-1), second failed -> week.json NOT marked confirmed
    expect(createCalCalls).toHaveLength(2);
    expect(writeConfigCalls).toHaveLength(0);
    expect(onWeekSaved).not.toHaveBeenCalled();

    const report = el.querySelector(".planner-sync-report");
    expect(report).not.toBeNull();
    expect(report?.textContent).toContain("Partial sync");
    expect(report?.textContent).toContain("Focus: Bug bash regression fixes");
    expect(report?.textContent).toContain("Focus: Access review checklist");
    expect(report?.textContent).toContain("Calendar write permission rejected");

    // 1-click Undo deletes created Calendar block via calendar_delete_event
    const undoBtn = el.querySelector<HTMLButtonElement>(".planner-undo-calendar-btn")!;
    expect(undoBtn).not.toBeNull();
    await act(async () => void undoBtn.click());
    await settle();

    expect(deleteCalCalls).toEqual([{ eventId: "EK-CREATED-1" }]);
    expect(el.querySelector(".planner-undo-result")?.textContent).toContain("Removed 1 created calendar block");
  });
});
