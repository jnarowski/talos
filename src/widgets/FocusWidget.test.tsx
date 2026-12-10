// @vitest-environment happy-dom
import { invoke } from "@tauri-apps/api/core";
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FocusLogContext } from "../sdk/focusLog";
import { focusWidget } from "./FocusWidget";
import { type FocusRecord, startSession } from "./focus";
import { completeHabits, dayKey, logFocusSession } from "./habitherd";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => {}) }));
const listeners = vi.hoisted(() => new Map<string, (e: { payload: unknown }) => void>());
vi.mock("@tauri-apps/api/event", () => ({
  emit: vi.fn(),
  listen: vi.fn(async (name: string, handler: (e: { payload: unknown }) => void) => {
    listeners.set(name, handler);
    return () => {};
  }),
}));
vi.mock("./habitherd", async (orig) => ({ ...(await orig<object>()), completeHabits: vi.fn(async () => {}), logFocusSession: vi.fn(async () => {}) }));

const MIN = 60_000;
const today = () => dayKey(new Date());
let root: Root;

async function render(config: Record<string, unknown> = {}, sessions: FocusRecord[] = []) {
  const el = document.createElement("div");
  const setConfig = vi.fn();
  const add = vi.fn();
  const Widget = focusWidget.component;
  root = createRoot(el);
  await act(async () =>
    root.render(
      <FocusLogContext.Provider value={{ sessions, add }}>
        <Widget config={config} setConfig={setConfig} setAttention={vi.fn()} setTitle={vi.fn()} />
      </FocusLogContext.Provider>,
    ),
  );
  await act(async () => void (await new Promise((r) => setTimeout(r, 5))));
  return { el, setConfig, add };
}

const button = (el: Element, label: string) => [...el.querySelectorAll("button")].find((b) => b.textContent === label)!;
const click = (b: Element) => act(async () => void b.dispatchEvent(new MouseEvent("click", { bubbles: true })));
/** The id this widget registered, as Rust would send it back. */
const owner = () => vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "focus_widget_ready").slice(-1)[0][1] as { id: string };
const menu = (action: string, extra: object = {}, to = owner().id) =>
  act(async () => listeners.get("focus-command")!({ payload: { owner: to, action, minutes: null, ...extra } }));
const ended = () => ({ id: "s1", startedAt: Date.now() - 26 * MIN, durationMs: 25 * MIN, endsAt: Date.now() - 1000, remainingMs: 25 * MIN });
const record = (minutes: number): FocusRecord => ({ id: String(minutes), date: today(), startedAt: 0, completedAt: 1, durationMs: minutes * MIN });

