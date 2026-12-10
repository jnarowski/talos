export type Box = { x: number; y: number; w: number; h: number };

/** Matches the gap macOS leaves between native desktop widgets. */
export const GRID = 16;
/** Widgets stay below this: it clears the menu bar and lines up with native widgets. */
export const TOP = 50;
export const MIN_W = 160;
export const MIN_H = 80;

export const snap = (v: number) => Math.round(v / GRID) * GRID;

/** Move keeps size; resize anchors the top-left corner. Both snap to the grid. */
export function dragBox(start: Box, mode: "move" | "resize", dx: number, dy: number): Box {
  if (mode === "move") return { ...start, x: snap(start.x + dx), y: snap(start.y + dy) };
  return {
    ...start,
    w: Math.max(MIN_W, snap(start.x + start.w + dx) - start.x),
    h: Math.max(MIN_H, snap(start.y + start.h + dy) - start.y),
  };
}
