import type { Box } from "./grid";
import { type TalosState, type Display, type Placement, type Profile, clampToDisplay, defaultPlacement, profileLabel } from "./profiles";
import { freeSpot } from "./arrange";
import { registry } from "../widgets/registry";
import type { WidgetDef } from "../widgets/types";

export const newWidgetId = (type: string) => `${type}-${crypto.randomUUID().slice(0, 8)}`;

/** Where a new widget of `type` lands: title bar centered under `at` (display-local), kept on-screen. */
export function newWidgetPlacement(type: string, display: Display, at: { x: number; y: number }): Placement {
  const d = registry[type].defaults;
  const box: Box = { x: at.x - d.w / 2, y: at.y - 11, w: d.w, h: d.h };
  return { display: display.uuid, ...clampToDisplay(box, display) };
}

/**
 * Add a widget of `type` to the given profile, centered on `at` (display-local points), or with
 * `"free"`, in the first open space on the display (left to right, top to bottom).
 */
export function addWidget(
  state: TalosState,
  profileKey: string,
  type: string,
  display: Display,
  at: { x: number; y: number } | "free",
  id = newWidgetId(type),
): { state: TalosState; id: string } {
  const d = registry[type].defaults;
  const def: WidgetDef = { id, type, title: d.title, config: structuredClone(d.config) };
  const profile = state.profiles[profileKey];
  const spot = at === "free" ? freeSpot(profile.layout, display.uuid, display, d.w, d.h) : null;
  const placement: Placement = spot
    ? { display: display.uuid, ...spot, w: d.w, h: d.h }
    : newWidgetPlacement(type, display, at === "free" ? { x: display.w / 2, y: 160 } : at);
  return {
    id,
    state: {
      ...state,
      widgets: { ...state.widgets, [id]: def },
      profiles: { ...state.profiles, [profileKey]: { ...profile, layout: { ...profile.layout, [id]: placement } } },
    },
  };
}

/** Everything needed to undo a delete: the widget and where it sat in every profile. */
export type Removed = { def: WidgetDef; placements: Record<string, Placement> };

/** `removed` is null if the widget was already gone. */
export function removeWidget(state: TalosState, id: string): { state: TalosState; removed: Removed | null } {
  if (!state.widgets[id]) return { state, removed: null };
  const { [id]: def, ...widgets } = state.widgets;
  const placements: Record<string, Placement> = {};
  const profiles = Object.fromEntries(
    Object.entries(state.profiles).map(([k, p]) => {
      const { [id]: placement, ...layout } = p.layout;
      if (placement) placements[k] = placement;
      return [k, { ...p, layout }];
    }),
  );
  return { state: { ...state, widgets, profiles }, removed: { def, placements } };
}

export function restoreWidget(state: TalosState, { def, placements }: Removed): TalosState {
  const profiles = Object.fromEntries(
    Object.entries(state.profiles).map(([k, p]) =>
      placements[k] ? [k, { ...p, layout: { ...p.layout, [def.id]: placements[k] } }] : [k, p],
    ),
  );
  return { ...state, widgets: { ...state.widgets, [def.id]: def }, profiles };
}

/** Each profile and whether `id` shows there. `locked`: the last one showing it, so it can't be unchecked. */
export function profileChoices(state: TalosState, id: string) {
  const profiles = Object.values(state.profiles);
  const showing = profiles.filter((p) => !p.layout[id]?.hidden).length;
  return profiles.map((p) => {
    const shown = !p.layout[id]?.hidden;
    return { key: p.key, label: profileLabel(p), shown, locked: shown && showing === 1 };
  });
}

/** Show or hide a widget on one profile, which needn't be active. */
export function setProfileVisible(state: TalosState, id: string, key: string, visible: boolean): TalosState {
  const choice = profileChoices(state, id).find((c) => c.key === key);
  if (!choice || choice.shown === visible || choice.locked) return state;
  const profile = state.profiles[key];
  // A profile that hasn't been active since the widget was added has no placement for it yet.
  const [uuid, display] = Object.entries(profile.displays)[0];
  const { hidden: _, ...placement } = profile.layout[id] ?? defaultPlacement(profile.layout, uuid, display);
  const next = visible ? placement : { ...placement, hidden: true };
  return { ...state, profiles: { ...state.profiles, [key]: { ...profile, layout: { ...profile.layout, [id]: next } } } };
}

export function deleteProfile(state: TalosState, key: string): TalosState {
  if (key === state.active) return state;
  const { [key]: _, ...profiles } = state.profiles;
  return { ...state, profiles };
}

// The updaters below leave state as is when their widget or profile is gone: update() re-applies
// them to newer state after a conflict, and another window may have deleted it meanwhile.

export function updateWidget(state: TalosState, id: string, fn: (def: WidgetDef) => WidgetDef): TalosState {
  const def = state.widgets[id];
  return def ? { ...state, widgets: { ...state.widgets, [id]: fn(def) } } : state;
}

export function updateLayout(
  state: TalosState,
  key: string,
  fn: (layout: Record<string, Placement>, displays: Profile["displays"]) => Record<string, Placement>,
): TalosState {
  const p = state.profiles[key];
  return p ? { ...state, profiles: { ...state.profiles, [key]: { ...p, layout: fn(p.layout, p.displays) } } } : state;
}

export function updatePlacement(state: TalosState, key: string, id: string, fn: (p: Placement) => Placement): TalosState {
  if (!state.profiles[key]?.layout[id]) return state;
  return updateLayout(state, key, (layout) => ({ ...layout, [id]: fn(layout[id]) }));
}

export function renameProfile(state: TalosState, key: string, name: string): TalosState {
  const p = state.profiles[key];
  return p ? { ...state, profiles: { ...state.profiles, [key]: { ...p, name } } } : state;
}
