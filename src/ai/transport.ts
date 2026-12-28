import { type ChatTransport, type UIMessage, type UIMessageChunk, readUIMessageStream } from "ai";
import { type ThreadSubject, type TurnStatus, readTurn, sendTurn } from "./assistant";
import { createChunkMapper } from "./chunks";

const POLL_MS = 250;

/** How a reply ended, once it has. */
export type ReplyMeta = { status?: TurnStatus; error?: string };
export type AssistantMessage = UIMessage<ReplyMeta>;

export const messageText = (m: AssistantMessage) => m.parts.map((p) => (p.type === "text" ? p.text : "")).join("");

const userMessage = (turn: number, text: string): AssistantMessage => ({ id: `user-${turn}`, role: "user", parts: [{ type: "text", text }] });

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((done) => {
    const t = setTimeout(done, ms);
    signal?.addEventListener("abort", () => (clearTimeout(t), done()), { once: true });
  });

/** A turn from its beginning, finished or still running. Cancelling stops reading, not Claude. */
export function streamTurn(thread: string, turn: number, signal?: AbortSignal): ReadableStream<UIMessageChunk> {
  const mapper = createChunkMapper();
  let offset = 0;
  return new ReadableStream<UIMessageChunk>({
    start: (c) => c.enqueue({ type: "start", messageId: `reply-${turn}` }),
    async pull(c) {
      while (!signal?.aborted) {
        const page = await readTurn(thread, turn, offset);
        if (!page) break;
        offset = page.offset;
        const chunks = page.lines.flatMap(mapper.map);
        chunks.forEach((chunk) => c.enqueue(chunk));
        if (page.status !== "working") {
          const error = page.status === "failed" ? (mapper.failure() ?? page.error ?? undefined) : undefined;
          c.enqueue({ type: "finish", messageMetadata: { status: page.status, error } satisfies ReplyMeta });
          break;
        }
        if (chunks.length) return;
        await sleep(POLL_MS, signal);
      }
      c.close();
    },
  });
}

/** All of Claude's reply to a turn, once it has finished. */
export async function readReply(thread: string, turn: number, signal?: AbortSignal): Promise<AssistantMessage | undefined> {
  let reply: AssistantMessage | undefined;
  for await (const m of readUIMessageStream<AssistantMessage>({ stream: streamTurn(thread, turn, signal) })) reply = m;
  return reply;
}

/** A thread's finished turns as messages, and the turn still running, if any (its reply comes from the stream). */
export async function loadThread(thread: string): Promise<{ messages: AssistantMessage[]; running: number | null }> {
  const messages: AssistantMessage[] = [];
  for (let turn = 1; ; turn++) {
    const page = await readTurn(thread, turn, 0);
    if (!page) return { messages, running: null };
    messages.push(userMessage(turn, page.message));
    if (page.status === "working") return { messages, running: turn };
    const reply = await readReply(thread, turn);
    if (reply) messages.push(reply);
  }
}

/** Connects `useChat` to Claude Code through Talos's Rust commands; there is no server. */
export function assistantTransport(subject: ThreadSubject, running: number | null): ChatTransport<AssistantMessage> {
  return {
    // A reconnected reply is read again from its beginning.
    resumeStreamIsReplay: true,
    async sendMessages({ messages, abortSignal }) {
      const turn = await sendTurn(subject, messageText(messages[messages.length - 1]));
      return streamTurn(subject.threadId, turn, abortSignal);
    },
    reconnectToStream: async (options) =>
      running === null ? null : streamTurn(subject.threadId, running, (options as { abortSignal?: AbortSignal }).abortSignal),
  };
}
