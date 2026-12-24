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
const invokeMock = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
  if (cmd === "read_config_file" && args?.name === "week.json") {
    if (weekResponse instanceof Error) throw weekResponse;
    return weekResponse;
  }
  if (cmd === "read_config_file" && args?.name === "quarterly-focus.json") {
    return focusResponse;
  }
  if (cmd === "write_config_file") {
    return 99;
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
});
