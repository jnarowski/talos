// @vitest-environment happy-dom
import { invoke } from "@tauri-apps/api/core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { feedWidget } from "./FeedWidget";
import { WidgetFrame } from "./WidgetFrame";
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

  it("renders segmented milestone ring, owner-set health label, effort sparkline, and graceful fallback", async () => {
    const today = new Date();
    const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    const customFeed = {
      ...feedFixture,
      date: todayIso,
      goals: [
        {
          ...goal,
          progress: 40, // ignored in favor of deterministic milestones
          milestones: { done: 2, total: 5 },
          effortByWeek: [
            { week: "2026-10-05", count: 2 },
            { week: "2026-10-12", count: 0 },
            { week: "2026-10-19", count: 4 },
          ],
          projects: [
            {
              ...goal.projects[0],
              linear: [{ ...goal.projects[0].linear[0], health: "atRisk", lastUpdate: todayIso }],
            },
          ],
          activity: [{ ...goal.activity[0], date: todayIso }],
        },
        {
          ...feedFixture.goals[1],
          milestones: null,
          successMet: null,
          effortByWeek: undefined,
          projects: [{ ...feedFixture.goals[1].projects[0], health: "onTrack", lastUpdate: todayIso, linear: [] }],
          activity: [{ ...feedFixture.goals[1].activity[0], date: todayIso }],
        },
      ],
    };
    vi.mocked(invoke).mockImplementation(async (cmd) => (cmd === "read_config_file" ? { content: JSON.stringify(customFeed), mtime: 1 } : undefined));
    const setAttention = vi.fn();
    const el = await mount(<Widget config={{}} setConfig={vi.fn()} setAttention={setAttention} setTitle={vi.fn()} />);

    const [first, second] = el.querySelectorAll(".feed-goal");
    // Segmented milestone ring shows 2/5 (never %)
    expect(first.querySelector(".feed-milestone-ring")?.textContent).toBe("2/5");
    expect(first.textContent).not.toContain("40%");
    expect(first.querySelector(".feed-goal-health")?.textContent).toBe("At risk");
    expect(first.querySelector(".feed-sparkline")).not.toBeNull();

    // Goal without milestones gracefully falls back without rendering a % ring
    expect(second.querySelector(".feed-milestone-ring")).toBeNull();
    expect(second.querySelector(".feed-goal-health")?.textContent).toBe("On track");
    expect(second.querySelector(".feed-sparkline")).toBeNull();

    // Fresh feed.date reports ok attention and no stale badge
    expect(setAttention).toHaveBeenLastCalledWith("ok");
    expect(el.querySelector(".feed-stale")).toBeNull();
  });

  it("warns via setAttention and shows stale badge when feed.date is more than 24h old", async () => {
    const staleFeed = { ...feedFixture, date: "2025-01-10" };
    vi.mocked(invoke).mockImplementation(async (cmd) => (cmd === "read_config_file" ? { content: JSON.stringify(staleFeed), mtime: 1 } : undefined));
    const setAttention = vi.fn();
    const el = await mount(<Widget config={{}} setConfig={vi.fn()} setAttention={setAttention} setTitle={vi.fn()} />);

    expect(setAttention).toHaveBeenLastCalledWith("warn", expect.stringContaining("Pulse stale"));
    expect(el.querySelector(".feed-stale")?.textContent).toContain("Stale");
  });

  it("never renders estimated % in ProjectsTable and shows verified issue ratios when present", async () => {
    // Legacy fixture has project.progress: 25 without verified issues -> must NOT render "%".
    const legacyPanel = await mount(<Panel data={{ instance: "x", goal, read: [], theme: null }} close={vi.fn()} />);
    expect(legacyPanel.querySelector(".feed-projects")?.textContent).not.toContain("%");

    // With verified issue counts, renders done/total under Issues header.
    const verifiedGoal = {
      ...goal,
      projects: goal.projects.map((p, i) => (i === 0 ? { ...p, issues: { done: 4, total: 10 } } : p)),
    };
    const verifiedPanel = await mount(<Panel data={{ instance: "x", goal: verifiedGoal, read: [], theme: null }} close={vi.fn()} />);
    const tableText = verifiedPanel.querySelector(".feed-projects")?.textContent ?? "";
    expect(tableText).toContain("Issues");
    expect(tableText).toContain("4/10");
    expect(tableText).not.toContain("%");
  });

  it("settles without render loops when mounted inside WidgetFrame for fresh, stale, and unavailable feeds", async () => {
    const mountInFrame = async () => {
      const el = document.createElement("div");
      const root = createRoot(el);
      await act(async () =>
        root.render(
          <WidgetFrame
            def={{ id: "feed-1", type: "feed", title: "Pulse", config: {} }}
            box={{ x: 0, y: 0, w: 380, h: 420 }}
            onDrag={vi.fn()}
            setConfig={vi.fn()}
            onRename={vi.fn()}
            onDelete={vi.fn()}
            pinned={false}
            onTogglePinned={vi.fn()}
            spaceScoped={false}
            onToggleSpace={vi.fn()}
            onToggleTitle={vi.fn()}
            profiles={[]}
            onSetProfileVisible={vi.fn()}
            onFillColumn={vi.fn()}
            editing={false}
          />,
        ),
      );
      await flush();
      return { el, root };
    };

    const today = new Date();
    const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;

    // 1. Fresh feed
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockImplementation(async (cmd) =>
      cmd === "read_config_file" ? { content: JSON.stringify({ ...feedFixture, date: todayIso }), mtime: 1 } : undefined,
    );
    const fresh = await mountInFrame();
    const freshAtt = vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "report_attention");
    expect(freshAtt.length).toBeLessThanOrEqual(2);
    expect(freshAtt[freshAtt.length - 1][1]).toEqual(expect.objectContaining({ level: "ok" }));
    expect(vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "js_log")).toHaveLength(0);
    act(() => fresh.root.unmount());

    // 2. Stale feed (>24h)
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockImplementation(async (cmd) =>
      cmd === "read_config_file" ? { content: JSON.stringify({ ...feedFixture, date: "2025-01-10" }), mtime: 1 } : undefined,
    );
    const stale = await mountInFrame();
    const staleAtt = vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "report_attention");
    expect(staleAtt.length).toBeLessThanOrEqual(3);
    expect(staleAtt[staleAtt.length - 1][1]).toEqual(expect.objectContaining({ level: "warn", message: expect.stringContaining("Pulse stale") }));
    expect(vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "js_log")).toHaveLength(0);
    act(() => stale.root.unmount());

    // 3. Unavailable feed (read error)
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockImplementation(async (cmd) => {
      if (cmd === "read_config_file") throw new Error("disk error");
      return undefined;
    });
    const failed = await mountInFrame();
    const failAtt = vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "report_attention");
    expect(failAtt.length).toBeLessThanOrEqual(3);
    expect(failAtt[failAtt.length - 1][1]).toEqual(expect.objectContaining({ level: "warn", message: "Pulse unavailable" }));
    expect(vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "js_log")).toHaveLength(0);
    act(() => failed.root.unmount());
  });
});
