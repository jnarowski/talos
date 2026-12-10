import { describe, expect, it } from "vitest";
import { alignRows, fillColumn, freeSpot } from "./arrange";
import type { Placement } from "./profiles";

const at = (display: string, x: number, y: number, w: number, h: number): Placement => ({ display, x, y, w, h });
const displays = { A: { w: 1000, h: 800 }, B: { w: 500, h: 400 } };

describe("alignRows", () => {
  it("splits each row evenly and stacks rows one gap apart, keeping heights", () => {
    const layout = {
      a: at("A", 0, 100, 200, 100),
      b: at("A", 300, 120, 200, 150), // staggered, same row
      c: at("A", 600, 90, 200, 100),
      d: at("A", 0, 400, 200, 80),
      e: at("A", 400, 410, 200, 80),
    };
    const out = alignRows(layout, displays);
    // row 1: (1000 - 32 - 32) / 3 = 312
    expect(out.a).toMatchObject({ x: 16, y: 50, w: 312, h: 100 });
    expect(out.b).toMatchObject({ x: 344, y: 50, w: 312, h: 150 });
    expect(out.c).toMatchObject({ x: 672, y: 50, w: 312, h: 100 });
    // row 2 starts below the tallest in row 1: 50 + 150 + 16
    expect(out.d).toMatchObject({ x: 16, y: 216, w: 476, h: 80 });
    expect(out.e).toMatchObject({ x: 508, y: 216, w: 476, h: 80 });
  });

  it("makes each whole row span the given fraction of the screen", () => {
    const layout = {
      a: at("A", 0, 100, 200, 100),
      b: at("A", 300, 100, 200, 100),
      c: at("A", 0, 400, 200, 80),
    };
    // Full span is 968 (+ one gap per column), so ½ spans 476 — the same as one of two halves.
    const out = alignRows(layout, displays, 1 / 2);
    expect(out.a).toMatchObject({ x: 16, y: 50, w: 230 });
    expect(out.b).toMatchObject({ x: 262, y: 50, w: 230 });
    expect(out.b.x + out.b.w).toBe(492);
    expect(out.c).toMatchObject({ x: 16, y: 166, w: 476 });
  });

  it("leaves displays it wasn't given alone", () => {
    const layout = { c: at("B", 40, 40, 200, 100) };
    expect(alignRows(layout, { A: displays.A })).toEqual(layout);
  });
});

describe("fillColumn", () => {
  it("stacks overlapping widgets to fill the height; others untouched", () => {
    const layout = {
      a: at("A", 100, 100, 200, 100),
      b: at("A", 150, 300, 200, 100),
      c: at("A", 600, 100, 200, 100),
    };
    const out = fillColumn(layout, "a", displays);
    expect(out.a).toMatchObject({ x: 100, y: 50, w: 200, h: 352 });
    expect(out.b).toMatchObject({ x: 150, y: 418, h: 366 });
    expect(out.b.y + out.b.h).toBe(784);
    expect(out.c).toEqual(layout.c);
  });

  it("stops above the Dock when the usable area ends before the display does", () => {
    const layout = { a: at("A", 100, 100, 200, 100), b: at("A", 100, 300, 200, 100) };
    const out = fillColumn(layout, "a", displays, 720);
    expect(out.b.y + out.b.h).toBe(704);
  });
});

describe("freeSpot", () => {
  it("finds the next open space to the right, then below", () => {
    const layout = { a: at("A", 16, 50, 400, 200) };
    expect(freeSpot(layout, "A", displays.A, 300, 100)).toEqual({ x: 432, y: 50 });
    const full = { ...layout, b: at("A", 432, 50, 552, 200) };
    expect(freeSpot(full, "A", displays.A, 300, 100)).toEqual({ x: 16, y: 274 });
  });

  it("returns null when nothing fits", () => {
    expect(freeSpot({ a: at("A", 0, 0, 1000, 800) }, "A", displays.A, 300, 100)).toBeNull();
  });

  it("ignores hidden widgets when arranging and finding space", () => {
    const hidden = { ...at("A", 16, 50, 400, 200), hidden: true };
    expect(freeSpot({ hidden }, "A", displays.A, 300, 100)).toEqual({ x: 16, y: 50 });
    const out = alignRows({ a: at("A", 500, 100, 200, 100), hidden }, displays);
    expect(out.a).toMatchObject({ x: 16, w: 968 });
    expect(out.hidden).toEqual(hidden);
    const column = fillColumn({ a: at("A", 20, 300, 200, 100), hidden }, "a", displays);
    expect(column.hidden).toEqual(hidden);
    expect(column.a.y).toBe(50);
  });
});
