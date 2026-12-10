import { freeSpot } from "./arrange";
import { type Box, TOP, snap } from "./grid";
import type { FocusRecord } from "../widgets/focus";
import type { WidgetDef } from "../widgets/types";

/** A connected display, in global points (main display's top-left is 0,0). */
export type Display = { uuid: string; name?: string; main: boolean; x: number; y: number; w: number; h: number };

/**
 * Where a widget sits: a display plus a box in that display's local points.
 * `pinned`: shown above app windows ("Always on Top") in this profile only.
 * `space`: only shown on this macOS Space of `display`; absent means every Space. A display's first
 * desktop has the uuid "", so test for null rather than falsiness.
 * `hidden`: not shown in this profile; the spot is kept for when it's shown again.
 */
export type Placement = Box & { display: string; pinned?: boolean; space?: string; hidden?: boolean };

/** A display's macOS Spaces, by uuid. */
export type DisplaySpaces = { current: string; all: string[] };

/** Whether a placement shows on the active Space. Spaces that no longer exist fall back to all Spaces. */
export const visibleOnSpace = (p: Placement, spaces?: DisplaySpaces) =>
  p.space == null || !spaces || p.space === spaces.current || !spaces.all.includes(p.space);

/** A remembered arrangement for one specific set of connected displays. */
export type Profile = {
  key: string;
  name: string;
  /** Display sizes when the layout was last saved; used to rescale after resolution changes. */
  displays: Record<string, { w: number; h: number; name?: string }>;
  layout: Record<string, Placement>;
};

export type TalosState = {
  version: number;
  widgets: Record<string, WidgetDef>;
  profiles: Record<string, Profile>;
  /** Key of the profile most recently in use; new profiles are derived from it. */
  active?: string;
  /** Completed focus sessions, oldest first. */
  focusSessions?: FocusRecord[];
};

export const profileKey = (displays: Display[]) =>
  displays
    .map((d) => d.uuid)
    .sort()
    .join("+");

export const mainDisplay = (displays: Display[]) => displays.find((d) => d.main) ?? displays[0];

/** Keep a box on its display and below TOP (shrinking it if the display is smaller), snapped to the grid. */
export function clampToDisplay(box: Box, d: Pick<Display, "w" | "h">): Box {
  const w = Math.min(box.w, d.w);
  const h = Math.min(box.h, d.h);
  return {
    w,
    h,
    x: Math.min(Math.max(0, snap(box.x)), Math.max(0, d.w - w)),
    y: Math.min(Math.max(TOP, snap(box.y)), Math.max(0, d.h - h)),
  };
}

/** Scale a box proportionally from one display size to another. */
function rescale(box: Box, from: { w: number; h: number }, to: { w: number; h: number }): Box {
  const sx = to.w / from.w;
  const sy = to.h / from.h;
  return { x: box.x * sx, y: box.y * sy, w: box.w, h: box.h };
}

const DEFAULT_BOX: Box = { x: 80, y: 80, w: 260, h: 200 };

/** A spot for a widget this profile hasn't placed yet: open space, or the default when full. */
export function defaultPlacement(layout: Record<string, Placement>, uuid: string, d: { w: number; h: number }): Placement {
  const spot = freeSpot(layout, uuid, d, DEFAULT_BOX.w, DEFAULT_BOX.h);
  return { display: uuid, ...clampToDisplay({ ...DEFAULT_BOX, ...spot }, d) };
}

/** A profile's name plus its displays, once they're known. */
export function profileLabel(p: Profile) {
  const names = Object.values(p.displays).flatMap((d) => d.name ?? []);
  return names.length ? `${p.name} (${names.join(" + ")})` : p.name;
}

/**
 * Return state with a profile for the current displays, and whether anything changed.
 * - Known profile: rescale placements if a display's resolution changed.
 * - New profile: derive from the last active profile — widgets on displays that are still
 *   connected keep their spot; widgets from missing displays move to the main display.
 */
