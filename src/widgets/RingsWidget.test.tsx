// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { dayKey } from "./habitherd";
import { ringsWidget } from "./RingsWidget";
import { fetchActivity } from "./rings";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ emit: vi.fn(), listen: vi.fn(async () => () => {}) }));
vi.mock("../sdk/visibility", () => ({ useCanvasVisible: () => true }));
vi.mock("./rings", async (orig) => ({ ...(await orig<object>()), fetchActivity: vi.fn() }));

const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 10))));
const ago = (n: number) => {
  const d = new Date();
  return dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() - n));
};

async function render(config: Record<string, unknown> = {}) {
  const el = document.createElement("div");
  const setConfig = vi.fn();
  const setAttention = vi.fn();
  const Widget = ringsWidget.component;
  await act(async () => {
    createRoot(el).render(<Widget config={config} setConfig={setConfig} setAttention={setAttention} setTitle={vi.fn()} />);
  });
  await flush();
  return { el, setConfig, setAttention };
}

const click = (el: Element) => act(async () => void el.dispatchEvent(new MouseEvent("click", { bubbles: true })));

describe("RingsWidget", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(fetchActivity).mockResolvedValue([
      { date: ago(2), activeCalories: 100, exerciseMinutes: 5, steps: 1000 },
      { date: ago(1), activeCalories: 600, exerciseMinutes: 40, steps: 12000 },
      { date: ago(0), activeCalories: 250, exerciseMinutes: 30, steps: 4000 },
    ]);
  });

  it("counts Steps by default", async () => {
    const { el } = await render();
    expect(el.querySelector(".rings-verdict")?.textContent).toBe("6,000 steps to close Steps");
    expect(el.querySelector(".rings-summary")?.textContent).toContain("1d");
  });

  it("shows today's rings against the goals and the streak", async () => {
    const { el } = await render({ keyRing: "exercise" });
    expect(el.querySelectorAll(".ring-move")).toHaveLength(1);
    expect(el.textContent).toContain("250/500");
    expect(el.querySelector(".rings-verdict")?.textContent).toBe("Exercise closed");
    expect(el.querySelector(".rings-summary")?.textContent).toContain("2d");
  });

  it("uses goals from settings", async () => {
    const { el } = await render({ keyRing: "exercise", exerciseGoal: 35 });
    expect(el.querySelector(".rings-verdict")?.textContent).toBe("5 min to close Exercise");
    expect(el.querySelector(".rings-summary")?.textContent).toContain("1d");
  });

  it("shows a ring set per day in the week view", async () => {
    const { el } = await render({ view: "week" });
    expect(el.querySelectorAll(".rings-day")).toHaveLength(7);
    // Three rings, a dot per day so far this week.
    const past = el.querySelectorAll(".rings-day:not(.future)").length;
    expect(el.querySelectorAll(".rings-goal")).toHaveLength(3 * past);
    expect(el.querySelectorAll(".rings-goal.met").length).toBeGreaterThan(0);
    expect(el.querySelector(".rings-today")?.textContent).toBe("TodayMove250/500 kcalExercise30/30 minSteps4,000/10,000 steps");
    expect(el.querySelector(".rings-summary")?.textContent).not.toMatch(/closed/);
    expect(el.querySelector(".rings-today-col")).not.toBeNull();
  });

  it("shows the month as a calendar", async () => {
    const { el } = await render({ view: "month" });
    const now = new Date();
    expect(el.querySelectorAll(".rings-day")).toHaveLength(new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate());
    const stats = el.querySelector(".rings-month-stats")?.textContent;
    expect(stats).toMatch(/Move\d+\/\d+Exercise\d+\/\d+Steps\d+\/\d+/);
  });

  it("pages back a day at a time", async () => {
    const { el } = await render({ keyRing: "exercise" });
    expect(el.querySelector(".rings-period")?.textContent).toBe("Today");
    expect(el.querySelector<HTMLButtonElement>(".rings-next")?.disabled).toBe(true);
    await click(el.querySelector(".rings-prev")!);
    expect(el.querySelector(".rings-period")?.textContent).toBe("Yesterday");
    expect(el.querySelector(".rings-verdict")?.textContent).toBe("Exercise closed");
    await click(el.querySelector(".rings-prev")!);
    expect(el.querySelector(".rings-verdict")?.textContent).toBe("Exercise missed by 25 min");
    await click(el.querySelector(".rings-period")!);
    expect(el.querySelector(".rings-period")?.textContent).toBe("Today");
  });

  it("shows a picked day's stats on the bottom line", async () => {
    const { el } = await render({ view: "week" });
    const d = new Date();
    const title = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
    const find = () => [...el.querySelectorAll(".rings-pick")].find((b) => b.getAttribute("title") === title);
    if (!find()) await click(el.querySelector(".rings-prev")!); // Yesterday was last week.
    await click(find()!);
    expect(el.querySelector(".rings-shown")?.textContent).not.toBe("Today");
    expect(el.querySelector(".rings-today")?.textContent).toContain("600/500 kcal");
    await click(find()!);
    expect(el.querySelector(".rings-today")?.textContent ?? "").not.toContain("600/500 kcal");
  });

  it("pages back a week without today's line", async () => {
    const { el } = await render({ view: "week" });
    expect(el.querySelector(".rings-today")).not.toBeNull();
    await click(el.querySelector(".rings-prev")!);
    expect(el.querySelector(".rings-period")?.textContent).not.toBe("This week");
    expect(el.querySelector(".rings-today")).toBeNull();
    expect(el.querySelector(".rings-today-col")).toBeNull();
    await click(el.querySelectorAll(".rings-pick")[2]);
    expect(el.querySelector(".rings-today")).not.toBeNull();
  });

  it("fetches a month older than the recent history", async () => {
    const { el } = await render({ view: "month" });
    for (let i = 0; i < 4; i++) await click(el.querySelector(".rings-prev")!);
    await flush();
    const calls = vi.mocked(fetchActivity).mock.calls;
    const [from] = calls[calls.length - 1];
    const now = new Date();
    expect(dayKey(from)).toBe(dayKey(new Date(now.getFullYear(), now.getMonth() - 4, 1 - ((new Date(now.getFullYear(), now.getMonth() - 4, 1).getDay() + 6) % 7))));
    expect(el.querySelectorAll(".rings-day")).toHaveLength(new Date(now.getFullYear(), now.getMonth() - 3, 0).getDate());
  });

  it("warns when HabitHerd fails", async () => {
    vi.mocked(fetchActivity).mockRejectedValue(new Error("HTTP 401"));
    const { el, setAttention } = await render();
    expect(el.textContent).toContain("HTTP 401");
    expect(setAttention).toHaveBeenCalledWith("warn", "HabitHerd health check failed");
  });
});
