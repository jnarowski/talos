// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { agendaWidget } from "./AgendaWidget";
import { fetchEvents } from "./calendar";
import { fetchTasks } from "./todoist";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ emit: vi.fn(), listen: vi.fn(async () => () => {}) }));
const open = vi.hoisted(() => vi.fn());
vi.mock("../sdk/popover", () => ({ usePopover: () => ({ openKey: null, open, close: vi.fn() }) }));
vi.mock("../sdk/visibility", () => ({ useCanvasVisible: () => true }));
vi.mock("./pendingTasks", async (orig) => ({ ...(await orig<object>()), loadPending: async () => [] }));
const prepFile = vi.hoisted(() => ({ current: null as unknown }));
vi.mock("./meetingPrep", async (orig) => ({ ...(await orig<object>()), loadPrep: async () => prepFile.current }));
vi.mock("./calendar", async (orig) => ({ ...(await orig<object>()), fetchEvents: vi.fn() }));
vi.mock("./todoist", async (orig) => ({ ...(await orig<object>()), fetchTasks: vi.fn(), fetchLabelColors: async () => ({}) }));

const start = Date.now() + 3_600_000;
const event = { id: "e1", title: "Board sync", start, end: start + 3_600_000, allDay: false, calendar: "Work", color: "", optional: false };

async function render(config = {}, setConfig = vi.fn()) {
  const el = document.createElement("div");
  const setAttention = vi.fn();
  const Widget = agendaWidget.component;
  await act(async () => {
    createRoot(el).render(<Widget config={config} setConfig={setConfig} setAttention={setAttention} setTitle={vi.fn()} />);
  });
  // useSource schedules its first fetch from an effect, so wait after the render commits.
  await act(async () => {
    await new Promise((r) => setTimeout(r, 10));
  });
  return { el, setAttention };
}

