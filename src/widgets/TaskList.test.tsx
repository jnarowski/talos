// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { PendingTasks, TaskPanel, useTaskActions } from "./TaskList";
import { type PendingTask, approvePending } from "./pendingTasks";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => {}) }));
vi.mock("../sdk/popover", () => ({ usePopover: () => ({ openKey: null, open: vi.fn(), close: vi.fn() }) }));
vi.mock("./pendingTasks", () => ({ approvePending: vi.fn(), dismissPending: vi.fn(), donePending: vi.fn() }));

const suggestion: PendingTask = { id: "s1", content: "Send forecast", meeting: "Board", labels: ["suggested"] };
const pending = [suggestion];

function Harness() {
  const actions = useTaskActions(null, pending, () => {});
  return (
    <TaskPanel actions={actions}>
      <PendingTasks actions={actions} hidden={false} onToggle={() => {}} />
    </TaskPanel>
  );
}

async function render() {
  const el = document.createElement("div");
  await act(async () => createRoot(el).render(<Harness />));
  return el;
}

beforeEach(() => void vi.mocked(invoke).mockClear());

describe("handing off to Todoist", () => {
  it("the pencil adds the suggestion, then lowers Talos and opens the new task", async () => {
    vi.mocked(approvePending).mockResolvedValue("t1");
    const el = await render();
    await act(async () => el.querySelector<HTMLElement>(".todoist-pending-action.edit")!.click());
    expect(approvePending).toHaveBeenCalledWith(suggestion);
    expect(vi.mocked(invoke).mock.calls).toEqual([["lower"], ["open_external", { url: "todoist://task?id=t1" }]]);
  });

  it("the pencil opens nothing and shows the error when adding fails", async () => {
    vi.mocked(approvePending).mockRejectedValue(new Error("HTTP 500"));
    const el = await render();
    await act(async () => el.querySelector<HTMLElement>(".todoist-pending-action.edit")!.click());
    expect(invoke).not.toHaveBeenCalled();
    expect(el.textContent).toContain("HTTP 500");
  });

  it("the add box passes its text to Todoist's Quick Add", async () => {
    const el = await render();
    const input = el.querySelector<HTMLInputElement>(".todoist-add")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "call Sam & Jo #Work");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => el.querySelector<HTMLElement>(".todoist-add-open")!.click());
    expect(invoke).toHaveBeenLastCalledWith("open_external", { url: "todoist://openquickadd?content=call%20Sam%20%26%20Jo%20%23Work" });
    expect(input.value).toBe("");
  });
});
