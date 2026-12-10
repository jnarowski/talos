import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const listeners: { handler: (e: { payload: unknown }) => void; unlisten: ReturnType<typeof vi.fn> }[] = [];
let resolveListen: (() => void)[] = [];

vi.mock("@tauri-apps/api/event", () => ({
  listen: (_event: string, handler: (e: { payload: unknown }) => void) =>
    new Promise((resolve) => {
      const unlisten = vi.fn(() => Promise.resolve());
      listeners.push({ handler, unlisten });
      resolveListen.push(() => resolve(unlisten));
    }),
}));

const { subscribe } = await import("./events");
const flush = () => new Promise((r) => setTimeout(r, 0));

describe("subscribe", () => {
  beforeEach(() => {
    listeners.length = 0;
    resolveListen = [];
  });
  afterEach(() => vi.useRealTimers());

  it("delivers payloads until disposed, then unlistens", async () => {
    const got: unknown[] = [];
    const dispose = subscribe<number>("e", (p) => got.push(p));
    resolveListen[0]();
    await flush();
    listeners[0].handler({ payload: 1 });
    dispose();
    listeners[0].handler({ payload: 2 }); // late event after cleanup is ignored
    await flush();
    expect(got).toEqual([1]);
    expect(listeners[0].unlisten).toHaveBeenCalledTimes(1);
  });

  it("unlistens when disposed before listen() resolves", async () => {
    const dispose = subscribe("e", () => {});
    dispose();
    resolveListen[0]();
    await flush();
    expect(listeners[0].unlisten).toHaveBeenCalledTimes(1);
  });

  it("retries an unlisten that throws because Tauri hasn't registered the listener yet", async () => {
    vi.useFakeTimers();
    const dispose = subscribe("e", () => {});
    resolveListen[0]();
    await vi.advanceTimersByTimeAsync(0);
    listeners[0].unlisten.mockRejectedValueOnce(new TypeError("listeners[eventId].handlerId"));
    dispose();
    await vi.advanceTimersByTimeAsync(0);
    expect(listeners[0].unlisten).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(50);
    expect(listeners[0].unlisten).toHaveBeenCalledTimes(2);
  });
});
