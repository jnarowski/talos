import { describe, expect, it } from "vitest";
import { type TalosState, type Display, type Placement, dropPlacement, ensureProfile, profileKey, profileLabel, visibleOnSpace } from "./profiles";

const main: Display = { uuid: "MAIN", main: true, x: 0, y: 0, w: 3000, h: 1700 };
const side: Display = { uuid: "SIDE", main: false, x: 3000, y: 0, w: 2560, h: 1440 };
const laptop: Display = { uuid: "LAPTOP", main: true, x: 0, y: 0, w: 1500, h: 1000 };

const widgets = {
  a: { id: "a", type: "note" as const, title: "A", config: {} },
  b: { id: "b", type: "note" as const, title: "B", config: {} },
};
const empty: TalosState = { version: 1, widgets, profiles: {} };

function homeState(): TalosState {
  const { state } = ensureProfile(empty, [main, side]);
  const key = profileKey([main, side]);
  state.profiles[key].layout = {
    a: { display: "MAIN", x: 100, y: 100, w: 200, h: 200 },
    b: { display: "SIDE", x: 2000, y: 1000, w: 300, h: 200 },
  };
  return state;
}

describe("profiles", () => {
  it("key is order-independent", () => {
    expect(profileKey([main, side])).toBe(profileKey([side, main]));
  });

  it("first profile is named Home and places all widgets on the main display", () => {
    const { profile, changed } = ensureProfile(empty, [main, side]);
    expect(changed).toBe(true);
    expect(profile.name).toBe("Home");
    expect(Object.values(profile.layout).every((p) => p.display === "MAIN")).toBe(true);
  });

  it("known profile is returned unchanged", () => {
    const s = homeState();
    const { changed, profile } = ensureProfile(s, [main, side]);
    expect(changed).toBe(false);
    expect(profile.layout.b.display).toBe("SIDE");
  });

  it("unseen setup derives a new profile, moving widgets from missing displays onto main", () => {
    const s = homeState();
    const { state, profile } = ensureProfile(s, [laptop]);
    expect(profile.name).toBe("Profile 2");
    expect(profile.layout.a.display).toBe("LAPTOP");
    expect(profile.layout.b.display).toBe("LAPTOP");
    // b scaled from side (2560 wide) to laptop (1500 wide) and kept on-screen
    expect(profile.layout.b.x + profile.layout.b.w).toBeLessThanOrEqual(1500);
    expect(profile.layout.b.y + profile.layout.b.h).toBeLessThanOrEqual(1000);
    // Home is untouched, so replugging restores it exactly
    expect(state.profiles[profileKey([main, side])].layout.b).toEqual(s.profiles[profileKey([main, side])].layout.b);
  });

  it("returning to a known setup restores its layout", () => {
    const s = ensureProfile(homeState(), [laptop]).state;
    const { profile } = ensureProfile(s, [main, side]);
    expect(profile.name).toBe("Home");
    expect(profile.layout.b).toEqual({ display: "SIDE", x: 2000, y: 1000, w: 300, h: 200 });
  });

  it("resolution change rescales positions on that display", () => {
    const smallerSide = { ...side, w: 1280, h: 720 };
    const { profile, changed } = ensureProfile(homeState(), [main, smallerSide]);
    expect(changed).toBe(true);
    expect(profile.layout.b.display).toBe("SIDE");
    expect(profile.layout.b.x + profile.layout.b.w).toBeLessThanOrEqual(1280);
    expect(profile.layout.a).toEqual({ display: "MAIN", x: 100, y: 100, w: 200, h: 200 });
  });

  it("pins survive a resolution change", () => {
    const s = homeState();
    s.profiles[profileKey([main, side])].layout.b.pinned = true;
    const { profile } = ensureProfile(s, [main, { ...side, w: 1280, h: 720 }]);
    expect(profile.layout.b.pinned).toBe(true);
  });

  it("a new setup keeps pins only for widgets that stay on their display", () => {
    const s = homeState();
    const home = s.profiles[profileKey([main, side])].layout;
    home.a.pinned = true;
    home.b.pinned = true;
    const mainOnly = ensureProfile(s, [main]).profile;
    expect(mainOnly.layout.a.pinned).toBe(true); // still on MAIN
    expect(mainOnly.layout.b.pinned).toBeUndefined(); // moved off SIDE: would cover apps on main
  });

  it("drop lands on the display under the pointer, in its local coords, snapped", () => {
    const p = dropPlacement([main, side], { x: 3105, y: 47, w: 200, h: 100 }, { x: 3150, y: 60 });
    expect(p).toEqual({ display: "SIDE", x: 112, y: 50, w: 200, h: 100 });
  });

  it("keeps dropped widgets below the top inset", () => {
    const p = dropPlacement([main, side], { x: 3105, y: 5, w: 200, h: 100 }, { x: 3150, y: 60 });
    expect(p.y).toBe(50);
  });

  it("drop keeps the widget fully on-screen", () => {
    const p = dropPlacement([main, side], { x: 2950, y: 0, w: 200, h: 100 }, { x: 2990, y: 10 });
    expect(p).toEqual({ display: "MAIN", x: 2800, y: 50, w: 200, h: 100 });
  });
});

