/// <reference types="node" />
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { compile } from "tailwindcss";
import { describe, expect, it } from "vitest";

// While App.css migrates to Tailwind, a hand-written class named like a utility (`grid`, `hidden`, `fixed`, …)
// silently picks up that utility's styles too. This fails the build when one appears.
// Read from disk: Vitest turns `?raw` CSS imports into empty strings.
const legacyCss = ["src/App.css", "src/widgets/picker.css"];
const theme = readFileSync(createRequire(import.meta.url).resolve("tailwindcss/theme.css"), "utf8");

const tailwind = () =>
  compile('@import "tailwindcss/theme"; @tailwind utilities;', {
    loadStylesheet: async (_id, base) => ({ path: "tailwindcss/theme.css", base, content: theme }),
  });

const classesIn = (css: string) => [...new Set([...css.matchAll(/\.([a-zA-Z_][\w-]*)/g)].map((m) => m[1]))];

describe("legacy CSS class names", () => {
  it("catches a utility-named class", async () => {
    expect((await tailwind()).build(["grid"])).toContain(".grid {");
  });

  it("don't collide with Tailwind utilities", async () => {
    const names = legacyCss.flatMap((f) => classesIn(readFileSync(f, "utf8")));
    expect(names.length).toBeGreaterThan(100); // guards against reading nothing
    const out = (await tailwind()).build(names);
    expect(names.filter((n) => out.includes(`.${n} {`))).toEqual([]);
  });
});
