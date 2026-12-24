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
    calendarDeleteCalls.push((args ?? {}) as Record<string, unknown>);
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
    const req = (args as { request: { url: string } }).request;
    const url = decodeURIComponent(req.url);
    if (url.includes("#Inbox")) {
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

describe("WeeklyStudioApp", () => {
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
          addFocusBlocks: [{ id: "fb-while-away", title: "Focus: While on Recap", date: "2026-11-17", start: "09:00", end: "10:00" }],
        }),
        "```",
      ].join("\n");
      assistantTurns[0].lines.push(
        JSON.stringify({ type: "assistant", message: { id: "reply-1", content: [{ type: "text", text: replyText }] } }),
      );
      assistantTurns[0].status = "replied";

      // Switch back to Plan -> BOTH staged Studio inbox task AND Claude's while-away block are present!
      const planTab = [...el.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) =>
        b.textContent?.includes("Plan"),
      )!;
      await act(async () => {
        planTab.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
      });
      await act(async () => void (await new Promise((r) => setTimeout(r, 120))));

      expect(el.querySelector('[data-day-column="2026-11-16"]')?.textContent).toContain("Studio inbox task");
      expect(el.querySelector('[data-day-column="2026-11-17"]')?.textContent).toContain("Focus: While on Recap");
      expect(el.querySelector(".planner-whisper-practice")?.textContent).toContain("Saved from Recap without wiping Plan");

      // 3. Trigger Lock Week & Sync where Calendar succeeds but week.json hits mtime conflict -> Reload -> Undo ledger persists!
      writeShouldFail = true;
      await act(async () => void el.querySelector<HTMLButtonElement>(".planner-lock-sync-btn")!.click());
      await act(async () => void (await new Promise((r) => setTimeout(r, 80))));

      const reloadBtn = el.querySelector<HTMLButtonElement>('button[aria-label="Reload"]')!;
      await act(async () => void reloadBtn.click());
      await act(async () => void (await new Promise((r) => setTimeout(r, 80))));

      const undoBtn = el.querySelector<HTMLButtonElement>(".planner-undo-calendar-btn");
      expect(undoBtn).not.toBeNull();
      await act(async () => void undoBtn!.click());
      await act(async () => void (await new Promise((r) => setTimeout(r, 60))));
      expect(calendarDeleteCalls.length).toBeGreaterThanOrEqual(1);
    } finally {
      unmount();
    }
  });
});