describe("visibleOnSpace", () => {
  const at = (space?: string): Placement => ({ display: "MAIN", x: 0, y: 0, w: 100, h: 100, ...(space != null && { space }) });
  const spaces = { current: "one", all: ["", "one", "two"] };

  it("shows unscoped widgets on every Space", () => {
    expect(visibleOnSpace(at(), spaces)).toBe(true);
  });

  it("shows a scoped widget only on its Space", () => {
    expect(visibleOnSpace(at("one"), spaces)).toBe(true);
    expect(visibleOnSpace(at("two"), spaces)).toBe(false);
  });

  it("treats the first desktop's empty uuid as a real Space", () => {
    expect(visibleOnSpace(at(""), spaces)).toBe(false);
    expect(visibleOnSpace(at(""), { ...spaces, current: "" })).toBe(true);
  });

  it("falls back to every Space when its Space was deleted or Spaces are unknown", () => {
    expect(visibleOnSpace(at("gone"), spaces)).toBe(true);
    expect(visibleOnSpace(at("two"), undefined)).toBe(true);
  });
});

describe("space scoping across profiles", () => {
  const scoped = () => {
    const state = homeState();
    const layout = state.profiles[profileKey([main, side])].layout;
    layout.a.space = "";
    layout.b.space = "side-space";
    return state;
  };

  it("keeps the Space when a new profile keeps the widget's display", () => {
    const { profile } = ensureProfile(scoped(), [main]);
    expect(profile.layout.a.space).toBe("");
  });

  it("drops the Space when the widget moves to another display", () => {
    const { profile } = ensureProfile(scoped(), [main]);
    expect(profile.layout.b.display).toBe("MAIN");
    expect(profile.layout.b.space).toBeUndefined();
  });

  it("gives widgets added on another profile separate open spots", () => {
    const s = homeState();
    const laptopState = ensureProfile(s, [laptop]).state;
    const back = ensureProfile(laptopState, [main, side]).state;
    const extra = { c: { ...widgets.a, id: "c" }, d: { ...widgets.a, id: "d" } };
    const { profile } = ensureProfile({ ...back, widgets: { ...back.widgets, ...extra } }, [laptop]);
    const { c, d } = profile.layout;
    expect(c.display).toBe("LAPTOP");
    expect(c.x === d.x && c.y === d.y).toBe(false);
  });

  it("new profiles copy hidden from the active one", () => {
    const s = homeState();
    s.profiles[profileKey([main, side])].layout.a.hidden = true;
    const { profile } = ensureProfile(s, [laptop]);
    expect(profile.layout.a.hidden).toBe(true);
    expect(profile.layout.b.hidden).toBeUndefined();
  });

  it("remembers display names for labels, and keeps them when a read has none", () => {
    const named = { ...laptop, name: "Built-in" };
    const first = ensureProfile({ ...empty, profiles: {} }, [named]);
    expect(profileLabel(first.profile)).toBe("Home (Built-in)");
    const again = ensureProfile(first.state, [laptop]);
    expect(again.changed).toBe(false);
    expect(profileLabel(again.profile)).toBe("Home (Built-in)");
  });

  it("backfills display names on existing profiles", () => {
    const s = ensureProfile(empty, [laptop]).state;
    expect(profileLabel(s.profiles.LAPTOP)).toBe("Home");
    const { profile, changed } = ensureProfile(s, [{ ...laptop, name: "Built-in" }]);
    expect(changed).toBe(true);
    expect(profileLabel(profile)).toBe("Home (Built-in)");
  });
});
