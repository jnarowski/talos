// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import feedFixture from "./fixtures/feed.json";
import focusFixture from "./fixtures/quarterly-focus.json";
import { themeWidget } from "./ThemeWidget";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const moment = { ...feedFixture.goals[0].activity[0], theme: true, text: "Kept the no-project Sunday." };
const files: Record<string, unknown> = {
  "quarterly-focus.json": { ...focusFixture, theme: { ...focusFixture.theme, summary: "Staying when every instinct says escape.\n\nReps, not revelations." } },
  "feed.json": { ...feedFixture, themeMoments: [moment] },
};
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string, args: { name: string }) =>
    cmd === "read_config_file" ? (args.name in files ? { content: JSON.stringify(files[args.name]), mtime: 1 } : null) : undefined,
  ),
}));
vi.mock("../sdk/visibility", () => ({ useCanvasVisible: () => true }));

describe("ThemeWidget", () => {
  it("shows the theme and its summary, and lists theme moments when expanded", async () => {
    const el = document.createElement("div");
    const Widget = themeWidget.component;
    await act(async () => createRoot(el).render(<Widget config={{}} setConfig={vi.fn()} setAttention={vi.fn()} setTitle={vi.fn()} />));
    await act(async () => void (await new Promise((r) => setTimeout(r, 20))));

    expect(el.querySelector(".focus-theme")?.textContent).toBe(focusFixture.theme.title);
    expect(el.querySelectorAll(".theme-summary")).toHaveLength(2);
    expect(el.querySelector(".theme-moment")).toBeNull();
    await act(async () => void el.querySelector<HTMLButtonElement>(".theme-moments button")!.click());
    expect(el.querySelector(".theme-moment")?.textContent).toContain("Kept the no-project Sunday.");
  });

  it("explains the empty state when there's no plan yet", async () => {
    delete files["quarterly-focus.json"];
    const el = document.createElement("div");
    const Widget = themeWidget.component;
    await act(async () => createRoot(el).render(<Widget config={{}} setConfig={vi.fn()} setAttention={vi.fn()} setTitle={vi.fn()} />));
    await act(async () => void (await new Promise((r) => setTimeout(r, 20))));
    expect(el.querySelector(".theme-empty")?.textContent).toContain("No theme yet");
  });
});
