// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import weekFixture from "../widgets/fixtures/week.json";
import WeeklyStudioApp from "./WeeklyStudioApp";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let weekResponse: { content: string; mtime: number } | null | Error = null;
let assistantTurns: Array<{ message: string; lines: string[]; status: "working" | "replied" }> = [];
const invokeMock = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
  if (cmd === "read_config_file" && args?.name === "week.json") {
    if (weekResponse instanceof Error) throw weekResponse;
    return weekResponse;
  }
  if (cmd === "write_config_file") return 99;
  if (cmd === "calendar_events") return [];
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
  if (cmd === "http_request") return { status: 200, body: JSON.stringify({ results: [] }) };
  return undefined;
});

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) => invokeMock(cmd, args),
}));

const listeners: Record<string, (e: { payload: unknown }) => void> = {};
vi.mock("@tauri-apps/api/event", () => ({
  emit: vi.fn(),
  listen: vi.fn(async (event: string, handler: (e: { payload: unknown }) => void) => {
    listeners[event] = handler;
    return () => {};
  }),
}));

beforeEach(() => {
  invokeMock.mockClear();
  weekResponse = { content: JSON.stringify(weekFixture), mtime: 1 };
  assistantTurns = [];
  localStorage.clear();
});

async function renderStudio(props?: { initialTab?: "recap" | "plan" }) {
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

async function switchTab(el: HTMLElement, label: string) {
  const tab = [...el.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find((b) => b.textContent === label)!;
  await act(async () => void tab.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })));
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

      expect(el.querySelector(".plan-screen")).not.toBeNull();
    } finally {
      unmount();
    }
  });

  it("goes to Recap or Plan from the menu bar, whether or not the window is open", async () => {
    const shown = (el: HTMLElement) => el.querySelector('[role="tab"][data-state="active"]')!.textContent;
    const { el, unmount } = await renderStudio();
    try {
      for (const [view, label] of [["plan", "Plan"], ["recap", "Recap"]]) {
        await act(async () => listeners["weekly-studio-view"]({ payload: view }));
        expect(shown(el)).toBe(label);
      }
    } finally {
      unmount();
    }
    for (const [view, label] of [["plan", "Plan"], ["recap", "Recap"]]) {
      window.history.replaceState(null, "", `?view=${view}`);
      const opened = await renderStudio();
      try {
        expect(shown(opened.el)).toBe(label);
        expect(opened.el.querySelector(".tidy-view")).toBeNull();
      } finally {
        opened.unmount();
        window.history.replaceState(null, "", "?");
      }
    }
  });

  it("goes to Tidy up from the menu bar, whether or not the window is open", async () => {
    const { el, unmount } = await renderStudio();
    try {
      for (let i = 0; i < 2; i++) {
        await act(async () => listeners["weekly-studio-view"]({ payload: "tidy" }));
        await act(async () => void (await new Promise((r) => setTimeout(r, 20))));
        expect(el.querySelector(".tidy-view")).not.toBeNull();
        await act(async () => el.querySelector<HTMLElement>(".tidy-skip")!.click());
        expect(el.querySelector(".tidy-view")).toBeNull();
        await switchTab(el, "Recap");
      }
    } finally {
      unmount();
    }
    window.history.replaceState(null, "", "?view=tidy");
    const opened = await renderStudio();
    try {
      expect(opened.el.querySelector(".tidy-view")).not.toBeNull();
    } finally {
      opened.unmount();
      window.history.replaceState(null, "", "?");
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

  it("picks up a new recap when you come back to the window, and keeps the old one if the read fails", async () => {
    const { el, unmount } = await renderStudio();
    const comeBack = () =>
      act(async () => {
        window.dispatchEvent(new Event("focus"));
        await new Promise((r) => setTimeout(r, 20));
      });
    try {
      await act(async () => el.querySelector<HTMLElement>(".recap-coach-toggle")!.click());
      const headline = "A newer recap";
      weekResponse = { content: JSON.stringify({ ...weekFixture, recap: { ...weekFixture.recap, headline } }), mtime: 2 };
      await comeBack();
      expect(el.textContent).toContain(headline);
      expect(el.querySelector(".recap-coach-panel")).not.toBeNull();
      for (const bad of [null, new Error("busy"), { content: "{}", mtime: 3 }]) {
        weekResponse = bad;
        await comeBack();
        expect(el.textContent).toContain(headline);
      }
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

  it.each([["missing", null], ["invalid", { content: "{}", mtime: 1 }]])("plans the week when week.json is %s", async (_name, response) => {
    weekResponse = response;
    const { el, unmount } = await renderStudio();
    try {
      await switchTab(el, "Plan");
      await act(async () => void (await new Promise((r) => setTimeout(r, 40))));
      expect(el.querySelector(".plan-screen")).not.toBeNull();
      expect(el.querySelector('[aria-label="New task"]')).not.toBeNull();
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

  it("preserves hidden Personal Context state across Recap <-> Plan tab switches", async () => {
    const { el, unmount } = await renderStudio();
    try {
      const note = weekFixture.personal.shifts[0].text;
      const hide = [...el.querySelectorAll<HTMLButtonElement>(".recap-journal button")].find((b) => b.textContent === "Hide")!;
      expect(el.textContent).toContain(note);
      await act(async () => void hide.click());
      expect(el.textContent).not.toContain(note);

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
      expect(el.querySelector(".recap-journal")).toBeNull();

      await act(async () => {
        recapTab.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
      });

      expect(el.querySelector(".recap-journal")).not.toBeNull();
      expect(el.textContent).not.toContain(note);
    } finally {
      unmount();
    }
  });

  it("blurs a focused field on Escape instead of closing the studio", async () => {
    const { el, unmount } = await renderStudio({ initialTab: "plan" });
    try {
      await act(async () => void el.querySelector<HTMLButtonElement>(".plan-ask")!.click());
      const box = el.querySelector<HTMLTextAreaElement>(".plan-chat textarea")!;
      box.focus();
      expect(document.activeElement).toBe(box);
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      });
      expect(document.activeElement).not.toBe(box);
      expect(invokeMock).not.toHaveBeenCalledWith("close_weekly_studio", undefined);
    } finally {
      unmount();
    }
  });

  it("keeps your unsaved plan while you look at Recap", async () => {
    const { el, unmount } = await renderStudio({ initialTab: "plan" });
    try {
      const add = el.querySelector<HTMLInputElement>('[aria-label="New task"]')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(add, "Call the bank");
        add.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => void add.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
      expect(el.querySelector("[data-card]")?.textContent).toContain("Call the bank");
      await switchTab(el, "Recap");
      await switchTab(el, "Plan");
      expect(el.querySelector("[data-card]")?.textContent).toContain("Call the bank");
    } finally {
      unmount();
    }
  });
});
