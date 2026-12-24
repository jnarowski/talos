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

beforeEach(() => {
  invokeMock.mockClear();
  weekResponse = { content: JSON.stringify(weekFixture), mtime: 1 };
  focusResponse = null;
});

async function renderStudio() {
  const el = document.createElement("div");
  document.body.appendChild(el);
  const root = createRoot(el);
  await act(async () => {
    root.render(<WeeklyStudioApp />);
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
});
