import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Decision, Stored } from "./planStore";
import { type Act, applyAct, isFinal, saveAct, undoAct } from "./saveCard";
import { type PlanSource, message } from "./usePlanData";
import type { PlanData } from "./weekPlan";

/** How long you have to undo what Todoist can't, before it's written. */
const HOLD_MS = 10_000;

/** A change to show before Todoist has it. `savedAt` is the last read started before it was saved. */
type Shown = { key: string; act: Act; savedAt: number | null };

/**
 * Writes each decision to Todoist as you make it, one at a time, and takes it back when you undo it.
 * `onUndone` also runs for a decision that couldn't be saved.
 */
export function useDecisions(source: PlanSource, change: (update: (s: Stored) => Stored) => Stored, onUndone: (d: Decision) => void) {
  const [acts, setActs] = useState<Shown[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const data = useMemo<PlanData>(
    () => acts.filter((a) => a.savedAt === null || source.shown <= a.savedAt).reduce((d, a) => ({ ...d, tasks: applyAct(d, a.act) }), source.data),
    [acts, source.data, source.shown],
  );

  const latest = useRef({ source, onUndone });
  latest.current = { source, onUndone };
  const holds = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  // Closing the window drops what was still waiting, and its card comes back.
  useEffect(() => () => holds.current.forEach(clearTimeout), []);

  const update = useCallback((key: string, to: Partial<Decision>) => change((s) => ({ ...s, decisions: s.decisions.map((d) => (d.key === key ? { ...d, ...to } : d)) })), [change]);
  const forget = useCallback(
    (d: Decision) => {
      change((s) => ({ ...s, decisions: s.decisions.filter((x) => x.key !== d.key) }));
      setActs((all) => all.filter((a) => a.key !== d.key));
      latest.current.onUndone(d);
    },
    [change],
  );

  const queue = useRef(Promise.resolve());
  const waiting = useRef(0);
  const undone = useRef<Decision[]>([]);
  /** Run `job` after the ones before it, and read Todoist again when none are left. */
  const enqueue = useCallback(
    (job: () => Promise<void>) => {
      waiting.current++;
      queue.current = queue.current.then(async () => {
        await job().catch((e) => setProblem(message(e)));
        if (--waiting.current) return;
        await latest.current.source.refreshTasks();
        // The card comes back with the task as it is again.
        undone.current.splice(0).forEach(forget);
      });
    },
    [forget],
  );

  const save = useCallback(
    (d: Decision, act: Act, final: boolean) =>
      enqueue(async () => {
        try {
          const saved = await saveAct(latest.current.source.data, act);
          update(d.key, { saving: false, undo: final ? null : saved.undo, ids: saved.made ? [...d.ids, saved.made] : d.ids });
          const savedAt = latest.current.source.started();
          setActs((all) => all.map((a) => (a.key === d.key ? { ...a, savedAt } : a)));
        } catch (e) {
          forget(d);
          setProblem(`Couldn’t save “${d.title}”: ${message(e)}`);
        }
      }),
    [enqueue, forget, update],
  );

  /** Without an act there's nothing to write. */
  const decide = useCallback(
    (d: Omit<Decision, "undo" | "saving">, act: Act | null) => {
      setProblem(null);
      const decision: Decision = act ? { ...d, undo: null, saving: true } : { ...d, undo: [] };
      change((s) => ({ ...s, decisions: [...s.decisions.filter((x) => x.key !== d.key), decision] }));
      if (!act) return;
      setActs((all) => [...all.filter((a) => a.key !== d.key), { key: d.key, act, savedAt: null }]);
      const final = isFinal(latest.current.source.data, act);
      if (!final) return save(decision, act, false);
      const timer = setTimeout(() => {
        holds.current.delete(d.key);
        update(d.key, {});
        save(decision, act, true);
      }, HOLD_MS);
      holds.current.set(d.key, timer);
    },
    [change, save, update],
  );

  const undo = useCallback(
    (key: string) => {
      setProblem(null);
      const find = () => change((s) => s).decisions.find((d) => d.key === key);
      const found = find();
      if (!found) return;
      const hold = holds.current.get(key);
      if (hold !== undefined || found.undo?.length === 0) {
        clearTimeout(hold);
        holds.current.delete(key);
        return forget(found);
      }
      enqueue(async () => {
        // It may have failed to save, or be undone already.
        const d = find();
        if (!d?.undo?.length) return;
        update(key, { saving: true });
        try {
          await undoAct(d.undo);
        } catch (e) {
          update(key, { saving: false });
          throw new Error(`Couldn’t undo “${d.title}”: ${message(e)}`);
        }
        undone.current.push(d);
      });
    },
    [change, enqueue, forget, update],
  );

  /** Whether it can still be taken back. */
  const canUndo = useCallback((d: Decision) => holds.current.has(d.key) || d.undo !== null, []);

  return { data, problem, decide, undo, canUndo };
}