export function ensureProfile(
  state: TalosState,
  displays: Display[],
): { state: TalosState; profile: Profile; changed: boolean } {
  const key = profileKey(displays);
  const byUuid = new Map(displays.map((d) => [d.uuid, d]));
  const main = mainDisplay(displays);
  const existing = state.profiles[key];

  if (existing) {
    let changed = state.active !== key;
    const sizes = { ...existing.displays };
    const layout = { ...existing.layout };
    for (const d of displays) {
      const saved = sizes[d.uuid];
      if (saved && (saved.w !== d.w || saved.h !== d.h)) {
        for (const [id, p] of Object.entries(layout)) {
          if (p.display === d.uuid) layout[id] = { ...p, ...clampToDisplay(rescale(p, saved, d), d) };
        }
        changed = true;
      }
      const name = d.name ?? saved?.name;
      if (saved && name !== saved.name) changed = true;
      sizes[d.uuid] = { w: d.w, h: d.h, ...(name && { name }) };
    }
    // Widgets added while another profile was active get an open spot here.
    for (const id of Object.keys(state.widgets)) {
      if (!layout[id]) {
        layout[id] = defaultPlacement(layout, main.uuid, main);
        changed = true;
      }
    }
    if (!changed) return { state, profile: existing, changed: false };
    const profile = { ...existing, displays: sizes, layout };
    return { state: { ...state, active: key, profiles: { ...state.profiles, [key]: profile } }, profile, changed: true };
  }

  const source = state.active ? state.profiles[state.active] : undefined;
  const layout: Record<string, Placement> = {};
  for (const id of Object.keys(state.widgets)) {
    const p = source?.layout[id];
    const from = p && source?.displays[p.display];
    const target = p && byUuid.has(p.display) ? byUuid.get(p.display)! : main;
    const box = p && from ? rescale(p, from, target) : p ?? DEFAULT_BOX;
    // Pins carry over only when the widget keeps its display; elsewhere it would cover apps.
    const pinned = p?.pinned && target.uuid === p.display;
    // Space uuids belong to one display.
    const space = target.uuid === p?.display ? p.space : undefined;
    layout[id] = {
      display: target.uuid,
      ...clampToDisplay(box, target),
      ...(pinned && { pinned: true }),
      ...(space != null && { space }),
      ...(p?.hidden && { hidden: true }),
    };
  }
  const profile: Profile = {
    key,
    name: Object.keys(state.profiles).length === 0 ? "Home" : `Profile ${Object.keys(state.profiles).length + 1}`,
    displays: Object.fromEntries(displays.map((d) => [d.uuid, { w: d.w, h: d.h, ...(d.name && { name: d.name }) }])),
    layout,
  };
  return { state: { ...state, active: key, profiles: { ...state.profiles, [key]: profile } }, profile, changed: true };
}

/** Find the display under a global point (falls back to the nearest one). */
export function displayAt(displays: Display[], gx: number, gy: number): Display {
  const hit = displays.find((d) => gx >= d.x && gx < d.x + d.w && gy >= d.y && gy < d.y + d.h);
  if (hit) return hit;
  const dist = (d: Display) =>
    Math.hypot(Math.max(d.x - gx, 0, gx - (d.x + d.w)), Math.max(d.y - gy, 0, gy - (d.y + d.h)));
  return displays.reduce((a, b) => (dist(b) < dist(a) ? b : a));
}

/**
 * Where a widget lands when dropped: on the display under the pointer, converted to that
 * display's local points, snapped and kept on-screen.
 */
export function dropPlacement(
  displays: Display[],
  globalBox: Box,
  pointer: { x: number; y: number },
): Placement {
  const d = displayAt(displays, pointer.x, pointer.y);
  return { display: d.uuid, ...clampToDisplay({ ...globalBox, x: globalBox.x - d.x, y: globalBox.y - d.y }, d) };
}
