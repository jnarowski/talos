// @vitest-environment happy-dom
import { invoke } from "@tauri-apps/api/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { feedWidget } from "./FeedWidget";
import feedFixture from "./fixtures/feed.json";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// A tiny in-process event bus standing in for Tauri events, so the popover and widget talk as in the app.
const bus = vi.hoisted(() => {
  const handlers = new Map<string, Set<(p: unknown) => void>>();
  return {
    handlers,
    subscribe: (event: string, h: (p: unknown) => void) => {
      handlers.set(event, (handlers.get(event) ?? new Set()).add(h));
      return () => handlers.get(event)!.delete(h);
    },
    emit: async (event: string, payload: unknown) => handlers.get(event)?.forEach((h) => h(payload)),
  };
});
const popover = vi.hoisted(() => ({ openKey: null as string | null, open: vi.fn(), close: vi.fn() }));

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ emit: bus.emit }));
vi.mock("../sdk/events", () => ({ subscribe: bus.subscribe }));
vi.mock("../sdk/visibility", () => ({ useCanvasVisible: () => true }));
vi.mock("../sdk/popover", () => ({ usePopover: () => popover }));

const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 10))));
const click = (el: Element) => act(async () => void el.dispatchEvent(new MouseEvent("click", { bubbles: true })));

async function mount(node: React.ReactNode) {
  const el = document.createElement("div");
  await act(async () => createRoot(el).render(node));
  await flush();
  return el;
}

const goal = feedFixture.goals[0];
const allIds = feedFixture.goals.flatMap((g) => g.activity.map((a) => a.id));
// Everything read except the goal's newest day.
const newest = goal.activity.filter((a) => a.date === goal.activity[0].date);
const readIds = allIds.filter((id) => !newest.some((a) => a.id === id));

beforeEach(() => {
  bus.handlers.clear();
  popover.open.mockReset();
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockImplementation(async (cmd) => (cmd === "read_config_file" ? { content: JSON.stringify(feedFixture), mtime: 1 } : undefined));
});

