// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { habitHerdWidget } from "./HabitHerdWidget";
import { dayKey, fetchGrid, fetchHabits, type Habit, sendAction, type Teammate } from "./habitherd";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const open = vi.hoisted(() => vi.fn());

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ emit: vi.fn(), listen: vi.fn(async () => () => {}) }));
vi.mock("../sdk/popover", () => ({ usePopover: () => ({ openKey: null, open, close: vi.fn() }) }));
vi.mock("../sdk/visibility", () => ({ useCanvasVisible: () => true }));
vi.mock("./habitherd", async (orig) => ({ ...(await orig<object>()), fetchHabits: vi.fn(), fetchGrid: vi.fn(), sendAction: vi.fn() }));

const today = dayKey(new Date());
const habit = (over: Partial<Habit> = {}): Habit => ({
  id: "h1",
  name: "Run",
  icon: "brain",
  color: "blue",
  currentStreak: 4,
  trackingMode: "BOOLEAN",
  dailyTarget: null,
  scheduleType: "DAILY",
  scheduleDays: [],
  scheduleTimesPerWeek: null,
  completionCounts: {},
  completionNotes: {},
  ...over,
});

const flush = () => act(async () => void (await new Promise((r) => setTimeout(r, 10))));

async function render(config: Record<string, unknown> = {}) {
  const el = document.createElement("div");
  const setConfig = vi.fn();
  const setAttention = vi.fn();
  const Widget = habitHerdWidget.component;
  await act(async () => {
    createRoot(el).render(<Widget config={config} setConfig={setConfig} setAttention={setAttention} setTitle={vi.fn()} />);
  });
  await flush();
  return { el, setConfig, setAttention };
}

const click = (el: Element) => act(async () => void el.dispatchEvent(new MouseEvent("click", { bubbles: true })));

let teammates: Teammate[] = [];
let herds: { value: string; label: string }[] = [];

