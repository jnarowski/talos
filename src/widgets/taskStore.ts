import { useEffect, useSyncExternalStore } from "react";
import { isCanvasVisible, onCanvasVisibility } from "../sdk/visibility";
import { type Task, closeTask, fetchTasksById, reopenTask } from "./todoist";

/**
 * Live state of the Todoist tasks shown as chips in stickies, shared by every chip in the window:
 * one batched request per refresh, every 60s while the canvas is visible.
 * A task is `undefined` until loaded and `null` once it's no longer active (completed or deleted).
 */
const POLL_MS = 60_000;

let tasks = new Map<string, Task | null>();
const watchers = new Map<string, number>();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;
let pending: ReturnType<typeof setTimeout> | null = null;
let offVisibility: (() => void) | null = null;

const notify = () => listeners.forEach((l) => l());

function set(id: string, task: Task | null) {
  tasks = new Map(tasks).set(id, task);
  notify();
}

/** Refresh every watched task now. Failures keep the last known state. */
export async function refreshTasks() {
  const ids = [...watchers.keys()];
  if (!ids.length) return;
  try {
    const found = new Map((await fetchTasksById(ids)).map((t) => [t.id, t]));
    const next = new Map(tasks);
    for (const id of ids) next.set(id, found.get(id) ?? null);
    tasks = next;
    notify();
  } catch (e) {
    console.error("todoist task refresh failed", e);
  }
}

/** Batch chips mounting together (e.g. a sticky loading) into one request. */
const refreshSoon = () => {
  if (pending) return;
  pending = setTimeout(() => {
    pending = null;
    refreshTasks();
  }, 50);
};

function watch(id: string) {
  watchers.set(id, (watchers.get(id) ?? 0) + 1);
  if (!tasks.has(id)) refreshSoon();
  if (!timer) {
    timer = setInterval(() => isCanvasVisible() && refreshTasks(), POLL_MS);
    // Catch up as soon as the stickies are visible again.
    offVisibility = onCanvasVisibility(() => isCanvasVisible() && refreshSoon());
  }
  return () => {
    const n = (watchers.get(id) ?? 1) - 1;
    if (n > 0) return void watchers.set(id, n);
    watchers.delete(id);
    if (watchers.size === 0 && timer) {
      clearInterval(timer);
      offVisibility?.();
      timer = offVisibility = null;
    }
  };
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};

export function useLiveTask(id: string): Task | null | undefined {
  useEffect(() => watch(id), [id]);
  return useSyncExternalStore(subscribe, () => tasks.get(id));
}

/** Complete or reopen a task, showing the change right away. */
export async function setTaskDone(id: string, done: boolean) {
  const prev = tasks.get(id);
  if (prev) set(id, { ...prev, checked: done });
  try {
    await (done ? closeTask(id) : reopenTask(id));
  } finally {
    await refreshTasks();
  }
}

/** Test hook: forget all state. */
export function resetTaskStore() {
  tasks = new Map();
  watchers.clear();
  if (timer) clearInterval(timer);
  offVisibility?.();
  timer = offVisibility = null;
}
