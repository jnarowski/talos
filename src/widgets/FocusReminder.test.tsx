// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FocusReminder } from "./FocusReminder";
import { QUOTES } from "./quotes";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const listeners = vi.hoisted(() => new Map<string, (e: { payload: unknown }) => void>());
const emit = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@tauri-apps/api/event", () => ({
  emit,
  listen: vi.fn(async (name: string, handler: (e: { payload: unknown }) => void) => {
    listeners.set(name, handler);
    return () => {};
  }),
}));

async function render() {
  const el = document.createElement("div");
  await act(async () => createRoot(el).render(<FocusReminder />));
  await act(async () => {});
  return el;
}

const remind = (payload: object) => act(async () => listeners.get("focus-reminder")!({ payload }));
const reminder = { apps: ["Slack"], message: "Back to it", at: 3000 };

describe("FocusReminder", () => {
  afterEach(() => void vi.useRealTimers());

  it("stays out of the way until an app is closed", async () => {
    expect((await render()).textContent).toBe("");
  });

  it("names the app with the reminder and a quote", async () => {
    const el = await render();
    await remind(reminder);
    expect(el.textContent).toContain("Slack closed");
    expect(el.textContent).toContain("Back to it");
    expect(el.textContent).toContain(QUOTES[3].text);
    expect(el.textContent).toContain(QUOTES[3].author);
  });

  it("lists apps closed together", async () => {
    const el = await render();
    await remind({ ...reminder, apps: ["Slack", "Discord", "Mail"] });
    expect(el.textContent).toContain("Slack, Discord, Mail closed");
  });

  it("closes on request, on every display", async () => {
    const el = await render();
    await remind(reminder);
    await act(async () => void el.querySelector("button")!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(el.textContent).toBe("");
    expect(emit).toHaveBeenCalledWith("focus-reminder-dismiss");
  });

  it("closes when another display's is dismissed", async () => {
    const el = await render();
    await remind(reminder);
    await act(async () => listeners.get("focus-reminder-dismiss")!({ payload: null }));
    expect(el.textContent).toBe("");
  });

  it("goes away on its own", async () => {
    const el = await render();
    vi.useFakeTimers();
    await remind(reminder);
    await act(async () => void vi.advanceTimersByTime(7999));
    expect(el.textContent).toContain("Slack closed");
    await act(async () => void vi.advanceTimersByTime(1));
    expect(el.textContent).toBe("");
  });
});
