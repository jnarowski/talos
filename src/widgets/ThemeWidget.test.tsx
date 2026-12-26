// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FreshnessContext } from "../sdk/useSource";
import feedFixture from "./fixtures/feed.json";
import focusFixture from "./fixtures/quarterly-focus.json";
import weekFixture from "./fixtures/week.json";
import { themeWidget } from "./ThemeWidget";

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

async function renderTheme(report = vi.fn()) {
  const el = document.createElement("div");
  const Widget = themeWidget.component;
  await act(async () =>
    createRoot(el).render(
      <FreshnessContext.Provider value={report}>
        <Widget config={{}} setConfig={vi.fn()} setAttention={vi.fn()} setTitle={vi.fn()} />
      </FreshnessContext.Provider>,
    ),
  );
  await act(async () => void (await new Promise((r) => setTimeout(r, 20))));
  return el;
}

describe("ThemeWidget", () => {
  it("shows the theme and its summary, and lists theme moments when expanded", async () => {
    const el = await renderTheme();

    expect(el.querySelector(".focus-theme")?.textContent).toBe(focusFixture.theme.title);
    expect(el.querySelectorAll(".theme-summary")).toHaveLength(2);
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
    const el = await renderTheme();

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

  it("shows a quiet 1-line weekly practice footer from week.plan.practice without reporting freshness", async () => {
    files["week.json"] = weekFixture;
    const report = vi.fn();
    const el = await renderTheme(report);

    const footer = el.querySelector(".theme-practice");
    expect(footer).not.toBeNull();
    expect(footer?.textContent).toContain("This week's practice");
    expect(footer?.textContent).toContain(weekFixture.plan.practice);
    // Only quarterly-focus reports freshness (initial null + resolved timestamp); secondary sources stay silent.
    expect(report).toHaveBeenCalledTimes(2);
    expect(report.mock.calls.every(([f]) => f.error === null)).toBe(true);
  });

  it("falls back to week.recap.practice when week.plan.practice is absent and hides when neither exists", async () => {
    files["week.json"] = {
      ...weekFixture,
      plan: { ...weekFixture.plan, practice: null },
      recap: { ...weekFixture.recap, practice: "End every day with a two-minute shutdown note." },
    };
    const elRecap = await renderTheme();
    expect(elRecap.querySelector(".theme-practice")?.textContent).toContain("End every day with a two-minute shutdown note.");

    files["week.json"] = {
      ...weekFixture,
      plan: { ...weekFixture.plan, practice: "" },
      recap: { ...weekFixture.recap, practice: null },
    };
    const elEmpty = await renderTheme();
    expect(elEmpty.querySelector(".theme-practice")).toBeNull();

    delete files["week.json"];
    const elMissing = await renderTheme();
    expect(elMissing.querySelector(".theme-practice")).toBeNull();

    files["week.json"] = { ...weekFixture, plan: { ...weekFixture.plan, practice: 42 } };
    const elMalformed = await renderTheme();
    expect(elMalformed.querySelector(".theme-practice")).toBeNull();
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
