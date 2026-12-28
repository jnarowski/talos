import { useCallback, useEffect, useRef, useState } from "react";
import { newThread, sendTurn } from "../ai/assistant";
import { messageText, readReply } from "../ai/transport";
import type { Answer } from "./planClaude";
import type { Stored } from "./planStore";
import { message } from "./usePlanData";

type Question = {
  /** Claude's thread for this week. */
  thread: string;
  title: string;
  /** The Plan tab is showing, everything has loaded, and Claude can be asked. */
  ready: boolean;
  /** The tasks that need a proposal. */
  ids: string[];
  /** Whether to ask for new tasks for your goals too. */
  wantsIdeas: boolean;
  context: (ids: string[]) => string;
  read: (reply: string) => Answer | null;
};

/** Asks Claude about each task that needs a look, once. Its answer still counts when you close the window meanwhile. */
export function useProposals(q: Question, stored: Stored, change: (update: (s: Stored) => Stored) => Stored) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const latest = useRef(q);
  latest.current = q;
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  const { pending, asked } = stored;
  const unasked = q.ids.filter((id) => !asked.includes(id));
  const run = useCallback(
    async (resumed: Stored["pending"], ids: string[]) => {
      const { signal } = (controller.current = new AbortController());
      const { thread, title, context } = latest.current;
      setBusy(true);
      try {
        let now = resumed;
        if (!now) {
          await newThread(thread);
          const turn = await sendTurn({ threadId: thread, title, context: context(ids), mode: "weekly-plan" }, "Propose what to do with every task in the “Propose” lists, and suggest new tasks if <context> asks for them.");
          now = { turn, ids, at: Date.now() };
          change((s) => ({ ...s, pending: now }));
        }
        const { turn, ids: about } = now;
        const reply = await readReply(thread, turn, signal);
        if (signal.aborted) return;
        if (!reply) throw new Error("its answer is gone");
        if (reply.metadata?.status !== "replied") throw new Error(reply.metadata?.error ?? "it was stopped");
        const answer = latest.current.read(messageText(reply));
        if (!answer) throw new Error("its answer had no proposals");
        change((s) => ({ ...s, pending: null, asked: [...new Set([...s.asked, ...about])], proposals: { ...s.proposals, ...answer.proposals }, ideas: s.ideas ?? answer.ideas }));
      } catch (e) {
        if (signal.aborted) return;
        change((s) => ({ ...s, pending: null }));
        setError(`Claude couldn’t propose anything: ${message(e)}`);
      }
      setBusy(false);
    },
    [change],
  );

  useEffect(() => {
    if (!q.ready || busy || error) return;
    if (pending || unasked.length || q.wantsIdeas) void run(pending, unasked);
  });

  return {
    error,
    busy,
    /** How many tasks Claude is looking at. */
    asking: busy ? (pending?.ids.length ?? unasked.length) : 0,
    retry: () => setError(null),
  };
}
