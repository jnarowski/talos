import { useSyncExternalStore } from "react";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";

// Whether this canvas window is actually visible: not covered by other windows, screen awake.
// Rust reports native window occlusion ("canvas-visible"); document.visibilityState is also
// honored. Data widgets pause polling while hidden.
let nativeVisible = true;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((fn) => fn());

let started = false;
function start() {
  if (started) return;
  started = true;
  document.addEventListener("visibilitychange", notify);
  try {
    getCurrentWebviewWindow()
      .listen<boolean>("canvas-visible", (e) => {
        nativeVisible = e.payload;
        notify();
      })
      .catch(() => {});
  } catch {
    // Not running inside Tauri (e.g. unit tests): rely on document visibility only.
  }
}

const subscribe = (fn: () => void) => {
  start();
  listeners.add(fn);
  return () => listeners.delete(fn);
};
const get = () => nativeVisible && document.visibilityState === "visible";

export const useCanvasVisible = () => useSyncExternalStore(subscribe, get);

/** Non-React access, for module-level pollers shared by many components. */
export const isCanvasVisible = get;
export const onCanvasVisibility = subscribe;
