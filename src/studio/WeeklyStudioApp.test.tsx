// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import focusFixture from "../widgets/fixtures/quarterly-focus.json";
import weekFixture from "../widgets/fixtures/week.json";
import WeeklyStudioApp from "./WeeklyStudioApp";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let weekResponse: { content: string; mtime: number } | null | Error = null;
let focusResponse: { content: string; mtime: number } | null = null;
let assistantTurns: Array<{ message: string; lines: string[]; status: "working" | "replied" }> = [];
let writeShouldFail = false;
let calendarDeleteCalls: Array<Record<string, unknown>> = [];
let calendarCreateSeq = 0;
let todoistGate: Promise<void> | null;
let calendarGate: Promise<void> | null;
let deleteGate: Promise<void> | null;
let failDeleteId: string | null;
let failSync: string | null;
let taskCreates: string[];
type Command = { type: string; uuid: string; args: { id: string; due?: { date: string } } };
let commands: Command[];
const suggestion = { id: "suggestion", content: "Review incident", priority: 1, due: null, labels: ["suggested"] };

function gate() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => { release = resolve; });
  return { promise, release };
}

const invokeMock = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
  if (cmd === "read_config_file" && args?.name === "week.json") {
    if (weekResponse instanceof Error) throw weekResponse;
    return weekResponse;
  }
  if (cmd === "read_config_file" && args?.name === "quarterly-focus.json") {
    return focusResponse;
  }
  if (cmd === "write_config_file") {
    if (writeShouldFail) throw new Error("conflict");
    return 99;
  }
  if (cmd === "calendar_events") return [];
  if (cmd === "calendar_create_event") {
    calendarCreateSeq += 1;
    await calendarGate;
    const a = (args ?? {}) as Record<string, unknown>;
    return {
      id: `STUDIO-EK-${calendarCreateSeq}`,
      title: a.title,
      start: a.startMs,
      end: a.endMs,
      calendarId: "default",
      calendar: "Work",
      notes: null,
    };
  }
  if (cmd === "calendar_delete_event") {
    await deleteGate;
    calendarDeleteCalls.push((args ?? {}) as Record<string, unknown>);
    if (args?.eventId === failDeleteId) throw new Error("Delete failed");
    return undefined;
  }
  if (cmd === "assistant_threads") {
    return { threads: [], folder: "/Users/alex/notes", folder_exists: true, claude_found: true };
  }
  if (cmd === "assistant_send") {
    const a = (args ?? {}) as Record<string, unknown>;
    return assistantTurns.push({ message: String(a.message ?? ""), lines: [], status: "working" });
  }
  if (cmd === "assistant_read") {
    const a = (args ?? {}) as Record<string, unknown>;
    const t = assistantTurns[Number(a.turn) - 1];
    if (!t) return null;
    return {
      message: t.message,
      lines: t.lines.slice(Number(a.offset ?? 0)),
      offset: t.lines.length,
      status: t.status,
      error: null,
    };
  }
  if (cmd === "http_request") {
    const req = (args as { request: { url: string; method: string; body?: string } }).request;
    const url = decodeURIComponent(req.url);
    if (url.endsWith("/sync")) {
      const batch: Command[] = JSON.parse(new URLSearchParams(req.body).get("commands")!);
      commands.push(...batch);
      const sync_status = Object.fromEntries(batch.map(({ uuid, args }) =>
        [uuid, args.id === failSync ? { error: "Injected failure" } : "ok"],
      ));
      return { status: 200, body: JSON.stringify({ sync_status }) };
    }
    if (url.endsWith("/tasks") && req.method === "POST") {
      const id = `created-${taskCreates.length + 1}`;
      taskCreates.push(id);
      return { status: 200, body: JSON.stringify({ ...suggestion, id, labels: [] }) };
    }
    await todoistGate;
    if (url.includes("ids=") || (url.includes("@suggested") && !url.includes("!@suggested"))) {
      return { status: 200, body: JSON.stringify({ results: [suggestion] }) };
    }
    if (url.includes("due after:")) {
      const task = { id: "scheduled", content: "Backlog audit", priority: 1, due: { date: "2026-11-19" }, labels: [] };
      return { status: 200, body: JSON.stringify({ results: [task] }) };
    }
    if (url.includes("#Inbox") && !url.includes("!#Inbox")) {
      return {
        status: 200,
        body: JSON.stringify({
          results: [{ id: "in-studio-1", content: "Studio inbox task", priority: 2, due: null, labels: [] }],
        }),
      };
    }
    return { status: 200, body: JSON.stringify({ results: [] }) };
  }
  return undefined;
});

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) => invokeMock(cmd, args),
}));

