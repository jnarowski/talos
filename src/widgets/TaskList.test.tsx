// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { PendingTasks, TaskPanel, useTaskActions } from "./TaskList";
import { type PendingTask, approvePending } from "./pendingTasks";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** What the assistant reports; tests change it and emit `assistant-changed`. */
let threads: { id: string; status: string }[] = [];
const handlers: Record<string, Set<(e: { payload: null }) => void>> = {};
const open = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string) => (cmd === "assistant_threads" ? { threads, folder: "/w", folder_exists: true, claude_found: true } : undefined)),
}));
vi.mock("@tauri-apps/api/event", () => ({
  emit: vi.fn(),
  listen: vi.fn(async (name: string, fn: (e: { payload: null }) => void) => {
    (handlers[name] ??= new Set()).add(fn);
    return () => handlers[name].delete(fn);
  }),
}));
vi.mock("../sdk/popover", () => ({ usePopover: () => ({ openKey: null, open, close: vi.fn() }) }));
vi.mock("./pendingTasks", () => ({ approvePending: vi.fn(), dismissPending: vi.fn(), donePending: vi.fn() }));

const task = { id: "s1", content: "Send forecast", priority: 1, due: null, labels: ["Suggested"] };
const suggestion: PendingTask = { id: "s1", content: "Send forecast", meeting: "Board", labels: ["Suggested"], task };
const refresh = vi.fn();
/** Commands sent to Rust, apart from asking after chats. */
const sent = () => vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd !== "assistant_threads");
const pending = [suggestion];

function Harness() {
  const actions = useTaskActions(null, pending, refresh);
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

beforeEach(() => {
  vi.mocked(invoke).mockClear();
  refresh.mockClear();
  threads = [];
});

const changed = (name: string) => act(async () => handlers[name].forEach((fn) => fn({ payload: null })));

describe("asking Claude", () => {
  it("opens a suggestion's chat from its row, with the suggestion so it can be marked done", async () => {
    const el = await render();
    await act(async () => el.querySelector<HTMLElement>(".todoist-pending-action.deny")!.click());
    expect(open).not.toHaveBeenCalled();
    const again = await render();
    await act(async () => again.querySelector<HTMLElement>(".todoist-task")!.click());
    expect(open).toHaveBeenCalledWith("s1", expect.anything(), { task, colors: {}, pending: suggestion });
  });

  it("shows the chat's status and looks for changed tasks once Claude finishes", async () => {
    threads = [{ id: "task-s1", status: "working" }];
    const el = await render();
    expect(el.querySelector(".assistant-status")?.getAttribute("data-status")).toBe("working");
    expect(refresh).not.toHaveBeenCalled();
    threads = [{ id: "task-s1", status: "replied" }];
    await changed("assistant-changed");
    expect(el.querySelector(".assistant-status")?.getAttribute("data-status")).toBe("replied");
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("refreshes when a popover says it changed a task", async () => {
    await render();
    await changed("tasks-changed");
    expect(refresh).toHaveBeenCalled();
  });

  it("shows non-Suggested labels on pending rows and passes colors to the popover", async () => {
    const labels = ["Suggested", "Delegated", "People - Joao"];
    const delegatedTask = { ...task, labels };
    const delegatedSuggestion: PendingTask = { ...suggestion, labels, task: delegatedTask };
    const colors = { Delegated: "#ff9933", "People - Joao": "#4073ff" };
    open.mockClear();

    function DelegatedHarness() {
      const actions = useTaskActions(null, [delegatedSuggestion], refresh);
      return (
        <TaskPanel actions={actions}>
          <PendingTasks actions={actions} colors={colors} hidden={false} onToggle={() => {}} />
        </TaskPanel>
      );
    }

    const el = document.createElement("div");
    await act(async () => createRoot(el).render(<DelegatedHarness />));
    const meta = el.querySelector(".todoist-meta");
    expect(meta?.textContent).toContain("Delegated");
    expect(meta?.textContent).toContain("People - Joao");
    expect(meta?.textContent).not.toContain("Suggested");
    await act(async () => el.querySelector<HTMLElement>(".todoist-task")!.click());
    expect(open).toHaveBeenCalledWith("s1", expect.anything(), { task: delegatedTask, colors, pending: delegatedSuggestion });
  });
});

describe("handing off to Todoist", () => {
  it("the pencil adds the suggestion, then lowers Talos and opens the new task", async () => {
    vi.mocked(approvePending).mockImplementation(async (_, onCreated) => void (await onCreated?.("t1")));
    const el = await render();
    await act(async () => el.querySelector<HTMLElement>(".todoist-pending-action.edit")!.click());
    expect(approvePending).toHaveBeenCalledWith(suggestion, expect.any(Function));
    expect(sent()).toEqual([["lower"], ["open_external", { url: "todoist://task?id=t1" }]]);
  });

  it("the pencil opens nothing and shows the error when adding fails", async () => {
    vi.mocked(approvePending).mockRejectedValue(new Error("HTTP 500"));
    const el = await render();
    await act(async () => el.querySelector<HTMLElement>(".todoist-pending-action.edit")!.click());
    expect(sent()).toEqual([]);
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