describe("AgendaWidget", () => {
  it("shows events and tasks in one list", async () => {
    vi.mocked(fetchEvents).mockResolvedValue([event]);
    const today = new Date(start).toLocaleDateString("en-CA");
    vi.mocked(fetchTasks).mockResolvedValue([{ id: "t1", content: "Write plan", priority: 1, due: { date: today } }] as never);
    const { el } = await render();
    expect(el.textContent).toContain("Board sync");
    expect(el.textContent).toContain("Write plan");
  });

  it("shows task labels by name and opens task details on click", async () => {
    vi.mocked(fetchEvents).mockResolvedValue([]);
    const today = new Date(start).toLocaleDateString("en-CA");
    const task = { id: "t1", content: "Write plan", priority: 1, due: { date: today }, labels: ["deep-work"] };
    vi.mocked(fetchTasks).mockResolvedValue([task] as never);
    open.mockClear();
    const { el } = await render();
    expect(el.querySelector(".todoist-meta")?.textContent).toContain("deep-work");
    await act(async () => el.querySelector<HTMLElement>(".todoist-content")!.click());
    expect(open).toHaveBeenCalledWith("t1", expect.any(HTMLElement), { task, colors: {} });
    open.mockClear();
    await act(async () => el.querySelector<HTMLInputElement>(".todoist-check input")!.click());
    expect(open).not.toHaveBeenCalled();
  });

  it("hides optional events when asked", async () => {
    vi.mocked(fetchEvents).mockResolvedValue([event, { ...event, id: "e2", title: "Maybe lunch", optional: true }]);
    vi.mocked(fetchTasks).mockResolvedValue([]);
    expect((await render()).el.textContent).toContain("Maybe lunch");
    const { el } = await render({ hideOptional: true });
    expect(el.textContent).toContain("Board sync");
    expect(el.textContent).not.toContain("Maybe lunch");
  });

  it("shows ended events dimmed without stealing next highlight when showPast is on, and still opens their prep", async () => {
    const now = new Date();
    const pastStart = now.getTime() - 2 * 3_600_000;
    const pastEvent = { ...event, id: "e-past", title: "1-on-1 JP & Ben", start: pastStart, end: pastStart + 1_800_000 };
    prepFile.current = {
      date: now.toLocaleDateString("en-CA"),
      meetings: [{ title: "1-on-1 JP & Ben", start: new Date(pastStart).toISOString(), sections: [{ heading: "To check in on", items: ["x"] }], links: [] }],
    };
    vi.mocked(fetchEvents).mockResolvedValue([pastEvent, event]);
    vi.mocked(fetchTasks).mockResolvedValue([]);
    open.mockClear();

    const hidden = await render();
    expect(hidden.el.textContent).not.toContain("1-on-1 JP & Ben");
    expect(hidden.el.textContent).toContain("Board sync");

    const shown = await render({ showPast: true });
    prepFile.current = null;
    const rows = [...shown.el.querySelectorAll<HTMLElement>(".cal-event")];
    expect(rows.map((r) => r.textContent)).toEqual([expect.stringContaining("1-on-1 JP & Ben"), expect.stringContaining("Board sync")]);
    expect(rows[0].classList.contains("past")).toBe(true);
    expect(rows[0].classList.contains("next")).toBe(false);
    expect(rows[1].classList.contains("next")).toBe(true);
    await act(async () => rows[0].click());
    expect(open).toHaveBeenCalledWith("e-past", rows[0], expect.objectContaining({ prep: expect.objectContaining({ title: "1-on-1 JP & Ben" }) }));
  });

  it("fetches again from the refresh button", async () => {
    vi.mocked(fetchEvents).mockResolvedValue([event]);
    vi.mocked(fetchTasks).mockClear().mockResolvedValue([]);
    const { el } = await render();
    expect(fetchTasks).toHaveBeenCalledTimes(1);
    await act(async () => {
      el.querySelector<HTMLButtonElement>(".agenda-refresh")!.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(fetchTasks).toHaveBeenCalledTimes(2);
  });

  it("Escape in a day's add box closes it without reaching the window", async () => {
    vi.mocked(fetchEvents).mockResolvedValue([event]);
    vi.mocked(fetchTasks).mockResolvedValue([]);
    const { el } = await render();
    document.body.append(el);
    await act(async () => el.querySelector<HTMLButtonElement>(".todoist-day-add")!.click());
    const onWindow = vi.fn();
    window.addEventListener("keydown", onWindow);
    await act(async () => {
      el.querySelector(".todoist-day-input")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    window.removeEventListener("keydown", onWindow);
    expect(onWindow).not.toHaveBeenCalled();
    expect(el.querySelector(".todoist-day-input")).toBeNull();
  });

  it("switches range from the toggle", async () => {
    vi.mocked(fetchEvents).mockResolvedValue([]);
    vi.mocked(fetchTasks).mockResolvedValue([]);
    const setConfig = vi.fn();
    const { el } = await render({}, setConfig);
    const [today, week] = el.querySelectorAll<HTMLButtonElement>(".agenda-segmented button");
    expect(today.getAttribute("data-state")).toBe("active");
    // Radix tabs activate on mousedown (and keyboard), not click.
    await act(async () => void week.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
    expect(setConfig).toHaveBeenCalledWith({ range: "week" });
  });

  it("lists only the chosen kind, while still warning about overdue tasks", async () => {
    const today = new Date(start).toLocaleDateString("en-CA");
    vi.mocked(fetchEvents).mockResolvedValue([event]);
    vi.mocked(fetchTasks).mockResolvedValue([
      { id: "t1", content: "Write plan", priority: 1, due: { date: today } },
      { id: "t2", content: "Old task", priority: 1, due: { date: "2020-01-01" } },
    ] as never);
    const events = await render({ show: "events" });
    expect(events.el.textContent).toContain("Board sync");
    expect(events.el.textContent).not.toContain("Write plan");
    expect(events.setAttention).toHaveBeenLastCalledWith("warn", "1 overdue task");
    const tasks = await render({ show: "tasks" });
    expect(tasks.el.textContent).toContain("Write plan");
    expect(tasks.el.textContent).not.toContain("Board sync");
  });

  it("keeps showing events when Todoist fails", async () => {
    vi.mocked(fetchEvents).mockResolvedValue([event]);
    vi.mocked(fetchTasks).mockRejectedValue("no token");
    const { el, setAttention } = await render();
    expect(el.textContent).toContain("Board sync");
    expect(el.textContent).toContain("Todoist: no token");
    expect(setAttention).toHaveBeenLastCalledWith("warn", "Agenda partly unavailable");
  });

  it("marks events that have prep and passes it to the popover", async () => {
    const now = new Date();
    prepFile.current = {
      date: now.toLocaleDateString("en-CA"),
      meetings: [{ title: "Board sync", start: new Date(start).toISOString(), sections: [{ heading: "Know", items: ["x"] }], links: [] }],
    };
    vi.mocked(fetchEvents).mockResolvedValue([event, { ...event, id: "e2", title: "Lunch", start: start + 600_000 }]);
    vi.mocked(fetchTasks).mockResolvedValue([]);
    open.mockClear();
    const { el } = await render();
    prepFile.current = null;
    expect(el.querySelectorAll(".cal-prep")).toHaveLength(1);
    await act(async () => el.querySelector<HTMLElement>(".cal-event")!.click());
    expect(open).toHaveBeenCalledWith("e1", expect.any(HTMLElement), expect.objectContaining({ prep: expect.objectContaining({ title: "Board sync" }) }));
  });

  it("ticks its clock between polls so an upcoming event transitions to active", async () => {
    vi.useFakeTimers();
    try {
      const base = new Date(2026, 10, 20, 9, 59, 0).getTime();
      vi.setSystemTime(base);
      const soon = { id: "e-soon", title: "Standup", start: base + 60_000, end: base + 1_860_000, allDay: false, calendar: "Work", color: "", optional: false };
      vi.mocked(fetchEvents).mockClear().mockResolvedValue([soon]);
      vi.mocked(fetchTasks).mockClear().mockResolvedValue([]);

      const el = document.createElement("div");
      const Widget = agendaWidget.component;
      const root = createRoot(el);
      await act(async () => {
        root.render(<Widget config={{ intervalSec: 600 }} setConfig={vi.fn()} setAttention={vi.fn()} setTitle={vi.fn()} />);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10);
      });
      expect(fetchEvents).toHaveBeenCalledTimes(1);
      expect(el.querySelector(".cal-event.next")).not.toBeNull();
      expect(el.querySelector(".cal-event.now")).toBeNull();

      // Advance 90s (well below the 600s poll interval): clock ticks and event becomes active without re-polling.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(90_000);
      });
      expect(fetchEvents).toHaveBeenCalledTimes(1);
      expect(el.querySelector(".cal-event.now")).not.toBeNull();
      act(() => root.unmount());
    } finally {
      vi.useRealTimers();
    }
  });
});
