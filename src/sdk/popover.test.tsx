// @vitest-environment happy-dom
import { emit } from "@tauri-apps/api/event";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { type PopoverRequest, usePopover, useShownPopover } from "./popover";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const handlers = vi.hoisted(() => new Map<string, (payload: unknown) => void>());
vi.mock("@tauri-apps/api/event", () => ({ emit: vi.fn() }));
vi.mock("./events", () => ({
  subscribe: (event: string, handler: (payload: unknown) => void) => {
    handlers.set(event, handler);
    return () => handlers.delete(event);
  },
}));

const rect = { x: 0, y: 0, w: 1, h: 1 };
const request: PopoverRequest = { owner: "w1", key: "k", display: "d1", type: "t", data: null, frame: rect, anchor: rect };

describe("useShownPopover", () => {
  it("closes the shown popover when the dashboard is lowered", async () => {
    let shown: PopoverRequest | null = null;
    function Host() {
      [shown] = useShownPopover("d1", true);
      return null;
    }
    await act(async () => createRoot(document.createElement("div")).render(<Host />));

    await act(async () => handlers.get("popover")!(request));
    expect(shown).toEqual(request);

    await act(async () => handlers.get("raised")!(true));
    expect(shown).toEqual(request);

    await act(async () => handlers.get("raised")!(false));
    expect(shown).toBeNull();
    expect(emit).toHaveBeenCalledWith("popover-close", "w1");
  });
});

describe("usePopover", () => {
  // The host keys the popover's content by owner and key, so a new item starts with fresh state.
  it("sends which item it opened for", async () => {
    let popover: ReturnType<typeof usePopover> | null = null;
    function Widget() {
      popover = usePopover("t");
      return null;
    }
    await act(async () => createRoot(document.createElement("div")).render(<Widget />));
    act(() => popover!.open("task-7", document.createElement("button"), null));
    expect(emit).toHaveBeenCalledWith("popover", expect.objectContaining({ key: "task-7" }));
  });
});
