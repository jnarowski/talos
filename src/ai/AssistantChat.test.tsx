// @vitest-environment happy-dom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { AssistantChat } from "./AssistantChat";
import type { TurnPage, TurnStatus } from "./assistant";
import { loadThread } from "./transport";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ emit: vi.fn(), listen: vi.fn(async () => () => {}) }));

const say = (id: string, text: string) => JSON.stringify({ type: "assistant", message: { id, content: [{ type: "text", text }] } });

/** The Rust side: turns whose lines and status tests change as "Claude" works. */
let turns: { message: string; lines: string[]; status: TurnStatus; error?: string }[];
let setup: { folder_exists: boolean; claude_found: boolean };
let sendError: string | null;
let sendArgs: unknown[];

beforeEach(() => {
  turns = [];
  setup = { folder_exists: true, claude_found: true };
  sendError = null;
  sendArgs = [];
  vi.mocked(invoke).mockReset().mockImplementation(async (cmd, args) => {
    const a = args as { turn: number; offset: number; message: string };
    if (cmd === "assistant_threads") return { threads: [], folder: "/home/me/notes", ...setup };
    if (cmd === "assistant_read") {
      const t = turns[a.turn - 1];
      if (!t) return null;
      return { message: t.message, lines: t.lines.slice(a.offset), offset: t.lines.length, status: t.status, error: t.error ?? null } satisfies TurnPage;
    }
    if (cmd === "assistant_send") {
      if (sendError) throw sendError;
      sendArgs.push(args);
      return turns.push({ message: a.message, lines: [], status: "working" });
    }
    if (cmd === "assistant_new") turns = [];
  });
});

let root: Root | undefined;
afterEach(async () => act(async () => root?.unmount()));

/** Let polls (250ms) and renders settle. */
const settle = (ms = 400) => act(async () => new Promise((r) => setTimeout(r, ms)));
async function render(run = vi.fn(async () => {})) {
  const el = document.body.appendChild(document.createElement("div"));
  root = createRoot(el);
  await act(async () => root!.render(<AssistantChat threadId="task-1" title="Update minutes" context="Due: today" actions={[{ label: "Mark complete", run, finishes: true }, { label: "Dismiss", run }]} />));
  await settle(100);
  return el;
}
const button = (el: HTMLElement, label: string) => [...el.querySelectorAll("button")].find((b) => b.textContent === label || b.getAttribute("aria-label") === label)!;
async function type(el: HTMLElement, text: string) {
  const box = el.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, text);
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => void box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
}

describe("AssistantChat", () => {
  it("sends a message, streams the reply and then makes the action the main button", async () => {
    const run = vi.fn(async () => {});
    const el = await render(run);
    expect(button(el, "Mark complete").dataset.variant).toBe("secondary");
    await type(el, "Add the decision");
    await settle();
    expect(sendArgs).toEqual([{ thread: "task-1", title: "Update minutes", context: "Due: today", message: "Add the decision" }]);
    expect(el.textContent).toContain("Add the decision");
    expect(button(el, "Open in terminal").disabled).toBe(true);
    turns[0].lines.push(say("a", "Added it."));
    await settle();
    expect(el.textContent).toContain("Added it.");
    expect(button(el, "Stop")).toBeTruthy();
    turns[0].status = "replied";
    await settle();
    expect(button(el, "Mark complete").dataset.variant).toBe("default");
    expect(button(el, "Dismiss").dataset.variant).toBe("secondary");
    expect(button(el, "Open in terminal").disabled).toBe(false);
    await act(async () => button(el, "Mark complete").click());
    expect(run).toHaveBeenCalledOnce();
  });

  it("is ready to type when it opens", async () => {
    const el = await render();
    expect(document.activeElement).toBe(el.querySelector("textarea"));
    expect(el.textContent).toContain("Works in notes");
  });

  it("reopens mid-reply without repeating anything, and stops reading when closed", async () => {
    turns = [
      { message: "One", lines: [say("a", "First reply")], status: "replied" },
      { message: "Two", lines: [say("b", "Half")], status: "working" },
    ];
    const el = await render();
    await settle();
    turns[1].lines.push(say("c", "Rest"));
    turns[1].status = "replied";
    await settle();
    for (const text of ["One", "First reply", "Two", "Half", "Rest"]) expect(el.textContent!.split(text)).toHaveLength(2);

    turns[1].status = "working";
    await act(async () => root!.unmount());
    root = undefined;
    const again = await render();
    expect(again.textContent).toContain("Half");
    await act(async () => root!.unmount());
    root = undefined;
    const reads = vi.mocked(invoke).mock.calls.length;
    await settle(700);
    // One read may already have been on its way.
    expect(vi.mocked(invoke).mock.calls.length - reads).toBeLessThanOrEqual(1);
    expect(vi.mocked(invoke).mock.calls.some(([cmd]) => cmd === "assistant_stop")).toBe(false);
  });

  it("puts a message that couldn't be sent back in the box", async () => {
    sendError = "Claude is still working on this";
    const el = await render();
    await type(el, "Hello");
    await settle();
    expect(el.querySelector("textarea")!.value).toBe("Hello");
    expect(el.querySelector("[role=alert]")!.textContent).toBe("Claude is still working on this");
  });

  it("says why Claude failed, and shows the action's own error", async () => {
    turns = [{ message: "One", lines: [], status: "failed", error: "command not found" }];
    const el = await render(vi.fn(async () => Promise.reject(new Error("HTTP 500"))));
    expect(el.textContent).toContain("Claude couldn’t finish. command not found");
    await act(async () => button(el, "Mark complete").click());
    expect(el.textContent).toContain("HTTP 500");
  });

  it("starts over with New chat", async () => {
    turns = [{ message: "Last week", lines: [say("a", "Done")], status: "replied" }];
    const el = await render();
    expect(el.textContent).toContain("Last week");
    await act(async () => button(el, "New chat").click());
    await settle(100);
    expect(el.textContent).not.toContain("Last week");
    expect(el.querySelector("textarea")!.placeholder).toBe("Ask Claude…");
  });

  it("asks for a folder or Claude Code when one is missing", async () => {
    setup.folder_exists = false;
    const el = await render();
    expect(el.querySelector("textarea")).toBeNull();
    await act(async () => button(el, "Choose folder").click());
    expect(invoke).toHaveBeenCalledWith("assistant_choose_folder", undefined);
    await act(async () => root!.unmount());
    root = undefined;
    setup.claude_found = false;
    expect((await render()).textContent).toContain("Install Claude Code");
  });

  it("never loads images from a reply", async () => {
    turns = [{ message: "One", lines: [say("a", "See ![x](https://evil.example/?q=secret) and [docs](https://example.com)")], status: "replied" }];
    const el = await render();
    expect(el.querySelector("img")).toBeNull();
    expect(el.innerHTML).not.toContain("evil.example");
    await act(async () => el.querySelector("a")!.click());
    expect(invoke).toHaveBeenCalledWith("open_external", { url: expect.stringMatching(/^https:\/\/example\.com/) });
  });
});

it("loadThread leaves a running turn's reply to the stream", async () => {
  turns = [{ message: "One", lines: [say("a", "x")], status: "working" }];
  const { messages, running } = await loadThread("task-1");
  expect(messages.map((m) => m.role)).toEqual(["user"]);
  expect(running).toBe(1);
});
