import { useEffect, useRef, useState } from "react";
import { emit } from "@tauri-apps/api/event";
import { subscribe } from "./events";
import type { Rect } from "./overlays";

/**
 * A popover request. Popovers render in the display's always-on-top window (so they float above
 * other apps even for desktop-layer widgets), using the widget type's `popover` component.
 * Rects are window coordinates; both layers' windows cover the same display frame.
 */
/** `key` is the item the popover is for; the host keys the content by owner and key, so each item gets fresh state. */
export type PopoverRequest = { owner: string; key: string; display: string; type: string; data: unknown; frame: Rect; anchor: Rect };

const toRect = (r: DOMRect): Rect => ({ x: r.left, y: r.top, w: r.width, h: r.height });

// Same as useTalos's `myDisplay`, read lazily: importing useTalos here would pull the store (and
// its window globals) into every widget module, breaking non-DOM tests and risking import cycles.
const windowDisplay = () => new URLSearchParams(location.search).get("display") ?? "";

/**
 * Widget side: which of this widget's items has its popover open, plus open/close.
 * At most one popover is open at a time; opening one elsewhere clears this widget's.
 */
export function usePopover(type: string) {
  const [owner] = useState(() => crypto.randomUUID());
  const [openKey, setOpenKey] = useState<string | null>(null);

  useEffect(() => {
    const offs = [
      subscribe<PopoverRequest>("popover", (r) => r.owner !== owner && setOpenKey(null)),
      subscribe<string>("popover-close", (o) => o === owner && setOpenKey(null)),
    ];
    return () => offs.forEach((f) => f());
  }, [owner]);

  // Don't leave a popover behind when the widget goes away.
  useEffect(() => () => void emit("popover-close", owner), [owner]);

  const open = (key: string, anchor: HTMLElement, data: unknown) => {
    const frame = (anchor.closest(".widget") ?? anchor).getBoundingClientRect();
    setOpenKey(key);
    emit("popover", {
      owner,
      key,
      display: windowDisplay(),
      type,
      data,
      frame: toRect(frame),
      anchor: toRect(anchor.getBoundingClientRect()),
    } satisfies PopoverRequest);
  };
  const close = () => {
    setOpenKey(null);
    emit("popover-close", owner);
  };
  return { openKey, open, close };
}

/** Top-layer side: the popover currently shown on `display`, if any. Pass `enabled` only in the top layer. */
export function useShownPopover(display: string, enabled: boolean): [PopoverRequest | null, () => void] {
  const [shown, setShown] = useState<PopoverRequest | null>(null);
  const shownRef = useRef(shown);
  shownRef.current = shown;
  useEffect(() => {
    if (!enabled) return;
    const offs = [
      subscribe<PopoverRequest>("popover", (r) => setShown(r.display === display ? r : null)),
      subscribe<string>("popover-close", (o) => setShown((s) => (s?.owner === o ? null : s))),
      // Lowering the dashboard closes the popover, and tells its widget so it clears its open item.
      subscribe<boolean>("raised", (raised) => {
        if (raised || !shownRef.current) return;
        emit("popover-close", shownRef.current.owner);
        setShown(null);
      }),
    ];
    return () => offs.forEach((f) => f());
  }, [display, enabled]);
  const close = () => shown && emit("popover-close", shown.owner);
  return [shown, close];
}
