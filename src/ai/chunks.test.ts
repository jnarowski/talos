import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createChunkMapper } from "./chunks";
import { stepLabel } from "./steps";

/** A real `claude -p` turn, reduced to the fields the chat reads. */
const lines = readFileSync(new URL("./fixtures/turn.jsonl", import.meta.url), "utf8").trim().split("\n");
const run = (...objects: object[]) => {
  const m = createChunkMapper();
  return { chunks: objects.flatMap((o) => m.map(JSON.stringify(o))), failure: m.failure() };
};

describe("createChunkMapper", () => {
  it("maps a recorded turn to tools, their results and text, once each", () => {
    const m = createChunkMapper();
    const chunks = lines.flatMap(m.map);
    expect(chunks.map((c) => c.type)).toEqual([
      ...["tool-input-start", "tool-input-available", "tool-output-available"],
      ...["tool-input-start", "tool-input-available", "tool-output-available"],
      ...["text-start", "text-delta", "text-end"],
    ]);
    expect(chunks[7]).toEqual({ type: "text-delta", id: "msg_5-0", delta: "ok" });
    expect(m.failure()).toBeUndefined();
  });

  it("shows Claude Code's own messages, which aren't streamed, without repeating them as the error", () => {
    const { chunks, failure } = run(
      { type: "assistant", message: { id: "m", content: [{ type: "text", text: "Not logged in" }] } },
      { type: "result", is_error: true, result: "Not logged in" },
    );
    expect(chunks.map((c) => c.type)).toEqual(["text-start", "text-delta", "text-end"]);
    expect(failure).toBeUndefined();
    expect(run({ type: "result", is_error: true, result: "Overloaded" }).failure).toBe("Overloaded");
  });

  it("ignores subagents, unknown tools' results and lines it can't read", () => {
    const m = createChunkMapper();
    expect(m.map("zsh: something")).toEqual([]);
    const tool = { type: "tool_use", id: "t", name: "Read", input: {} };
    expect(m.map(JSON.stringify({ type: "assistant", parent_tool_use_id: "p", message: { content: [tool] } }))).toEqual([]);
    expect(m.map(JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t" }] } }))).toEqual([]);
  });

  it("keeps a failed tool's message", () => {
    const { chunks } = run(
      { type: "assistant", message: { id: "m", content: [{ type: "tool_use", id: "t", name: "Bash", input: {} }] } },
      { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t", is_error: true, content: "denied" }] } },
    );
    expect(chunks[1]).toMatchObject({ type: "tool-output-error", errorText: "denied" });
  });
});

describe("stepLabel", () => {
  it.each([
    ["Read", { file_path: "/vault/minutes.md" }, "Reading minutes.md"],
    ["Edit", { file_path: "/vault/minutes.md" }, "Editing minutes.md"],
    ["Bash", { description: "List files" }, "List files"],
    ["WebFetch", { url: "https://example.com/a" }, "Reading example.com"],
    ["Skill", {}, "Using a skill"],
    ["mcp__claude_ai_Google_Calendar__list_events", {}, "Google Calendar: list events"],
    ["mcp__claude_ai_Slack__slack_read_channel", {}, "Slack: read channel"],
    ["mcp__linear__save_issue", undefined, "Linear: save issue"],
    ["ToolSearch", {}, null],
  ])("%s", (tool, input, label) => expect(stepLabel(tool, input)).toBe(label));
});
