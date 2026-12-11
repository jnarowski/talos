import type { UIMessageChunk } from "ai";

/** The parts of Claude Code's stream-json the chat shows. */
type Block = { type: string; id?: string; name?: string; text?: string; input?: unknown; tool_use_id?: string; is_error?: boolean; content?: unknown };
type Line = {
  type: string;
  parent_tool_use_id?: string | null;
  event?: { type: string; index?: number; message?: { id: string }; content_block?: Block; delta?: { type: string; text?: string } };
  message?: { id?: string; content?: Block[] | string };
  is_error?: boolean;
  result?: string;
};

const errorText = (content: unknown) => (typeof content === "string" ? content : JSON.stringify(content ?? "")).slice(0, 500);

/**
 * Turns one turn's stream-json lines into AI SDK chunks: text as it's written, and each tool Claude
 * uses. Stateful, so use a new one per turn and feed it every line in order.
 */
export function createChunkMapper() {
  let messageId = "";
  /** Messages whose text arrived as deltas; the full copy that follows is skipped. */
  const streamed = new Set<string>();
  const openText = new Set<string>();
  /** The AI SDK rejects results for tools it hasn't seen. */
  const tools = new Set<string>();
  let lastText = "";
  let failure: string | undefined;

  const fromEvent = (e: NonNullable<Line["event"]>): UIMessageChunk[] => {
    const id = `${messageId}-${e.index}`;
    if (e.type === "message_start") {
      messageId = e.message?.id ?? "";
    } else if (e.type === "content_block_start" && e.content_block?.type === "text") {
      streamed.add(messageId);
      openText.add(id);
      lastText = "";
      return [{ type: "text-start", id }];
    } else if (e.type === "content_block_start" && e.content_block?.type === "tool_use") {
      const { id: toolCallId = "", name: toolName = "" } = e.content_block;
      tools.add(toolCallId);
      return [{ type: "tool-input-start", toolCallId, toolName, dynamic: true }];
    } else if (e.type === "content_block_delta" && e.delta?.type === "text_delta" && openText.has(id)) {
      lastText += e.delta.text ?? "";
      return [{ type: "text-delta", id, delta: e.delta.text ?? "" }];
    } else if (e.type === "content_block_stop" && openText.delete(id)) {
      return [{ type: "text-end", id }];
    }
    return [];
  };

  const fromBlock = (b: Block, i: number, message: string): UIMessageChunk[] => {
    if (b.type === "tool_use" && b.id) {
      tools.add(b.id);
      return [{ type: "tool-input-available", toolCallId: b.id, toolName: b.name ?? "", input: b.input, dynamic: true }];
    }
    // Claude Code's own messages, such as "Not logged in", aren't streamed.
    if (b.type === "text" && b.text && !streamed.has(message)) {
      const id = `${message}-full-${i}`;
      lastText = b.text;
      return [{ type: "text-start", id }, { type: "text-delta", id, delta: b.text }, { type: "text-end", id }];
    }
    if (b.type === "tool_result" && b.tool_use_id && tools.has(b.tool_use_id)) {
      const toolCallId = b.tool_use_id;
      // The chat shows steps, not their output, which can be large.
      return b.is_error
        ? [{ type: "tool-output-error", toolCallId, errorText: errorText(b.content), dynamic: true }]
        : [{ type: "tool-output-available", toolCallId, output: null, dynamic: true }];
    }
    return [];
  };

  return {
    map(json: string): UIMessageChunk[] {
      let line: Line;
      try {
        line = JSON.parse(json);
      } catch {
        return [];
      }
      // What a subagent does belongs to its parent's step.
      if (line.parent_tool_use_id) return [];
      if (line.type === "stream_event" && line.event) return fromEvent(line.event);
      if (line.type === "result") failure = line.is_error ? line.result || "Claude stopped with an error." : undefined;
      const content = line.message?.content;
      if ((line.type === "assistant" || line.type === "user") && Array.isArray(content))
        return content.flatMap((b, i) => fromBlock(b, i, line.message?.id ?? ""));
      return [];
    },
    /** Why Claude failed, unless the reply already ends with it. */
    failure: () => (failure?.trim() === lastText.trim() ? undefined : failure),
  };
}
