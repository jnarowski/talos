// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { type Rect, setOverlayRect, useOverlayRects } from "./overlays";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("overlay rects", () => {
  it("adds, ignores identical re-reports, and removes", () => {
    let renders = 0;
    let rects: Rect[] = [];
    function Probe() {
      renders++;
      rects = useOverlayRects();
      return null;
    }
    act(() => createRoot(document.createElement("div")).render(<Probe />));
    act(() => setOverlayRect("p", { x: 1, y: 2, w: 3, h: 4 }));
    expect(rects).toEqual([{ x: 1, y: 2, w: 3, h: 4 }]);
    const before = renders;
    act(() => setOverlayRect("p", { x: 1, y: 2, w: 3, h: 4 }));
    expect(renders).toBe(before);
    act(() => setOverlayRect("p", null));
    expect(rects).toEqual([]);
  });
});
