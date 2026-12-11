import { describe, expect, it } from "vitest";
import { type TalosState, type Display, ensureProfile, profileKey } from "./profiles";
import { addWidget, deleteProfile, profileChoices, removeWidget, renameProfile, restoreWidget, setProfileVisible, updateLayout, updatePlacement, updateWidget } from "./widgets";

const main: Display = { uuid: "MAIN", main: true, x: 0, y: 0, w: 3000, h: 1700 };
const laptop: Display = { uuid: "LAPTOP", main: true, x: 0, y: 0, w: 1500, h: 1000 };

function twoProfiles() {
  let s: TalosState = { version: 1, widgets: {}, profiles: {} };
  s = ensureProfile(s, [laptop]).state;
  s = ensureProfile(s, [main]).state; // active = MAIN
  return s;
}

describe("widgets", () => {
  it("adds a widget centered at the point, clamped to the display", () => {
    const s = twoProfiles();
    const { state, id } = addWidget(s, profileKey([main]), "note", main, { x: 2990, y: 10 }, "n1");
    expect(id).toBe("n1");
    expect(state.widgets.n1.title).toBe("Note");
    const p = state.profiles.MAIN.layout.n1;
    expect(p.display).toBe("MAIN");
    expect(p.x + p.w).toBeLessThanOrEqual(3000);
  });

  it("new widget props are not shared with registry defaults", () => {
    const { state } = addWidget(twoProfiles(), "MAIN", "clock", main, { x: 500, y: 500 }, "c1");
    (state.widgets.c1.config.zones as unknown[]).push("x");
    const again = addWidget(twoProfiles(), "MAIN", "clock", main, { x: 500, y: 500 }, "c2");
    expect(again.state.widgets.c2.config.zones).toEqual([]);
  });

  it("remove + restore round-trips across all profiles", () => {
    let s = addWidget(twoProfiles(), "MAIN", "note", main, { x: 500, y: 500 }, "n1").state;
    s = ensureProfile({ ...s, active: "MAIN" }, [laptop]).state; // n1 gets a laptop placement too
    const { state: removed, removed: r } = removeWidget(s, "n1");
    expect(removed.widgets.n1).toBeUndefined();
    expect(removed.profiles.MAIN.layout.n1).toBeUndefined();
    expect(removed.profiles.LAPTOP.layout.n1).toBeUndefined();
    expect(restoreWidget(removed, r!)).toEqual(s);
  });

  it("each add creates a separate instance with its own id and config", () => {
    let s = twoProfiles();
    const a = addWidget(s, "MAIN", "status", main, { x: 500, y: 500 });
    const b = addWidget(a.state, "MAIN", "status", main, { x: 600, y: 600 });
    expect(a.id).not.toBe(b.id);
    s = b.state;
    s.widgets[a.id].config.url = "https://status.openai.com/api/v2/summary.json";
    expect(s.widgets[b.id].config.url).toBe("https://www.githubstatus.com/api/v2/summary.json");
    expect(Object.keys(s.profiles.MAIN.layout)).toEqual(expect.arrayContaining([a.id, b.id]));
  });

  it("cannot delete the active profile", () => {
    const s = twoProfiles();
    expect(deleteProfile(s, "MAIN")).toBe(s);
    expect(Object.keys(deleteProfile(s, "LAPTOP").profiles)).toEqual(["MAIN"]);
  });

  it("shows a new widget on every profile by default", () => {
    const { state } = addWidget(twoProfiles(), "MAIN", "note", main, "free", "n1");
    expect(profileChoices(state, "n1").map((c) => c.shown)).toEqual([true, true]);
  });

  it("hides on a profile that has no placement yet, and remembers the spot when shown again", () => {
    const { state } = addWidget(twoProfiles(), "MAIN", "note", main, "free", "n1");
    expect(state.profiles.LAPTOP.layout.n1).toBeUndefined();
    const hidden = setProfileVisible(state, "n1", "LAPTOP", false);
    const { hidden: flag, ...spot } = hidden.profiles.LAPTOP.layout.n1;
    expect(flag).toBe(true);
    expect(spot.display).toBe("LAPTOP");
    expect(setProfileVisible(hidden, "n1", "LAPTOP", true).profiles.LAPTOP.layout.n1).toEqual(spot);
    expect(hidden.profiles.MAIN.layout.n1.hidden).toBeUndefined();
  });

  it("keeps a hidden widget hidden when its profile becomes active again", () => {
    const { state } = addWidget(twoProfiles(), "MAIN", "note", main, "free", "n1");
    const { profile } = ensureProfile(setProfileVisible(state, "n1", "LAPTOP", false), [laptop]);
    expect(profile.layout.n1.hidden).toBe(true);
  });

  it("won't hide a widget from its last profile", () => {
    const { state } = addWidget(twoProfiles(), "MAIN", "note", main, "free", "n1");
    const one = setProfileVisible(state, "n1", "LAPTOP", false);
    expect(profileChoices(one, "n1").find((c) => c.key === "MAIN")?.locked).toBe(true);
    expect(setProfileVisible(one, "n1", "MAIN", false)).toBe(one);
  });

  it("new widgets can use the space a hidden widget left", () => {
    const first = addWidget(twoProfiles(), "MAIN", "note", main, "free", "n1").state;
    const spot = first.profiles.MAIN.layout.n1;
    const hidden = setProfileVisible(first, "n1", "MAIN", false);
    const { state } = addWidget(hidden, "MAIN", "note", main, "free", "n2");
    expect(state.profiles.MAIN.layout.n2).toMatchObject({ x: spot.x, y: spot.y });
  });
});

// update() re-applies these to newer state after a conflict, when the widget or profile may be gone.
describe("updaters on something deleted meanwhile", () => {
  const s = addWidget(twoProfiles(), "MAIN", "note", main, { x: 500, y: 500 }, "n1").state;

  it("change a widget that exists", () => {
    expect(updateWidget(s, "n1", (d) => ({ ...d, title: "T" })).widgets.n1.title).toBe("T");
    expect(updatePlacement(s, "MAIN", "n1", (p) => ({ ...p, pinned: true })).profiles.MAIN.layout.n1.pinned).toBe(true);
    expect(renameProfile(s, "MAIN", "Desk").profiles.MAIN.name).toBe("Desk");
  });

  it("leave state as is", () => {
    const fail = () => {
      throw new Error("called");
    };
    expect(updateWidget(s, "gone", fail)).toBe(s);
    expect(updatePlacement(s, "MAIN", "gone", fail)).toBe(s);
    expect(updatePlacement(s, "GONE", "n1", fail)).toBe(s);
    expect(updateLayout(s, "GONE", fail)).toBe(s);
    expect(renameProfile(s, "GONE", "x")).toBe(s);
    expect(removeWidget(s, "gone")).toEqual({ state: s, removed: null });
  });
});
