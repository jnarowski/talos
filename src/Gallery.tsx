import { useRef, useState } from "react";
import { registry, widgetTypes } from "./widgets/registry";
import type { WidgetDef } from "./widgets/types";

export type GalleryDragPhase = "move" | "end" | "cancel";

type Props = {
  onAdd: (type: string) => void;
  /** Dragging a card: pointer in window-client coords (may leave this window). */
  onDragNew: (type: string, phase: GalleryDragPhase, pointer: { x: number; y: number }) => void;
  onClose: () => void;
  /** Widgets hidden on the current profile, to bring back. */
  hiddenWidgets: WidgetDef[];
  onShow: (id: string) => void;
};

const DRAG_THRESHOLD = 4;

/** Temporarily left out of the gallery; existing instances keep working. */
const HIDDEN = new Set(["clock", "status"]);

// Widget gallery (like macOS "Edit Widgets"): a sheet at the bottom of the screen,
// opened from the edit bar; it stays open so you can add several widgets. Click Add to drop a
// widget in the middle of this screen, or drag a card onto any monitor to place it exactly.
export function Gallery({ onAdd, onDragNew, onClose, hiddenWidgets, onShow }: Props) {
  const [query, setQuery] = useState("");
  const panel = useRef<HTMLDivElement>(null);
  const drag = useRef<{ type: string; x: number; y: number; moved: boolean } | null>(null);

  const q = query.trim().toLowerCase();
  const types = widgetTypes.filter(
    (m) => !HIDDEN.has(m.type) && (!q || m.name.toLowerCase().includes(q) || m.description.toLowerCase().includes(q)),
  );

  const overPanel = (x: number, y: number) => {
    const r = panel.current?.getBoundingClientRect();
    return !!r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  };

  return (
    <div className="gallery-panel" ref={panel}>
      <div className="gallery-title">
        Widgets
        <button title="Close" onClick={onClose}>
          ✕
        </button>
      </div>
      <input
        className="gallery-search"
        placeholder="Search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => e.stopPropagation()}
      />
      <div className="gallery-hint">Click Add, or drag onto any screen.</div>
      <div className="gallery-list">
        {types.map((m) => (
          <div
            key={m.type}
            className="gallery-item"
            onPointerDown={(e) => {
              if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
              e.preventDefault();
              drag.current = { type: m.type, x: e.clientX, y: e.clientY, moved: false };
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              const d = drag.current;
              if (!d) return;
              if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < DRAG_THRESHOLD) return;
              d.moved = true;
              const p = { x: e.clientX, y: e.clientY };
              onDragNew(d.type, overPanel(p.x, p.y) ? "cancel" : "move", p);
            }}
            onPointerUp={(e) => {
              const d = drag.current;
              drag.current = null;
              if (!d?.moved) return;
              const p = { x: e.clientX, y: e.clientY };
              onDragNew(d.type, overPanel(p.x, p.y) ? "cancel" : "end", p);
            }}
            onLostPointerCapture={() => {
              if (drag.current?.moved) onDragNew(drag.current.type, "cancel", { x: 0, y: 0 });
              drag.current = null;
            }}
          >
            <span className="gallery-icon">{m.icon}</span>
            <span className="gallery-text">
              <span className="gallery-name">{m.name}</span>
              <span className="gallery-desc">{m.description}</span>
            </span>
            <button onClick={() => onAdd(m.type)}>Add</button>
          </div>
        ))}
        {types.length === 0 && <div className="gallery-hint">No widgets match “{query}”.</div>}
        {hiddenWidgets.length > 0 && <div className="gallery-hint">Hidden on this profile</div>}
        {hiddenWidgets.map((w) => (
          <div key={w.id} className="gallery-item">
            <span className="gallery-icon">{registry[w.type]?.icon}</span>
            <span className="gallery-text">
              <span className="gallery-name">{w.title}</span>
            </span>
            <button onClick={() => onShow(w.id)}>Show</button>
          </div>
        ))}
      </div>
    </div>
  );
}
