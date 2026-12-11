import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { currentMonitor } from "@tauri-apps/api/window";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { type Rect, setOverlayRect } from "../sdk/overlays";

/** Room between the widget and the popover for the arrow (which sticks out about 11px). */
const GAP = 14;
const MARGIN = 8;
/** How far the arrow's middle stays from the popover's top and bottom, clear of the rounded corners. */
const ARROW_INSET = 22;

type Placement = { left: number; top: number; arrow: { side: "left" | "right"; y: number } };

/**
 * Where the popover goes: right of `frame` if it fits, else its left; top aligned with `anchor`, pushed
 * up so the bottom stays above `bottom` (the usable area's bottom, i.e. the top of the Dock).
 * The arrow sits on the edge facing the widget, level with the middle of `anchor` (y is from the popover's top).
 */
export function placePopover(frame: Rect, anchor: Rect, size: { w: number; h: number }, view: { w: number; bottom: number }): Placement {
  const right = frame.x + frame.w + GAP;
  const fitsRight = right + size.w + MARGIN <= view.w;
  const left = fitsRight ? right : Math.max(MARGIN, frame.x - GAP - size.w);
  const top = Math.max(MARGIN, Math.min(anchor.y, view.bottom - size.h - MARGIN));
  const y = Math.min(Math.max(anchor.y + anchor.h / 2 - top, ARROW_INSET), size.h - ARROW_INSET);
  return { left, top, arrow: { side: fitsRight ? "left" : "right", y } };
}

/** Bottom of the display's usable area in window coordinates: above the Dock. The window height until known. */
function useUsableBottom() {
  const [bottom, setBottom] = useState<number | null>(null);
  useEffect(() => {
    currentMonitor()
      .then((m) => m && setBottom((m.workArea.position.y - m.position.y + m.workArea.size.height) / m.scaleFactor))
      .catch(() => {});
  }, []);
  return bottom ?? window.innerHeight;
}

/**
 * A panel beside a widget (`frame`): to its right if it fits, else its left, vertically aligned
 * with `anchor` and kept on screen. Reported as a hit rect so it's clickable on the click-through canvas.
 */
export function Popover({
  frame,
  anchor,
  onClose,
  width,
  children,
}: {
  frame: Rect;
  anchor: Rect;
  onClose: () => void;
  /** Overrides the default width from `.popover`. */
  width?: number;
  children: ReactNode;
}) {
  const id = useId();
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<(Placement & { w: number }) | null>(null);
  const bottom = useUsableBottom();

  useLayoutEffect(() => {
    const el = ref.current!;
    const place = () => {
      const { width: w, height: h } = el.getBoundingClientRect();
      const { left, top, arrow } = placePopover(frame, anchor, { w, h }, { w: window.innerWidth, bottom });
      setPos((p) =>
        p?.left === left && p.top === top && p.w === w && p.arrow.side === arrow.side && p.arrow.y === arrow.y
          ? p
          : { left, top, w, arrow },
      );
      setOverlayRect(id, { x: left, y: top, w, h });
    };
    place();
    // Contents can grow without a render here, like a chat reply being written.
    // Placed on the next frame: moving it while sizes are being reported makes the browser log an error.
    let frameId = 0;
    const resized = new ResizeObserver(() => {
      cancelAnimationFrame(frameId);
      frameId = requestAnimationFrame(place);
    });
    resized.observe(el);
    return () => {
      resized.disconnect();
      cancelAnimationFrame(frameId);
    };
  }, [frame, anchor, children, bottom, width]);
  // Remove the hit rect only on unmount: removing it on every re-measure re-renders App, which
  // re-renders this popover with new children, which re-measures: an infinite loop.
  useLayoutEffect(() => () => setOverlayRect(id, null), [id]);

  return (
    <>
    {pos && (
      <div
        className={`popover-arrow popover-arrow-${pos.arrow.side}`}
        style={{ left: pos.arrow.side === "left" ? pos.left : pos.left + pos.w, top: pos.top + pos.arrow.y }}
      />
    )}
    <div
      ref={ref}
      className="popover"
      style={{ width, ...(pos ? { left: pos.left, top: pos.top, maxHeight: `min(60vh, ${bottom - 2 * MARGIN}px)` } : { visibility: "hidden" }) }}
      onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), onClose())}
    >
      {/* Centered on the title's first line, with the icon's edge on the content's right edge. */}
      <Button
        variant="ghost"
        size="icon-xs"
        className="popover-close absolute top-3 right-[9px] z-2 cursor-pointer appearance-none border-0 bg-transparent p-0 text-muted-foreground hover:text-foreground"
        title="Close"
        aria-label="Close"
        onClick={onClose}
      >
        <X className="size-3.5" />
      </Button>
      {children}
    </div>
    </>
  );
}
