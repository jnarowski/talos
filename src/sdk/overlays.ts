import { useSyncExternalStore } from "react";

export type Rect = { x: number; y: number; w: number; h: number };

// Interactive regions outside any widget's box (e.g. a popover beside a widget). The canvas
// clicks through everywhere except reported rects, so these join the widget rects in App.
let rects: Record<string, Rect> = {};
const listeners = new Set<() => void>();

export function setOverlayRect(id: string, rect: Rect | null) {
  const cur = rects[id];
  // Skip no-op updates: reporting re-renders App, which re-renders the reporter.
  if (cur === rect || (cur && rect && cur.x === rect.x && cur.y === rect.y && cur.w === rect.w && cur.h === rect.h)) return;
  const { [id]: _, ...rest } = rects;
  rects = rect ? { ...rest, [id]: rect } : rest;
  listeners.forEach((l) => l());
}

export function useOverlayRects(): Rect[] {
  const snapshot = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => rects,
  );
  return Object.values(snapshot);
}
