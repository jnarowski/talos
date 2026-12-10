import { type UnlistenFn, listen } from "@tauri-apps/api/event";

/**
 * Subscribe to a Tauri event; returns a synchronous disposer for effect cleanup.
 *
 * Works around two races: `listen()` resolves asynchronously (the effect may already be cleaned
 * up), and Tauri registers the webview side of a listener via a later `eval`, so unlistening right
 * after `listen()` resolves can throw ("listeners[eventId].handlerId") without removing anything.
 * Failed unlistens are retried once on a later tick, and the handler never runs after disposal.
 */
export function subscribe<T>(event: string, handler: (payload: T) => void): () => void {
  let disposed = false;
  let unlisten: UnlistenFn | undefined;
  // UnlistenFn is typed `() => void` but returns a promise; this catches either way.
  const attempt = (f: UnlistenFn) => Promise.resolve().then(f);
  const stop = (f: UnlistenFn) =>
    attempt(f).catch(() => setTimeout(() => attempt(f).catch((e) => console.error(`unlisten ${event}:`, e)), 50));
  listen<T>(event, (e) => !disposed && handler(e.payload)).then((f) => {
    if (disposed) stop(f);
    else unlisten = f;
  });
  return () => {
    disposed = true;
    if (unlisten) stop(unlisten);
  };
}
