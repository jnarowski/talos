import { describe, expect, it } from "vitest";
import { MIN_H, MIN_W, dragBox, snap } from "./grid";

describe("grid", () => {
  it("snaps to nearest grid line", () => {
    expect(snap(7)).toBe(0);
    expect(snap(9)).toBe(16);
    expect(snap(-9)).toBe(-16);
  });

  it("move snaps position and keeps size", () => {
    expect(dragBox({ x: 20, y: 40, w: 200, h: 100 }, "move", 33, -7)).toEqual({ x: 48, y: 32, w: 200, h: 100 });
  });

  it("resize snaps the bottom-right edge and respects minimums", () => {
    expect(dragBox({ x: 20, y: 20, w: 200, h: 100 }, "resize", 47, 8)).toEqual({ x: 20, y: 20, w: 252, h: 108 });
    expect(dragBox({ x: 20, y: 20, w: 200, h: 100 }, "resize", -500, -500)).toEqual({ x: 20, y: 20, w: MIN_W, h: MIN_H });
  });
});
