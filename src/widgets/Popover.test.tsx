// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { useOverlayRects } from "../sdk/overlays";
import { Popover, placePopover } from "./Popover";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("Popover", () => {
  it("reports its hit rect without re-render loops, and removes it on close", () => {
    const errors: unknown[] = [];
    let rects: unknown[] = [];
    // Like App: re-renders the popover (with new children) whenever overlay rects change.
    function Host({ open }: { open: boolean }) {
      rects = useOverlayRects();
      return open ? (
        <Popover frame={{ x: 100, y: 100, w: 200, h: 300 }} anchor={{ x: 100, y: 150, w: 200, h: 30 }} onClose={() => {}}>
          <span>details</span>
        </Popover>
      ) : null;
    }
    const root = createRoot(document.body.appendChild(document.createElement("div")), {
      onUncaughtError: (e) => errors.push(e),
    });
    act(() => root.render(<Host open />));
    expect(errors).toEqual([]);
    expect(document.querySelector(".popover")?.textContent).toContain("details");
    expect(rects).toHaveLength(1);
    act(() => root.render(<Host open={false} />));
    expect(rects).toEqual([]);
  });

  it("stays above the Dock when opened low on the screen", () => {
    const frame = { x: 100, y: 0, w: 300, h: 900 };
    const anchor = { x: 100, y: 700, w: 300, h: 30 };
    // 1000px window, usable area ends at 920 (Dock below): a 500px popover moves up to end at 912.
    expect(placePopover(frame, anchor, { w: 400, h: 500 }, { w: 1600, bottom: 920 })).toMatchObject({ left: 414, top: 412 });
    // Too tall to fit: pinned to the top margin rather than pushed off screen.
    expect(placePopover(frame, anchor, { w: 400, h: 1200 }, { w: 1600, bottom: 920 }).top).toBe(8);
  });

  it("points its arrow at the anchor from the side facing the widget", () => {
    const frame = { x: 100, y: 0, w: 300, h: 900 };
    const anchor = { x: 100, y: 200, w: 300, h: 40 };
    // Right of the widget: arrow on the popover's left edge, at the anchor's middle (20) but clear of the corner (22).
    expect(placePopover(frame, anchor, { w: 400, h: 300 }, { w: 1600, bottom: 920 }).arrow).toEqual({ side: "left", y: 22 });
    // No room on the right: placed left of the widget, arrow on its right edge.
    expect(placePopover(frame, anchor, { w: 400, h: 300 }, { w: 700, bottom: 920 }).arrow.side).toBe("right");
    // Pushed up above the Dock: the arrow still points at the anchor, but stays clear of the corners.
    const low = { ...anchor, y: 890 };
    expect(placePopover(frame, low, { w: 400, h: 300 }, { w: 1600, bottom: 920 }).arrow.y).toBe(278);
  });
});
