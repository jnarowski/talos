// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import weekFixture from "../widgets/fixtures/week.json";
import WeeklyStudioApp from "./WeeklyStudioApp";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let weekResponse: { content: string; mtime: number } | null | Error = null;
const invokeMock = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
  if (cmd === "read_config_file" && args?.name === "week.json") {
    if (weekResponse instanceof Error) throw weekResponse;
    return weekResponse;
  }
  if (cmd === "http_request") {
    return { status: 200, body: JSON.stringify({ results: [], items: [] }) };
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
  localStorage.clear();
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
  it("loads week.json, renders Recap only, and hides Plan mode even when ?view=plan is set", async () => {
    window.history.replaceState(null, "", "?view=plan");
    const { el, unmount } = await renderStudio();
    try {
      expect(el.querySelector("h1")?.textContent).toBe("Weekly Recap");
      expect(el.textContent).toContain(weekFixture.period.label);
      expect(el.textContent).toContain(weekFixture.recap.headline);
      expect(el.querySelector('[role="tab"]')).toBeNull();
      expect(el.querySelector(".plan-screen")).toBeNull();
    } finally {
      unmount();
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

  it("toggles Personal Context visibility in Recap", async () => {
    const { el, unmount } = await renderStudio();
    try {
      const note = weekFixture.personal.shifts[0].text;
      const hide = [...el.querySelectorAll<HTMLButtonElement>(".recap-journal button")].find((b) => b.textContent === "Hide")!;
      expect(el.textContent).toContain(note);
      await act(async () => void hide.click());
      expect(el.textContent).not.toContain(note);
      const show = [...el.querySelectorAll<HTMLButtonElement>(".recap-journal button")].find((b) => b.textContent === "Show")!;
      await act(async () => void show.click());
      expect(el.textContent).toContain(note);
    } finally {
      unmount();
    }
  });
});