vi.mock("@tauri-apps/api/event", () => ({
  emit: vi.fn(),
  listen: vi.fn(async () => () => {}),
}));

beforeEach(() => {
  invokeMock.mockClear();
  weekResponse = { content: JSON.stringify(weekFixture), mtime: 1 };
  focusResponse = null;
  assistantTurns = [];
  writeShouldFail = false;
  calendarDeleteCalls = [];
  calendarCreateSeq = 0;
  todoistGate = calendarGate = deleteGate = null;
  failDeleteId = failSync = null;
  taskCreates = [];
  commands = [];
});

async function renderStudio(props?: { initialTab?: "recap" | "plan"; initialWeekOffset?: 0 | 1 }) {
  const el = document.createElement("div");
  document.body.appendChild(el);
  const root = createRoot(el);
  await act(async () => {
    root.render(<WeeklyStudioApp {...props} />);
  });
  await act(async () => void (await new Promise((r) => setTimeout(r, 20))));
  return {
    el,
    unmount: () => {
      act(() => root.unmount());
      el.remove();
    },
  };
}

const click = (el: HTMLElement, selector: string) =>
  act(async () => void el.querySelector<HTMLButtonElement>(selector)!.click());

async function switchTab(el: HTMLElement, label: string) {
  const tab = [...el.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent === label)!;
  await act(async () => void tab.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })));
}

const configWrites = () => invokeMock.mock.calls.filter(([cmd]) => cmd === "write_config_file");
const dueCommands = () => commands.filter((c) => c.args.due).map((c) => [c.args.id, c.args.due!.date]);

