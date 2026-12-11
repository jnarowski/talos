import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { currentMonitor } from "@tauri-apps/api/window";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { type Rect, setOverlayRect } from "../sdk/overlays";

const GAP = 8;
const MARGIN = 8;

/**
 * Where the popover goes: right of `frame` if it fits, else its left; top aligned with `anchor`, pushed
 * up so the bottom stays above `bottom` (the usable area's bottom, i.e. the top of the Dock).
 */
export function placePopover(frame: Rect, anchor: Rect, size: { w: number; h: number }, view: { w: number; bottom: number }) {
  const right = frame.x + frame.w + GAP;
  const left = right + size.w + MARGIN <= view.w ? right : Math.max(MARGIN, frame.x - GAP - size.w);
  const top = Math.max(MARGIN, Math.min(anchor.y, view.bottom - size.h - MARGIN));
  return { left, top };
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
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const bottom = useUsableBottom();

  useLayoutEffect(() => {
    const el = ref.current!;
    const place = () => {
      const { width: w, height: h } = el.getBoundingClientRect();
      const { left, top } = placePopover(frame, anchor, { w, h }, { w: window.innerWidth, bottom });
      setPos((p) => (p?.left === left && p.top === top ? p : { left, top }));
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
  }, [frame, anchor, children, bottom, width, id]);
  // Remove the hit rect only on unmount: removing it on every re-measure re-renders App, which
  // re-renders this popover with new children, which re-measures: an infinite loop.
  useLayoutEffect(() => () => setOverlayRect(id, null), [id]);

  return (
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
  );
}
