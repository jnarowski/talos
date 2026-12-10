import { useEffect, useSyncExternalStore } from "react";
import { isCanvasVisible, onCanvasVisibility } from "../sdk/visibility";
import { type LinearProject, fetchProjectsBySlug } from "./linear";

/**
 * Live state of the Linear projects shown as cards in stickies, shared by every card in the window:
 * one batched request per refresh, every 5 minutes while the canvas is visible (project progress
 * and status updates change slowly). Mirrors taskStore.ts.
 * A project is `undefined` until loaded and `null` once it's gone (deleted or no access).
 */
const POLL_MS = 5 * 60_000;

let projects = new Map<string, LinearProject | null>();
let error: string | null = null;
const watchers = new Map<string, number>();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | null = null;
let pending: ReturnType<typeof setTimeout> | null = null;
let offVisibility: (() => void) | null = null;

const notify = () => listeners.forEach((l) => l());

/** Refresh every watched project now. Failures keep the last known state and record the error. */
export async function refreshProjects() {
  const ids = [...watchers.keys()];
  if (!ids.length) return;
  try {
    const found = new Map((await fetchProjectsBySlug(ids)).map((p) => [p.slugId, p]));
    const next = new Map(projects);
    for (const id of ids) next.set(id, found.get(id) ?? null);
    projects = next;
    error = null;
  } catch (e) {
    console.error("linear project refresh failed", e);
    error = String(e instanceof Error ? e.message : e);
  }
  notify();
}

/** Batch cards mounting together (e.g. a sticky loading) into one request. */
const refreshSoon = () => {
  if (pending) return;
  pending = setTimeout(() => {
    pending = null;
    refreshProjects();
  }, 50);
};

function watch(id: string) {
  watchers.set(id, (watchers.get(id) ?? 0) + 1);
  if (!projects.has(id)) refreshSoon();
  if (!timer) {
    timer = setInterval(() => isCanvasVisible() && refreshProjects(), POLL_MS);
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

export function useLiveProject(slugId: string): { project: LinearProject | null | undefined; error: string | null } {
  useEffect(() => watch(slugId), [slugId]);
  const project = useSyncExternalStore(subscribe, () => projects.get(slugId));
  const err = useSyncExternalStore(subscribe, () => error);
  return { project, error: err };
}

/** Test hook: forget all state. */
export function resetProjectStore() {
  projects = new Map();
  error = null;
  watchers.clear();
  if (timer) clearInterval(timer);
  if (pending) clearTimeout(pending);
  offVisibility?.();
  timer = pending = offVisibility = null;
}
