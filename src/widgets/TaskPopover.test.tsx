// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import { TaskPopover } from "./TaskList";
import { dismissPending } from "./pendingTasks";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ emit: vi.fn(), listen: vi.fn(async () => () => {}) }));

vi.mock("./pendingTasks", async (load) => ({ ...(await load<typeof import("./pendingTasks")>()), dismissPending: vi.fn(async () => {}) }));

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

  it("offers a suggestion's own actions, and tells the widget after one", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd) => (cmd === "assistant_read" ? null : undefined));
    const suggested = { ...task, labels: ["suggested", "deep-work"] };
    const pending = { id: task.id, content: task.content, meeting: "Board", labels: suggested.labels, task: suggested };
    const el = document.createElement("div");
    const close = vi.fn();
    await act(async () => {
      createRoot(el).render(<TaskPopover data={{ task: suggested, colors: {}, pending }} close={close} />);
    });
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    expect([...el.querySelectorAll(".assistant-action")].map((b) => b.textContent)).toEqual(["Add", "Already done", "Dismiss"]);
    expect(el.textContent).toContain("deep-work");
    expect(el.textContent).not.toContain("suggested");
    await act(async () => el.querySelectorAll<HTMLElement>(".assistant-action")[2].click());
    expect(dismissPending).toHaveBeenCalledWith(pending);
    expect(emit).toHaveBeenCalledWith("tasks-changed");
    expect(close).toHaveBeenCalledOnce();
  });
});