describe("FocusWidget", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(completeHabits).mockResolvedValue();
  });
  afterEach(() => act(async () => root.unmount()));

  it("offers presets and shows the day's sessions", async () => {
    const { el } = await render({ apps: ["Slack"] }, [record(25), record(45)]);
    for (const label of ["15m", "25m", "45m", "60m"]) expect(button(el, label)).toBeDefined();
    expect(el.textContent).toContain("Closes Slack");
    expect(el.textContent).toContain("Today1h 10m2 sessions");
    expect(el.textContent).toContain("This week1h 10m2 sessions");
  });

  it("starts from a preset in one click", async () => {
    const { el, setConfig } = await render();
    await click(button(el, "45m"));
    const patch = setConfig.mock.calls[0][0];
    expect(patch.minutes).toBe(45);
    expect(patch.session.durationMs).toBe(45 * MIN);
  });

  it("starts a custom duration", async () => {
    const { el, setConfig } = await render({ minutes: 10 });
    await click(button(el, "Start"));
    expect(setConfig.mock.calls[0][0].session.durationMs).toBe(10 * MIN);
  });

  it("closes apps for the running session", async () => {
    const session = startSession(25, Date.now());
    const { el } = await render({ session, apps: ["Slack"], message: "Back to it" });
    expect(invoke).toHaveBeenCalledWith("focus_start", { apps: ["Slack"], message: "Back to it", endsAtMs: session.endsAt, remainingMs: session.remainingMs });
    expect(el.textContent).toContain("Back to it");
    expect(button(el, "Pause")).toBeDefined();
  });

  it("tells the menu bar it's available, until it unmounts", async () => {
    await render();
    const { id } = owner();
    expect(invoke).toHaveBeenCalledWith("focus_widget_ready", { id, ready: true });
    await act(async () => root.unmount());
    expect(invoke).toHaveBeenCalledWith("focus_widget_ready", { id, ready: false });
    await render();
  });

  it("starts from the menu", async () => {
    const { setConfig } = await render();
    await menu("start", { minutes: 45 });
    expect(setConfig.mock.calls[0][0].session.durationMs).toBe(45 * MIN);
  });

  it("pauses, resumes and ends from the menu", async () => {
    const running = await render({ session: startSession(25, Date.now()) });
    await menu("pause");
    expect(running.setConfig.mock.calls[0][0].session.endsAt).toBeNull();
    await act(async () => root.unmount());

    const paused = await render({ session: { durationMs: 25 * MIN, endsAt: null, remainingMs: 10 * MIN } });
    await menu("resume");
    expect(paused.setConfig.mock.calls[0][0].session.endsAt).toBeGreaterThan(Date.now());
    await menu("end");
    expect(paused.setConfig).toHaveBeenLastCalledWith({ session: null });
  });

  it("ignores menu actions meant for another widget or that don't apply", async () => {
    const { setConfig } = await render({ session: startSession(25, Date.now()) });
    await menu("pause", {}, "someone-else");
    await menu("start", { minutes: 15 });
    await menu("resume");
    expect(setConfig).not.toHaveBeenCalled();
  });

  it("empties the ring as time runs down", async () => {
    const offset = async (left: number) => {
      const { el } = await render({ session: { durationMs: 20 * MIN, endsAt: null, remainingMs: left } });
      const value = el.querySelector(".focus-mode-ring-left")!.getAttribute("stroke-dashoffset");
      await act(async () => root.unmount());
      return Number(value);
    };
    expect(await offset(20 * MIN)).toBe(0);
    expect(await offset(5 * MIN)).toBe(0.75);
    await render();
  });

  it("pauses, keeping the apps closed without an end time", async () => {
    const session = startSession(25, Date.now());
    const { el, setConfig } = await render({ session });
    await click(button(el, "Pause"));
    expect(setConfig.mock.calls[0][0].session.endsAt).toBeNull();

    await act(async () => root.unmount());
    vi.clearAllMocks();
    const paused = await render({ session: { ...session, endsAt: null, remainingMs: 20 * MIN }, apps: ["Slack"] });
    expect(invoke).toHaveBeenCalledWith("focus_start", expect.objectContaining({ endsAtMs: null }));
    expect(paused.el.textContent).toContain("20:00");
    await click(button(paused.el, "Resume"));
    expect(paused.setConfig.mock.calls[0][0].session.endsAt).toBeGreaterThan(Date.now() + 19 * MIN);
  });

  it("shows today's total during a session and the week before one", async () => {
    const running = await render({ session: startSession(25, Date.now()) }, [record(30)]);
    expect(running.el.textContent).toContain("1 session · 30m today");
    await act(async () => root.unmount());

    const { el } = await render({}, [record(30)]);
    expect(el.textContent).toContain("This week30m1 session");
    expect(el.querySelector(".focus-mode-chart")).not.toBeNull();
  });

  it("ending early logs nothing", async () => {
    const { el, setConfig, add } = await render({ session: startSession(25, Date.now()), habitIds: ["h1"] });
    await click(button(el, "End"));
    expect(setConfig).toHaveBeenCalledWith({ session: null });
    expect(add).not.toHaveBeenCalled();
    expect(completeHabits).not.toHaveBeenCalled();
  });

  it("completes habits and counts the session when time is up", async () => {
    const session = ended();
    const { setConfig, add } = await render({ session, habitIds: ["h1"] });
    expect(completeHabits).toHaveBeenCalledTimes(1);
    expect(completeHabits).toHaveBeenCalledWith(["h1"], today());
    expect(add).toHaveBeenCalledWith({ id: "s1", date: today(), startedAt: session.startedAt, completedAt: session.endsAt, durationMs: 25 * MIN });
    expect(setConfig).toHaveBeenCalledWith({ session: null });
  });

  it("logs the session to HabitHerd before completing habits", async () => {
    await render({ session: ended(), logSession: true, habitIds: ["h1"] });
    expect(logFocusSession).toHaveBeenCalledWith(25 * MIN);
    expect(vi.mocked(logFocusSession).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(completeHabits).mock.invocationCallOrder[0]);
  });

  it("doesn't log the session unless asked", async () => {
    await render({ session: ended() });
    expect(logFocusSession).not.toHaveBeenCalled();
  });

  it("doesn't log the session twice on a retry", async () => {
    vi.mocked(completeHabits).mockRejectedValueOnce(new Error("HTTP 500"));
    const { el } = await render({ session: ended(), logSession: true, habitIds: ["h1"] });
    await click(button(el, "Retry"));
    await act(async () => void (await new Promise((r) => setTimeout(r, 5))));
    expect(logFocusSession).toHaveBeenCalledTimes(1);
    expect(completeHabits).toHaveBeenCalledTimes(2);
  });

  it("retries logging that failed", async () => {
    vi.mocked(logFocusSession).mockRejectedValueOnce(new Error("HTTP 500"));
    const { el, setConfig } = await render({ session: ended(), logSession: true });
    expect(el.textContent).toContain("Couldn't update HabitHerd");
    expect(setConfig).not.toHaveBeenCalled();
    await click(button(el, "Retry"));
    await act(async () => void (await new Promise((r) => setTimeout(r, 5))));
    expect(logFocusSession).toHaveBeenCalledTimes(2);
    expect(setConfig).toHaveBeenCalledWith(expect.objectContaining({ session: null }));
  });

  it("offers a retry when HabitHerd can't be reached", async () => {
    vi.mocked(completeHabits).mockRejectedValueOnce(new Error("HTTP 500"));
    const { el, setConfig } = await render({ session: ended(), habitIds: ["h1"] });
    expect(el.textContent).toContain("HTTP 500");
    expect(setConfig).not.toHaveBeenCalled();
    await click(button(el, "Retry"));
    await act(async () => void (await new Promise((r) => setTimeout(r, 5))));
    expect(setConfig).toHaveBeenCalledWith(expect.objectContaining({ session: null }));
  });

  it("can skip logging and still count the session", async () => {
    vi.mocked(completeHabits).mockRejectedValueOnce(new Error("HTTP 500"));
    const { el, add } = await render({ session: ended(), habitIds: ["h1"] });
    await click(button(el, "Skip"));
    expect(add).toHaveBeenCalledTimes(1);
  });
});