describe("FeedWidget", () => {
  const Widget = feedWidget.component;
  const Panel = feedWidget.popover!;

  it("shows each goal's newest unread item and how many are new, and opens its panel", async () => {
    const el = await mount(<Widget config={{ readIds }} setConfig={vi.fn()} setAttention={vi.fn()} setTitle={vi.fn()} />);
    expect(el.querySelector(".feed-count")?.textContent).toBe(`${newest.length} new`);
    const row = el.querySelectorAll(".feed-goal")[0];
    expect(row.querySelector(".feed-headline")?.textContent).toBe(newest[0].text);
    expect(row.querySelector(".feed-new")?.textContent).toBe(`${newest.length} new`);
    expect(el.querySelectorAll(".feed-new")).toHaveLength(1);

    await click(row);
    expect(popover.open).toHaveBeenCalledWith(goal.goalId, row, expect.objectContaining({ goal: expect.objectContaining({ goalId: goal.goalId }) }));
  });

  it("explains the empty state before the first pulse run", async () => {
    vi.mocked(invoke).mockImplementation(async () => null);
    const el = await mount(<Widget config={{}} setConfig={vi.fn()} setAttention={vi.fn()} setTitle={vi.fn()} />);
    expect(el.querySelector(".feed-empty")?.textContent).toContain("No pulse yet");
  });

  it("says when the quarter has no goals yet", async () => {
    const empty = { ...feedFixture, goals: [] };
    vi.mocked(invoke).mockImplementation(async (cmd) => (cmd === "read_config_file" ? { content: JSON.stringify(empty), mtime: 1 } : undefined));
    const el = await mount(<Widget config={{}} setConfig={vi.fn()} setAttention={vi.fn()} setTitle={vi.fn()} />);
    expect(el.querySelector(".feed-no-goals")).not.toBeNull();
  });

  it("says all caught up and shows summaries when everything is read", async () => {
    const el = await mount(<Widget config={{ readIds: allIds }} setConfig={vi.fn()} setAttention={vi.fn()} setTitle={vi.fn()} />);
    expect(el.querySelector(".feed-quiet")?.textContent).toBe("All caught up");
    expect(el.querySelector(".feed-new")).toBeNull();
    // With nothing new, a row reads the first sentence of its goal's summary.
    expect(el.querySelector(".feed-headline")?.textContent).toBe(goal.summary.split(/(?<=\.)\s/)[0]);
  });

  it("Mark read in the panel clears that week and saves it through the widget", async () => {
    const setConfig = vi.fn();
    const widget = await mount(<Widget config={{ readIds }} setConfig={setConfig} setAttention={vi.fn()} setTitle={vi.fn()} />);
    await click(widget.querySelectorAll(".feed-goal")[0]);
    const data = popover.open.mock.calls[0][2];
    const panel = await mount(<Panel data={data} close={vi.fn()} />);

    const today = panel.querySelectorAll(".feed-week")[0];
    expect(today.querySelectorAll(".feed-unread")).toHaveLength(newest.length);
    await click(today.querySelector(".feed-mark-week")!);
    expect(today.querySelectorAll(".feed-unread")).toHaveLength(0);
    expect(today.querySelector(".feed-mark-week")).toBeNull();
    expect(setConfig).toHaveBeenCalledWith({ readIds: expect.arrayContaining(allIds) });
  });

  it("opens a row's link", async () => {
    const panel = await mount(<Panel data={{ instance: "x", goal, read: [] }} close={vi.fn()} />);
    const linked = goal.activity.find((a) => a.url)!;
    const row = [...panel.querySelectorAll("button.feed-activity")].find((b) => b.textContent?.includes(linked.text))!;
    await click(row);
    expect(invoke).toHaveBeenCalledWith("open_external", { url: linked.url });
  });

  it("collapses an umbrella to a rolled-up row and expands it to its Linear projects", async () => {
    const panel = await mount(<Panel data={{ instance: "x", goal, read: [] }} close={vi.fn()} />);
    expect(panel.querySelectorAll(".feed-linear")).toHaveLength(0);
    const umbrella = panel.querySelector(".feed-project")!;
    expect(umbrella.querySelector(".feed-rollup")?.textContent).toMatch(/flagged/);
    await click(umbrella.querySelector(".feed-expand")!);
    const subs = [...panel.querySelectorAll(".feed-linear")];
    expect(subs).toHaveLength(goal.projects[0].linear.length);
    const posh = subs.find((r) => r.textContent?.includes("(Payments)"))!;
    expect(posh.textContent).toMatch(/No update \d+d/);
    expect(subs.some((r) => r.textContent?.includes("Passed Nov 20"))).toBe(true);
  });

  it("leads a week with its theme moments under the theme's name", async () => {
    const [first, ...rest] = goal.activity;
    const themed = { ...goal, activity: [{ ...rest[0], theme: true }, first, ...rest.slice(1)] };
    const panel = await mount(<Panel data={{ instance: "x", goal: themed, read: [], theme: "Steady Hands" }} close={vi.fn()} />);
    const group = panel.querySelector(".feed-week .feed-project-group")!;
    expect(group.querySelector(".feed-theme")?.textContent).toBe("Steady Hands");
    expect(group.textContent).toContain(rest[0].text);
    const project = goal.projects.find((p) => p.projectId === rest[0].projectId)?.label;
    if (project && goal.projects.length > 1) expect(group.querySelector(".feed-footer")?.textContent).toContain(project);
  });

  it("marks a row read when it's clicked", async () => {
    const panel = await mount(<Panel data={{ instance: "x", goal, read: [] }} close={vi.fn()} />);
    const linked = goal.activity.find((a) => a.url)!;
    const row = [...panel.querySelectorAll("button.feed-activity")].find((b) => b.textContent?.includes(linked.text))!;
    expect(row.querySelector(".feed-unread")).not.toBeNull();
    await click(row);
    expect(row.querySelector(".feed-unread")).toBeNull();
  });
});
