// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { TaskPopover } from "./TaskList";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ emit: vi.fn(), listen: vi.fn(async () => () => {}) }));

const task = { id: "t 1", content: "Write plan", priority: 4, due: { date: "2020-01-01" }, labels: ["deep-work"], description: "Outline first" };

describe("TaskPopover", () => {
  it("shows the task's details and opens it in Todoist", async () => {
    vi.mocked(invoke).mockResolvedValue(undefined);
    const el = document.createElement("div");
    const close = vi.fn();
    await act(async () => {
      createRoot(el).render(<TaskPopover data={{ task, colors: { "deep-work": "#4073ff" } }} close={close} />);
    });
    expect(el.textContent).toContain("Write plan");
    expect(el.textContent).toContain("Priority 1");
    expect(el.textContent).toContain("deep-work");
    expect(el.textContent).toContain("Outline first");
    await act(async () => el.querySelector("button")!.click());
    expect(invoke).toHaveBeenCalledWith("open_external", { url: "todoist://task?id=t%201" });
    expect(close).toHaveBeenCalledOnce();
  });
});
