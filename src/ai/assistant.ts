import { invoke } from "@tauri-apps/api/core";

/**
 * The Rust side of the assistant (`src-tauri/src/assistant.rs`). A thread is one conversation, named
 * by whoever shows it (`task-<id>`); a turn is one message and everything Claude did to answer it.
 */
export type TurnStatus = "working" | "replied" | "failed" | "stopped";

export type TurnPage = {
  /** What the user typed. */
  message: string;
  /** Claude's stream-json lines from the requested offset. */
  lines: string[];
  offset: number;
  status: TurnStatus;
  error: string | null;
};

export type Threads = {
  threads: { id: string; status: TurnStatus }[];
  /** Where new chats start. */
  folder: string;
  folder_exists: boolean;
  claude_found: boolean;
};

/** What a chat is about: its thread, plus what Claude is told when the thread starts. */
export type ThreadSubject = {
  threadId: string;
  title: string;
  context: string;
  /** Re-attach fresh `<context>` on resumed turns (used by Weekly Studio planner). */
  refreshContext?: boolean;
  /** Optional specialized mode (`"weekly-plan"` keeps external Todoist/Calendar read-only and emits plan patches). */
  mode?: "weekly-plan";
};

/** Rust rejects with a plain string, but the AI SDK only reports real errors. */
async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (e) {
    throw e instanceof Error ? e : new Error(String(e));
  }
}

export const listThreads = () => call<Threads>("assistant_threads");
export const chooseFolder = () => call<void>("assistant_choose_folder");
export const sendTurn = ({ threadId, title, context, refreshContext, mode }: ThreadSubject, message: string) => {
  const args: Record<string, unknown> = { thread: threadId, title, context, message };
  if (refreshContext !== undefined) args.refreshContext = refreshContext;
  if (mode !== undefined) args.mode = mode;
  return call<number>("assistant_send", args);
};
export const readTurn = (thread: string, turn: number, offset: number) =>
  call<TurnPage | null>("assistant_read", { thread, turn, offset });
export const stopTurn = (thread: string) => call<void>("assistant_stop", { thread });
export const newThread = (thread: string) => call<void>("assistant_new", { thread });
export const openInTerminal = (thread: string) => call<void>("assistant_open_terminal", { thread });
