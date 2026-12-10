import { GRID, MIN_H, MIN_W, TOP, snap } from "./grid";
import type { Placement } from "./profiles";

type Layout = Record<string, Placement>;
type Sizes = Record<string, { w: number; h: number }>;

const GAP = GRID;
const MARGIN = GRID;

/**
 * Stretch `ids` along one axis to fill `[start, end]` with gaps, keeping their relative sizes.
 * The last one absorbs rounding so the edge lines up exactly.
 */
function fill(layout: Layout, ids: string[], axis: "x" | "y", start: number, end: number): Layout {
  const size = axis === "x" ? "w" : "h";
  const min = axis === "x" ? MIN_W : MIN_H;
  const avail = end - start - GAP * (ids.length - 1);
  const total = ids.reduce((s, id) => s + layout[id][size], 0);
  const out = { ...layout };
  let pos = start;
  ids.forEach((id, i) => {
    const last = i === ids.length - 1;
    const len = Math.max(min, last ? end - pos : snap((layout[id][size] * avail) / total));
    out[id] = { ...layout[id], [axis]: pos, [size]: len };
    pos += len + GAP;
  });
  return out;
}

/**
 * Group widgets into rows, top to bottom. A widget joins the current row when its top edge is
 * within half the height of the row's shortest widget, so slightly staggered widgets still count.
 */
function rows(layout: Layout, ids: string[]): string[][] {
  const result: { top: number; minH: number; ids: string[] }[] = [];
  for (const id of [...ids].sort((a, b) => layout[a].y - layout[b].y)) {
    const p = layout[id];
    const row = result[result.length - 1];
    if (row && p.y < row.top + row.minH / 2) {
      row.ids.push(id);
      row.minH = Math.min(row.minH, p.h);
    } else result.push({ top: p.y, minH: p.h, ids: [id] });
  }
  return result.map((r) => r.ids.sort((a, b) => layout[a].x - layout[b].x));
}

/**
 * Keep each display's rows and make each row span `fraction` of the screen width (1 = full),
 * split evenly between its widgets. Rows stack from the top one gap apart; heights stay.
 */
export function alignRows(layout: Layout, displays: Sizes, fraction = 1): Layout {
  const out = { ...layout };
  for (const [uuid, d] of Object.entries(displays)) {
    const ids = Object.keys(layout).filter((id) => layout[id].display === uuid && !layout[id].hidden);
    const span = Math.floor((d.w - 2 * MARGIN + GAP) * fraction) - GAP;
    let y = TOP;
    for (const row of rows(layout, ids)) {
      const w = Math.floor((span - GAP * (row.length - 1)) / row.length);
      row.forEach((id, i) => (out[id] = { ...layout[id], x: MARGIN + i * (w + GAP), y, w }));
      y += Math.max(...row.map((id) => layout[id].h)) + GAP;
    }
  }
  return out;
}

/**
 * The widgets stacked with `id` (overlapping its horizontal span) stretch to fill the display
 * height, down to `bottom` (display-local, e.g. the top of the Dock) when it ends sooner.
 */
export function fillColumn(layout: Layout, id: string, displays: Sizes, bottom = Infinity): Layout {
  const t = layout[id];
  const d = t && displays[t.display];
  if (!d) return layout;
  const column = Object.keys(layout)
    .filter((k) => {
      const p = layout[k];
      return p.display === t.display && !p.hidden && p.x < t.x + t.w && p.x + p.w > t.x;
    })
    .sort((a, b) => layout[a].y - layout[b].y);
  return fill(layout, column, "y", TOP, Math.min(d.h, bottom) - MARGIN);
}

/**
 * First spot for a `w`×`h` box on `display`, scanning left to right, then top to bottom, that
 * keeps one gap from every other widget there. Null when the display is full.
 */
export function freeSpot(layout: Layout, display: string, d: { w: number; h: number }, w: number, h: number) {
  const others = Object.values(layout).filter((p) => p.display === display && !p.hidden);
  const clear = (x: number, y: number) =>
    others.every((p) => x >= p.x + p.w + GAP || x + w + GAP <= p.x || y >= p.y + p.h + GAP || y + h + GAP <= p.y);
  for (let y = TOP; y + h <= d.h - MARGIN; y += GRID)
    for (let x = MARGIN; x + w <= d.w - MARGIN; x += GRID) if (clear(x, y)) return { x, y };
  return null;
}
