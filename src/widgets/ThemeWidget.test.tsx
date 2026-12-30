// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FreshnessContext } from "../sdk/useSource";
import feedFixture from "./fixtures/feed.json";
import focusFixture from "./fixtures/quarterly-focus.json";
import { defaultGist, themeWidget } from "./ThemeWidget";
import type { Config } from "./types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const moment = { ...feedFixture.goals[0].activity[0], theme: true, text: "Kept the no-project Sunday." };
let files: Record<string, unknown> = {};

const invokeMock = vi.fn(async (cmd: string, args?: { name?: string }) =>
  cmd === "read_config_file" && args?.name ? (args.name in files ? { content: JSON.stringify(files[args.name]), mtime: 1 } : null) : undefined,
);

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: { name?: string }) => invokeMock(cmd, args),
}));
vi.mock("../sdk/visibility", () => ({ useCanvasVisible: () => true }));

beforeEach(() => {
  invokeMock.mockClear();
  files = {
    "quarterly-focus.json": { ...focusFixture, theme: { ...focusFixture.theme, summary: "Staying when every instinct says escape.\n\nReps, not revelations." } },
    "feed.json": { ...feedFixture, themeMoments: [moment] },
  };
});

async function renderTheme(config: Config = {}) {
  const el = document.createElement("div");
  const Widget = themeWidget.component;
  await act(async () =>
    createRoot(el).render(
      <FreshnessContext.Provider value={vi.fn()}>
        <Widget config={config} setConfig={vi.fn()} setAttention={vi.fn()} setTitle={vi.fn()} />
      </FreshnessContext.Provider>,
    ),
  );
  await act(async () => void (await new Promise((r) => setTimeout(r, 20))));
  return el;
}

describe("ThemeWidget", () => {
  it("shows only the theme and its gist by default, with a link to the full note", async () => {
    const el = await renderTheme();
    expect(el.querySelector(".theme-title")?.textContent).toBe(focusFixture.theme.title);
    expect(el.querySelector(".theme-gist")?.textContent).toBe("Staying when every instinct says escape.");
    expect(el.querySelector(".theme-moments")).toBeNull();
    await act(async () => void el.querySelector<HTMLButtonElement>(".theme-open")!.click());
    expect(invokeMock).toHaveBeenCalledWith("open_wikilink", { from: focusFixture.source, target: focusFixture.theme.note });
  });

  it("shows your own gist when you've written one", async () => {
    const el = await renderTheme({ gist: "Do it. Don't announce it." });
    expect(el.querySelector(".theme-gist")?.textContent).toBe("Do it. Don't announce it.");
  });

  it("drops the title from the default gist", () => {
    expect(defaultGist("Quiet Reps", "Quiet Reps means doing the thing instead of talking about it. When I don't, I do.")).toBe(
      "Doing the thing instead of talking about it.",
    );
    expect(defaultGist("X", "No full stop\n\nSecond")).toBe("No full stop");
    expect(defaultGist("X", null)).toBe("");
  });

  it("lists theme moments when they're turned on and expanded", async () => {
    const el = await renderTheme({ showProgress: true });

    expect(el.querySelector(".theme-year-goals")).toBeNull();
    expect(el.querySelector(".theme-moment")).toBeNull();
    await act(async () => void el.querySelector<HTMLButtonElement>(".theme-moments button")!.click());
    expect(el.querySelector(".theme-moment")?.textContent).toContain("Kept the no-project Sunday.");
  });

  it("renders a collapsible yearly goals list when yearGoals is present", async () => {
    files["quarterly-focus.json"] = {
      ...(files["quarterly-focus.json"] as Record<string, unknown>),
      yearGoals: [
        { id: "lead-project", title: "Lead a project end to end", success: "Shipped from proposal to launch.", done: true },
        { id: "fast-search", title: "Make search fast", success: "p95 under 200ms.", done: false },
      ],
    };
    const el = await renderTheme({ showProgress: true });

    const section = el.querySelector(".theme-year-goals")!;
    expect(section).not.toBeNull();
    expect(section.textContent).toContain("Yearly goals · 1/2");
    expect(el.querySelector(".theme-year-goal")).toBeNull();

    await act(async () => void section.querySelector<HTMLButtonElement>("button")!.click());
    const rows = el.querySelectorAll(".theme-year-goal");
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain("Lead a project end to end");
    expect(rows[1].textContent).toContain("p95 under 200ms.");
  });

  it("explains the empty state when there's no plan yet", async () => {
    delete files["quarterly-focus.json"];
    const el = await renderTheme();
    expect(el.querySelector(".theme-empty")?.textContent).toContain("No theme yet");
  });

  it("exposes a subtle Weekly Studio trigger button that opens the studio window", async () => {
    const el = await renderTheme();
    const trigger = el.querySelector<HTMLButtonElement>(".theme-open-studio");
    expect(trigger).not.toBeNull();
    expect(trigger?.textContent).toContain("Weekly Studio");

    await act(async () => void trigger!.click());
    expect(invokeMock).toHaveBeenCalledWith("open_weekly_studio", undefined);
  });
});