describe("WeeklyStudioApp", () => {
  it("serializes sync, reload and cleanup through tab remounts and retries only failed deletes", async () => {
    const { el, unmount } = await renderStudio({ initialTab: "plan" });
    try {
      const writes = gate();
      calendarGate = writes.promise;
      writeShouldFail = true;
      await click(el, ".planner-lock-sync-btn");
      expect(calendarCreateSeq).toBe(1);
      const tryConcurrentOperations = async () => {
        await switchTab(el, "Recap");
        await switchTab(el, "Plan");
        for (const selector of [".planner-lock-sync-btn", '[aria-label="Reload"]']) {
          expect(el.querySelector<HTMLButtonElement>(selector)!.disabled).toBe(true);
          await click(el, selector);
        }
      };
      await tryConcurrentOperations();
      await act(async () => writes.release());
      expect(calendarCreateSeq).toBe(2);
      expect(configWrites()).toHaveLength(1);
      expect(el.textContent).toContain("week.json changed on disk");

      const deletes = gate();
      deleteGate = deletes.promise;
      failDeleteId = "STUDIO-EK-2";
      await click(el, ".planner-undo-calendar-btn");
      await tryConcurrentOperations();
      expect(el.querySelector<HTMLButtonElement>(".planner-undo-calendar-btn")!.disabled).toBe(true);
      await act(async () => deletes.release());
      expect(el.textContent).toContain("Delete failed");
      failDeleteId = null;
      await click(el, ".planner-undo-calendar-btn");
      expect(calendarDeleteCalls.map((c) => c.eventId)).toEqual(["STUDIO-EK-1", "STUDIO-EK-2", "STUDIO-EK-2"]);
      expect(configWrites()).toHaveLength(1);
    } finally {
      unmount();
    }
  });

  it("keeps cleanup separate when a reloaded proposal reuses a block ID at another time", async () => {
    const { el, unmount } = await renderStudio({ initialTab: "plan" });
    try {
      writeShouldFail = true;
      await click(el, ".planner-lock-sync-btn");
      const revised = structuredClone(weekFixture);
      revised.plan.focusBlocks[0].start = "09:30";
      weekResponse = { content: JSON.stringify(revised), mtime: 2 };
      await click(el, '[aria-label="Reload"]');
      writeShouldFail = false;
      await click(el, ".planner-lock-sync-btn");
      expect(calendarCreateSeq).toBe(3);
      const saved = JSON.parse(String(configWrites()[1][1]?.content)) as typeof weekFixture;
      expect(saved.plan.focusBlocks.map((b) => b.calendarEventId)).toEqual(["STUDIO-EK-3", "STUDIO-EK-2"]);
      await click(el, ".planner-undo-calendar-btn");
      expect(calendarDeleteCalls).toEqual([{ eventId: "STUDIO-EK-1" }]);
      await click(el, ".planner-lock-sync-btn");
      expect(calendarCreateSeq).toBe(3);
    } finally {
      unmount();
    }
  });

  it.each(["suggestion", "created-1"])("retries %s independently after creation, reload, restaging and a tab switch", async (retryId) => {
    const { el, unmount } = await renderStudio({ initialTab: "plan" });
    try {
      const accept = async () => {
        await click(el, '[data-bucket="suggested"]');
        await click(el, ".planner-action-accept");
      };
      failSync = "suggestion";
      await accept();
      await click(el, ".planner-lock-sync-btn");
      expect(taskCreates).toEqual(["created-1"]);
      expect(el.textContent).toContain("closing suggestion failed");
      await click(el, '[aria-label="Reload"]');
      await accept();
      await click(el, ".planner-action-schedule");
      await click(el, ".planner-schedule-confirm");
      await switchTab(el, "Recap");
      await switchTab(el, "Plan");
      failSync = retryId;
      await click(el, ".planner-lock-sync-btn");
      expect(configWrites()).toHaveLength(0);
      expect(dueCommands()).toEqual([["created-1", "2026-11-16"]]);
      failSync = null;
      await click(el, '[aria-label="Reload"]');
      await click(el, ".planner-lock-sync-btn");
      expect(taskCreates).toEqual(["created-1"]);
      expect(commands.filter((c) => c.type === "item_close")).toHaveLength(retryId === "suggestion" ? 3 : 2);
      expect(dueCommands()).toEqual(Array(retryId === "created-1" ? 2 : 1).fill(["created-1", "2026-11-16"]));
      expect(configWrites()).toHaveLength(1);
      expect(calendarCreateSeq).toBe(2);
    } finally {
      unmount();
    }
  });

  it("loads week.json, renders Recap summary, and switches to Plan tab", async () => {
    const { el, unmount } = await renderStudio();
    try {
      expect(el.textContent).toContain(weekFixture.period.label);
      expect(el.textContent).toContain(weekFixture.recap.headline);

      const planTab = [...el.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent?.includes("Plan"));
      expect(planTab).toBeDefined();
      await act(async () => {
        planTab!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
      });

      expect(el.textContent).toContain(weekFixture.plan.priorities[0].title);
      expect(el.textContent).toContain("9:00–15:00");
    } finally {
      unmount();
    }
  });

  it("renders cleanly when optional personal, coaches, and feeds are omitted", async () => {
    const { personal: _p, coaches: _c, feeds: _f, ...generic } = weekFixture;
    weekResponse = { content: JSON.stringify(generic), mtime: 2 };
    const { el, unmount } = await renderStudio();
    try {
      expect(el.textContent).toContain(generic.recap.headline);
      expect(el.querySelector(".studio-empty")).toBeNull();
    } finally {
      unmount();
    }
  });

  it("shows a graceful empty state when week.json does not exist yet", async () => {
    weekResponse = null;
    const { el, unmount } = await renderStudio();
    try {
      expect(el.querySelector(".studio-empty")).not.toBeNull();
      expect(el.textContent).toContain("week.json");
    } finally {
      unmount();
    }
  });

  it("shows an error state when reading week.json fails", async () => {
    weekResponse = new Error("permission denied");
    const { el, unmount } = await renderStudio();
    try {
      expect(el.textContent).toContain("permission denied");
    } finally {
      unmount();
    }
  });

  it("shows an error state instead of crashing on malformed nested week.json", async () => {
    weekResponse = {
      content: JSON.stringify({ ...weekFixture, recap: {}, plan: { ...weekFixture.plan, practice: 123 } }),
      mtime: 3,
    };
    const { el, unmount } = await renderStudio();
    try {
      expect(el.textContent).toContain("Unable to load week.json");
    } finally {
      unmount();
    }
  });

  it("closes the studio window on Escape", async () => {
    const { unmount } = await renderStudio();
    try {
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      });
      expect(invokeMock).toHaveBeenCalledWith("close_weekly_studio", undefined);
    } finally {
      unmount();
    }
  });

  it("loads yearly goals from quarterly-focus.json into Recap and syncs saved direction to Plan tab", async () => {
    focusResponse = {
      content: JSON.stringify({
        ...focusFixture,
        yearGoals: [{ id: "yg-1", title: "Ship reliable search", success: "Sub-200ms p95", done: false }],
      }),
      mtime: 1,
    };

    const { el, unmount } = await renderStudio();
    try {
      expect(el.querySelector(".recap-year-goals")?.textContent).toContain("Ship reliable search");

      const practice = el.querySelector<HTMLTextAreaElement>("#recap-practice")!;
      practice.focus();
      // Pressing Escape while typing blurs the field rather than closing the whole studio.
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      });
      expect(invokeMock).not.toHaveBeenCalledWith("close_weekly_studio", undefined);

      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      await act(async () => {
        setter.call(practice, "Protect two deep morning blocks.");
        practice.dispatchEvent(new Event("input", { bubbles: true }));
        practice.dispatchEvent(new Event("change", { bubbles: true }));
      });

      const saveBtn = el.querySelector<HTMLButtonElement>(".recap-save-direction")!;
      await act(async () => void saveBtn.click());

      const planTab = [...el.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) =>
        b.textContent?.includes("Plan"),
      )!;
      await act(async () => {
        planTab.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
      });
      expect(el.textContent).toContain("Protect two deep morning blocks.");
    } finally {
      unmount();
    }
  });

  it("preserves unsaved direction edits and hidden Personal Context state across Recap <-> Plan tab switches", async () => {
    const { el, unmount } = await renderStudio();
    try {
      const practice = el.querySelector<HTMLTextAreaElement>("#recap-practice")!;
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      await act(async () => {
        setter.call(practice, "Unsaved practice draft across tabs");
        practice.dispatchEvent(new Event("input", { bubbles: true }));
        practice.dispatchEvent(new Event("change", { bubbles: true }));
      });

      const personalToggle = el.querySelector<HTMLButtonElement>(".recap-personal-toggle")!;
      await act(async () => void personalToggle.click());
      expect(el.querySelector(".recap-personal-body")?.getAttribute("data-blurred")).toBe("true");

      // Switch to Plan tab and back to Recap tab
      const planTab = [...el.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) =>
        b.textContent?.includes("Plan"),
      )!;
      const recapTab = [...el.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) =>
        b.textContent?.includes("Recap"),
      )!;
      await act(async () => {
        planTab.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
      });
      expect(el.querySelector("#recap-practice")).toBeNull();

      await act(async () => {
        recapTab.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
      });

      expect(el.querySelector<HTMLTextAreaElement>("#recap-practice")?.value).toBe("Unsaved practice draft across tabs");
      expect(el.querySelector(".recap-personal-body")?.getAttribute("data-blurred")).toBe("true");
    } finally {
      unmount();
    }
  });

  it("sanitizes malformed optional yearGoals (e.g. [null]) without crashing the weekly recap", async () => {
    focusResponse = {
      content: JSON.stringify({
        ...focusFixture,
        yearGoals: [null, { title: 123 }, { title: "   " }],
      }),
      mtime: 1,
    };

    const { el, unmount } = await renderStudio();
    try {
      expect(el.textContent).toContain(weekFixture.recap.headline);
      expect(el.querySelector(".recap-year-goals")).toBeNull();
    } finally {
      unmount();
    }
  });

  it("opens directly in Plan Next Week when configured and preserves Plan state + live Recap whisper across tab switches", async () => {
    const { el, unmount } = await renderStudio({ initialTab: "plan", initialWeekOffset: 1 });
    try {
      expect(el.querySelector(".planner-week-range")?.textContent).toContain("Nov 23");

      // Click the 1-line whisper to jump back to Recap
      const whisper = el.querySelector<HTMLButtonElement>(".planner-recap-link")!;
      await act(async () => void whisper.click());

      // Edit practice in Recap without saving yet
      const practice = el.querySelector<HTMLTextAreaElement>("#recap-practice")!;
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      await act(async () => {
        setter.call(practice, "Live whisper practice edit");
        practice.dispatchEvent(new Event("input", { bubbles: true }));
        practice.dispatchEvent(new Event("change", { bubbles: true }));
      });

      // Switch back to Plan -> Next Week selection is preserved AND live practice edit appears in whisper
      const planTab = [...el.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) =>
        b.textContent?.includes("Plan"),
      )!;
      await act(async () => {
        planTab.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
      });
      expect(el.querySelector(".planner-week-range")?.textContent).toContain("Nov 23");
      expect(el.querySelector(".planner-recap-link")?.textContent).toContain("Live whisper practice edit");
    } finally {
      unmount();
    }
  });

  it("preserves unsaved staged Plan focus blocks across Recap direction saves, retains Calendar undo ledger across Reload, and applies a Claude patch finished while on Recap", async () => {
    const { el, unmount } = await renderStudio({ initialTab: "plan" });
    try {
      await act(async () => void (await new Promise((r) => setTimeout(r, 60))));

      // 1. Stage a proposed focus block in Plan via click/keyboard picker
      await act(async () => void el.querySelector<HTMLButtonElement>('[data-bucket="inbox"]')!.click());
      await act(async () => void el.querySelector<HTMLButtonElement>('[data-task-id="in-studio-1"] .planner-action-schedule')!.click());
      const slotSelect = el.querySelector<HTMLSelectElement>('select[aria-label="Schedule placement"]')!;
      await act(async () => {
        slotSelect.value = "13:00";
        slotSelect.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await act(async () => void el.querySelector<HTMLButtonElement>(".planner-schedule-confirm")!.click());
      expect(el.querySelector('[data-day-column="2026-11-16"]')?.textContent).toContain("Studio inbox task");

      // 2. Start a Claude turn in Plan, then switch to Recap BEFORE it finishes
      const box = el.querySelector<HTMLTextAreaElement>(".planner-chat-rail textarea")!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "Add Tue block");
        box.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => {
        box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      });
      await act(async () => void (await new Promise((r) => setTimeout(r, 60))));

      // Switch to Recap, save direction edits, AND let the Claude turn finish while unmounted
      await act(async () => void el.querySelector<HTMLButtonElement>(".planner-recap-link")!.click());
      const practice = el.querySelector<HTMLTextAreaElement>("#recap-practice")!;
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      await act(async () => {
        setter.call(practice, "Saved from Recap without wiping Plan");
        practice.dispatchEvent(new Event("input", { bubbles: true }));
        practice.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await act(async () => void el.querySelector<HTMLButtonElement>(".recap-save-direction")!.click());

      const replyText = [
        "Added a Tuesday morning block.",
        "```talos-plan-patch",
        JSON.stringify({
          summary: "Added Tue 09:00–10:00 block",
          scheduleTasks: [{ taskId: "scheduled", day: "2026-11-20" }],
          addFocusBlocks: [{ id: "fb-while-away", title: "Focus: While on Recap", date: "2026-11-17", start: "09:00", end: "10:00" }],
        }),
        "```",
      ].join("\n");
      assistantTurns[0].lines.push(
        JSON.stringify({ type: "assistant", message: { id: "reply-1", content: [{ type: "text", text: replyText }] } }),
      );
      assistantTurns[0].status = "replied";

      const catalog = gate();
      todoistGate = catalog.promise;
      // Switch back to Plan -> BOTH staged Studio inbox task AND Claude's while-away block are present!
      const planTab = [...el.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) =>
        b.textContent?.includes("Plan"),
      )!;
      await act(async () => {
        planTab.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
      });
      expect(el.textContent).toContain("Loading Todoist tasks");
      expect(el.textContent).not.toContain("Unknown task ID");
      await act(async () => catalog.release());
      expect(el.querySelector('[data-drop-kind="day-strip"][data-day="2026-11-20"]')?.textContent).toContain("Backlog audit");
      expect(el.querySelector('[data-day-column="2026-11-16"]')?.textContent).toContain("Studio inbox task");
      expect(el.querySelector('[data-day-column="2026-11-17"]')?.textContent).toContain("Focus: While on Recap");
      expect(el.querySelector(".planner-whisper-practice")?.textContent).toContain("Saved from Recap without wiping Plan");

      // 3. Trigger Lock Week & Sync where Calendar succeeds but week.json hits mtime conflict -> Reload -> Undo ledger persists!
      writeShouldFail = true;
      await act(async () => void el.querySelector<HTMLButtonElement>(".planner-lock-sync-btn")!.click());
      await act(async () => void (await new Promise((r) => setTimeout(r, 80))));

      expect(configWrites()).toHaveLength(2); // Recap save, then the actual failed Plan write
      const recapSaved = JSON.parse(String(configWrites()[0][1]?.content)) as typeof weekFixture;
      expect(recapSaved.plan.status).toBe("draft");
      expect(recapSaved.plan.confirmedAt).toBeNull();
      expect(el.textContent).toContain("week.json changed on disk since load");
      expect(calendarCreateSeq).toBe(4);
      expect(dueCommands()).toEqual([["in-studio-1", "2026-11-16"], ["scheduled", "2026-11-20"]]);
      writeShouldFail = false;
      const reloadBtn = el.querySelector<HTMLButtonElement>('button[aria-label="Reload"]')!;
      await act(async () => void reloadBtn.click());
      await act(async () => void (await new Promise((r) => setTimeout(r, 80))));

      await click(el, ".planner-lock-sync-btn");
      expect(el.textContent).toContain("Week locked & synced");
      expect(calendarCreateSeq).toBe(4);
      const saved = JSON.parse(String(configWrites()[2][1]?.content)) as typeof weekFixture;
      expect(saved.plan.status).toBe("confirmed");
      expect(saved.plan.confirmedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(saved.plan.focusBlocks.map((block) => block.calendarEventId)).toEqual(["STUDIO-EK-1", "STUDIO-EK-2"]);
      const undoBtn = el.querySelector<HTMLButtonElement>(".planner-undo-calendar-btn");
      expect(undoBtn).not.toBeNull();
      await act(async () => void undoBtn!.click());
      await act(async () => void (await new Promise((r) => setTimeout(r, 60))));
      expect(calendarDeleteCalls).toEqual([{ eventId: "STUDIO-EK-3" }, { eventId: "STUDIO-EK-4" }]);
    } finally {
      unmount();
    }
  });

  it("defaults to offset 1 (This Week) on Monday after recap unless ?week= overrides, and persists + Weekend across tab switches", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const origUrl = window.location.href;
    try {
      vi.setSystemTime(new Date(2026, 10, 23, 9, 0));
      const { el, unmount } = await renderStudio({ initialTab: "plan" });
      try {
        expect(el.querySelector('[data-week-toggle="this"]')?.textContent?.trim()).toBe("Last Week");
        expect(el.querySelector('[data-week-toggle="next"]')?.textContent?.trim()).toBe("This Week");
        expect(el.querySelector(".planner-week-range")?.textContent).toContain("Nov 23");

        // Toggle + Weekend, switch to Recap and back -> toggle survives and persists into week.json
        await click(el, ".planner-weekend-toggle");
        await switchTab(el, "Recap");
        await switchTab(el, "Plan");
        expect(el.querySelector(".planner-weekend-toggle")?.getAttribute("aria-pressed")).toBe("true");
        await click(el, ".planner-lock-sync-btn");
        const saved = JSON.parse(String(configWrites()[0][1]?.content)) as typeof weekFixture;
        expect(saved.workHours.includeWeekend).toBe(true);
        expect(saved.plan.status).toBe("confirmed");
      } finally {
        unmount();
      }

      // Explicit ?week=this overrides Monday-after-recap default back to offset 0
      window.history.replaceState({}, "", "?week=this");
      const second = await renderStudio({ initialTab: "plan" });
      try {
        expect(second.el.querySelector(".planner-week-range")?.textContent).toContain("Nov 16");
      } finally {
        second.unmount();
      }
    } finally {
      window.history.replaceState({}, "", origUrl);
      vi.useRealTimers();
    }
  });

  it("clears a stale Week locked & synced banner after Recap direction saves while preserving partial-failure cleanup reports", async () => {
    const { el, unmount } = await renderStudio({ initialTab: "plan" });
    try {
      // 1. Fully lock & sync -> "Week locked & synced" banner appears
      await click(el, ".planner-lock-sync-btn");
      expect(el.querySelector(".planner-sync-report")?.textContent).toContain("Week locked & synced");

      // 2. Edit & save Recap direction -> returns plan.status to "draft" and clears the stale confirmation banner
      await switchTab(el, "Recap");
      const practice = el.querySelector<HTMLTextAreaElement>("#recap-practice")!;
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      await act(async () => {
        setter.call(practice, "Updated practice invalidates prior lock");
        practice.dispatchEvent(new Event("input", { bubbles: true }));
        practice.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await click(el, ".recap-save-direction");

      await switchTab(el, "Plan");
      expect(el.querySelector(".planner-sync-report")).toBeNull();
      expect(el.textContent).not.toContain("Week locked & synced");
      expect(el.querySelector("header")?.textContent).toContain("draft");
    } finally {
      unmount();
    }

    // 3. Partial-failure sync (Calendar events created, week.json write conflicts) -> Recap save preserves report & Undo button
    const second = await renderStudio({ initialTab: "plan" });
    try {
      writeShouldFail = true;
      await click(second.el, ".planner-lock-sync-btn");
      expect(second.el.querySelector(".planner-sync-report")?.textContent).toContain("Partial sync");
      expect(second.el.querySelector(".planner-undo-calendar-btn")?.textContent).toContain("Undo 2 created Calendar blocks");

      writeShouldFail = false;
      await switchTab(second.el, "Recap");
      const practice = second.el.querySelector<HTMLTextAreaElement>("#recap-practice")!;
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      await act(async () => {
        setter.call(practice, "Keep partial failure report visible");
        practice.dispatchEvent(new Event("input", { bubbles: true }));
        practice.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await click(second.el, ".recap-save-direction");

      await switchTab(second.el, "Plan");
      expect(second.el.querySelector(".planner-sync-report")?.textContent).toContain("Partial sync");
      expect(second.el.querySelector(".planner-undo-calendar-btn")?.textContent).toContain("Undo 2 created Calendar blocks");
    } finally {
      second.unmount();
    }

    // 4. Write conflict creating 2 Calendar blocks -> reload (revised times) -> successful retry Lock
    //    (now syncReport.status === "confirmed" AND createdCalendarLedger.length === 2) -> edit & save Recap ->
    //    header shows draft, "Week locked & synced" is GONE, AND "Undo 2 created Calendar blocks" is STILL rendered.
    const third = await renderStudio({ initialTab: "plan" });
    try {
      writeShouldFail = true;
      await click(third.el, ".planner-lock-sync-btn");
      expect(third.el.querySelector(".planner-undo-calendar-btn")?.textContent).toContain("Undo 2 created Calendar blocks");

      const revised = structuredClone(weekFixture);
      revised.plan.focusBlocks[0].start = "09:30";
      revised.plan.focusBlocks[1].start = "10:30";
      weekResponse = { content: JSON.stringify(revised), mtime: 2 };
      await click(third.el, '[aria-label="Reload"]');

      writeShouldFail = false;
      await click(third.el, ".planner-lock-sync-btn");
      expect(third.el.querySelector(".planner-sync-report")?.textContent).toContain("Week locked & synced");
      expect(third.el.querySelector(".planner-undo-calendar-btn")?.textContent).toContain("Undo 2 created Calendar blocks");

      await switchTab(third.el, "Recap");
      const practice = third.el.querySelector<HTMLTextAreaElement>("#recap-practice")!;
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      await act(async () => {
        setter.call(practice, "Recap edit clears confirmed banner but keeps cleanup button");
        practice.dispatchEvent(new Event("input", { bubbles: true }));
        practice.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await click(third.el, ".recap-save-direction");

      await switchTab(third.el, "Plan");
      expect(third.el.querySelector("header")?.textContent).toContain("draft");
      expect(third.el.querySelector(".planner-sync-report")).toBeNull();
      expect(third.el.textContent).not.toContain("Week locked & synced");
      expect(third.el.querySelector(".planner-undo-calendar-btn")?.textContent).toContain("Undo 2 created Calendar blocks");
    } finally {
      third.unmount();
    }
  });
});
