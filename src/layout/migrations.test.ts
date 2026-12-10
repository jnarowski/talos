import { describe, expect, it } from "vitest";
import { CURRENT_VERSION, migrate } from "./migrations";

const v1 = {
  version: 1,
  profiles: {},
  widgets: {
    n: { id: "n", type: "note", title: "N", props: { html: "<p>x</p>", color: "pink" } },
    c: { id: "c", type: "clock", title: "C", props: { zones: [{ label: "UTC", tz: "UTC" }] } },
    s: { id: "s", type: "status", title: "S", props: { url: "u", intervalMs: 60000 } },
  },
};

describe("migrations", () => {
  it("upgrades v1 to current", () => {
    const s = migrate(structuredClone(v1));
    expect(s.version).toBe(CURRENT_VERSION);
    expect(s.widgets.n).toEqual({ id: "n", type: "note", title: "N", config: { html: "<p>x</p>", color: "pink" } });
    expect(s.widgets.c.config.zones).toEqual(["UTC"]);
    expect(s.widgets.s.config).toEqual({ url: "u", intervalSec: 60 });
  });

  it("turns v2 markdown widgets into obsidian notes", () => {
    const v2 = {
      version: 2,
      profiles: {},
      widgets: {
        m: { id: "m", type: "markdown", title: "M", config: { path: "/v/a.md" } },
        n: { id: "n", type: "note", title: "N", config: { html: "" } },
      },
    };
    const s = migrate(structuredClone(v2));
    expect(s.widgets.m).toEqual({ id: "m", type: "obsidian", title: "M", config: { path: "/v/a.md" } });
    expect(s.widgets.n.type).toBe("note");
  });

  it("leaves current documents alone", () => {
    const doc = { version: CURRENT_VERSION, widgets: {}, profiles: {} };
    expect(migrate(doc)).toBe(doc);
  });

  it("refuses documents from a newer app", () => {
    expect(() => migrate({ version: CURRENT_VERSION + 1 })).toThrow(/newer/);
  });
});
