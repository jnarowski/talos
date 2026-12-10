import { describe, expect, it, vi } from "vitest";
import { withCustom } from "./custom";
import type { WidgetModule } from "./types";

const mod = (type: string, name = type): WidgetModule => ({
  type,
  name,
  icon: "x",
  description: "",
  look: "panel",
  defaults: { title: name, w: 100, h: 100, config: {} },
  component: () => null,
});

describe("withCustom", () => {
  it("appends custom widgets after the built-ins, by name", () => {
    const out = withCustom([mod("clock")], { "/custom-widgets/b/index.tsx": mod("b", "Zeta"), "/custom-widgets/a/index.tsx": mod("a", "Alpha") });
    expect(out.map((m) => m.type)).toEqual(["clock", "a", "b"]);
  });

  it("skips modules that aren't widgets and types that are taken", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const out = withCustom([mod("clock")], {
      "/custom-widgets/bad/index.tsx": { name: "No type" },
      "/custom-widgets/none/index.tsx": undefined,
      "/custom-widgets/dup/index.tsx": mod("clock", "Other clock"),
      "/custom-widgets/ok/index.tsx": mod("ok"),
      "/custom-widgets/ok2/index.tsx": mod("ok", "Second ok"),
    });
    expect(out.map((m) => m.name)).toEqual(["clock", "ok"]);
    expect(error).toHaveBeenCalledTimes(4);
    error.mockRestore();
  });
});