describe("HabitHerdWidget", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    teammates = [];
    herds = [];
    vi.mocked(fetchGrid).mockImplementation(async (from, to) => ({ mine: await fetchHabits(from, to), teammates, herds, herd: herds[0]?.value ?? null }));
    vi.mocked(sendAction).mockResolvedValue();
  });

  it("shows today's due habits and progress", async () => {
    const notDue = habit({ id: "h2", name: "Rest", scheduleType: "SPECIFIC_DAYS", scheduleDays: [] });
    vi.mocked(fetchHabits).mockResolvedValue([habit({ completionCounts: { [today]: 1 } }), habit({ id: "h3", name: "Read" }), notDue]);
    const { el } = await render();
    expect(el.textContent).toContain("1 of 2 done");
    expect(el.textContent).toContain("Run");
    expect(el.textContent).toContain("4w");
    expect(el.textContent).not.toContain("Rest");
  });

  it("shows each habit's level and shades its cells to match", async () => {
    const counts: Record<string, number> = { [today]: 1 };
    const now = new Date();
    for (const weeks of [1, 2]) counts[dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - weeks * 7))] = 1;
    vi.mocked(fetchHabits).mockResolvedValue([habit({ scheduleType: "X_PER_WEEK", scheduleTimesPerWeek: 1, completionCounts: counts })]);
    const { el } = await render();
    expect(el.textContent).toContain("Lvl 3");
    expect(el.querySelector(".habit-icon.dark svg")).not.toBeNull();
    expect(el.querySelector<HTMLElement>(".habit-cell")!.style.getPropertyValue("--habit")).toBe("#2563eb");
  });

  it("completes an empty day in one click, before the server answers", async () => {
    vi.mocked(fetchHabits).mockResolvedValue([habit()]);
    const { el } = await render();
    await click(el.querySelector(".habit-cell")!);
    expect(sendAction).toHaveBeenCalledWith("h1", today, "toggle");
    expect(el.querySelector(".habit-cell.done")).not.toBeNull();
  });

  it("increments count habits instead of toggling", async () => {
    vi.mocked(fetchHabits).mockResolvedValue([habit({ trackingMode: "COUNT", dailyTarget: 3, completionCounts: { [today]: 1 } })]);
    const { el } = await render();
    expect(el.textContent).toContain("1/3");
    await click(el.querySelector(".habit-add")!);
    expect(sendAction).toHaveBeenCalledWith("h1", today, "increment");
    expect(el.textContent).toContain("2/3");
  });

  it("opens the details of a completed day", async () => {
    const done = habit({ completionCounts: { [today]: 1 } });
    vi.mocked(fetchHabits).mockResolvedValue([done]);
    const { el } = await render();
    await click(el.querySelector(".habit-cell")!);
    expect(sendAction).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledWith(`h1:${today}`, expect.anything(), { habit: done, date: today });
  });

  it("undoes the change and explains when the server refuses it", async () => {
    vi.mocked(fetchHabits).mockResolvedValue([habit()]);
    vi.mocked(sendAction).mockRejectedValue(new Error("HTTP 401"));
    const { el } = await render();
    await click(el.querySelector(".habit-cell")!);
    await flush();
    expect(el.querySelector(".habit-cell.done")).toBeNull();
    expect(el.textContent).toContain("HTTP 401");
  });

  it("shows the week with goal progress and no future clicks", async () => {
    vi.mocked(fetchHabits).mockResolvedValue([habit({ scheduleType: "X_PER_WEEK", scheduleTimesPerWeek: 1, completionCounts: { [today]: 1 } })]);
    const { el } = await render({ view: "week" });
    expect(el.querySelectorAll(".habit-grid-row .habit-cell")).toHaveLength(7);
    expect(el.textContent).toContain("1/1");
    expect(el.textContent).toContain("1 of 1 goals met");
    const future = (7 - ((new Date().getDay() + 6) % 7)) - 1;
    expect(el.querySelectorAll(".habit-cell:disabled")).toHaveLength(future);
  });

  it("shows every day of the month", async () => {
    vi.mocked(fetchHabits).mockResolvedValue([habit()]);
    const { el } = await render({ view: "month" });
    const now = new Date();
    expect(el.querySelectorAll(".habit-cell")).toHaveLength(new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate());
  });

  it("switches views from the widget", async () => {
    vi.mocked(fetchHabits).mockResolvedValue([]);
    const { el, setConfig } = await render();
    // Radix tabs activate on mousedown (and keyboard), not click.
    const week = [...el.querySelectorAll("button")].find((b) => b.textContent === "Week")!;
    await act(async () => void week.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
    expect(setConfig).toHaveBeenCalledWith({ view: "week" });
  });

  it("surfaces a failed load", async () => {
    vi.mocked(fetchHabits).mockRejectedValue(new Error("HTTP 401: Unauthorized"));
    const { el, setAttention } = await render();
    expect(el.textContent).toContain("HTTP 401");
    expect(setAttention).toHaveBeenCalledWith("warn", "HabitHerd check failed");
  });

  it("shows teammates' habits below mine, read-only", async () => {
    vi.mocked(fetchHabits).mockResolvedValue([habit()]);
    teammates = [
      { userId: "u2", name: "Sam Lee", image: null, habits: [habit({ id: "t1", name: "Stretch", completionCounts: { [today]: 1 } }), habit({ id: "t2", name: "Journal" })] },
      { userId: "u3", name: "Ana", image: null, habits: [] },
    ];
    const { el } = await render({ herd: "h1" });
    expect(fetchGrid).toHaveBeenCalledWith(expect.any(String), expect.any(String), "h1");
    const [sam, ana] = el.querySelectorAll(".habit-mate");
    expect(sam.textContent).toContain("Sam Lee");
    expect(sam.textContent).toContain("1 of 2 done");
    expect(sam.textContent).toContain("Stretch");
    expect(ana.textContent).toContain("No shared habits");
    const cell = sam.querySelector(".habit-cell.readonly")!;
    expect(cell.tagName).toBe("SPAN");
    await click(cell);
    expect(sendAction).not.toHaveBeenCalled();
    expect(el.querySelectorAll("button.habit-cell")).toHaveLength(1);
  });

  it("switches herds when there's more than one", async () => {
    vi.mocked(fetchHabits).mockResolvedValue([habit()]);
    const { el, setConfig } = await render();
    expect(el.querySelector(".habit-herds")).toBeNull();
    herds = [{ value: "h1", label: "Work" }, { value: "h2", label: "Home" }];
    const again = await render();
    const pills = [...again.el.querySelectorAll(".habit-herd")];
    expect(pills.map((p) => p.textContent)).toEqual(["Work", "Home"]);
    expect(pills[0].getAttribute("aria-pressed")).toBe("true");
    await click(pills[1]);
    expect(again.setConfig).toHaveBeenCalledWith({ herd: "h2" });
    expect(setConfig).not.toHaveBeenCalled();
  });

  it("shows teammates' weekly goals in the week view", async () => {
    vi.mocked(fetchHabits).mockResolvedValue([habit()]);
    teammates = [{ userId: "u2", name: "Sam", image: null, habits: [habit({ id: "t1", scheduleType: "X_PER_WEEK", scheduleTimesPerWeek: 1, completionCounts: { [today]: 1 } })] }];
    const { el } = await render({ view: "week" });
    expect(el.querySelector(".habit-mate-progress")!.textContent).toBe("1 of 1 goals met");
    expect(el.querySelectorAll(".habit-grid-head")).toHaveLength(1);
  });
});
describe("completion popover", () => {
  const Popover = habitHerdWidget.popover!;
  const date = today;

  async function renderPopover(over: Partial<Habit> = {}) {
    const el = document.createElement("div");
    const close = vi.fn();
    const root = createRoot(el);
    const data = { habit: habit({ completionCounts: { [date]: 1 }, ...over }), date };
    await act(async () => root.render(<Popover data={data} close={close} />));
    return { el, close, root };
  }

  async function type(el: Element, value: string) {
    const area = el.querySelector("textarea")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(area, value);
      area.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(sendAction).mockResolvedValue();
  });

  it("saves a changed note when it closes", async () => {
    const { el, root } = await renderPopover();
    await type(el, "Felt good");
    await act(async () => root.unmount());
    expect(sendAction).toHaveBeenCalledWith("h1", date, "update-note", "Felt good");
  });

  it("leaves an unchanged note alone", async () => {
    const { root } = await renderPopover({ completionNotes: { [date]: "Same" } });
    await act(async () => root.unmount());
    expect(sendAction).not.toHaveBeenCalled();
  });

  it("clears the day without saving the note", async () => {
    const { el, close, root } = await renderPopover();
    await type(el, "Never mind");
    await click(el.querySelector(".habit-clear")!);
    await flush();
    await act(async () => root.unmount());
    expect(sendAction).toHaveBeenCalledTimes(1);
    expect(sendAction).toHaveBeenCalledWith("h1", date, "clear", undefined);
    expect(close).toHaveBeenCalled();
  });

  it("closes when a count reaches zero", async () => {
    const { el, close } = await renderPopover({ trackingMode: "COUNT", dailyTarget: 2 });
    await click(el.querySelector('[title="Remove one"]')!);
    await flush();
    expect(sendAction).toHaveBeenCalledWith("h1", date, "decrement", undefined);
    expect(close).toHaveBeenCalled();
  });
});
