import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu } from "@tauri-apps/api/menu";
import { type Box, dragBox } from "../layout/grid";
import { NOTE_COLORS } from "./NoteWidget";
import { registry } from "./registry";
import { SettingsForm } from "./SettingsForm";
import { WidgetErrorBoundary } from "./WidgetErrorBoundary";
import { type Freshness, FreshnessContext } from "../sdk/useSource";
import { ago, isStale } from "../sdk/schedule";
import { invoke } from "@tauri-apps/api/core";
import type { Attention, Config, WidgetDef } from "./types";

export type DragPhase = "start" | "move" | "end";

type Props = {
  def: WidgetDef;
  box: Box;
  /** Pointer is in window-client coordinates; it may be outside this window mid-drag. */
  onDrag: (phase: DragPhase, box: Box, pointer: { x: number; y: number }) => void;
  setConfig: (patch: Config) => void;
  onRename: (title: string) => void;
  onDelete: () => void;
  /** Shown above app windows in the current profile ("Always on Top"). */
  pinned: boolean;
  onTogglePinned: () => void;
  /** Limited to one macOS Space in the current profile ("Only on This Space"). */
  spaceScoped: boolean;
  onToggleSpace: () => void;
  onToggleTitle: () => void;
  /** Every profile and whether this widget shows there ("Show on Profiles"). */
  profiles: { key: string; label: string; shown: boolean; locked: boolean }[];
  onSetProfileVisible: (key: string, visible: boolean) => void;
  /** Stretch this widget's column to fill the display height. */
  onFillColumn: () => void;
  /** Talos is raised for editing: show the ⋯ menu button. */
  editing: boolean;
  /** Briefly highlight (e.g. chosen from the menu bar attention list). */
  pulse?: boolean;
};

// Shared chrome for every widget: title bar to move (double-click title to rename), corner to
// resize (grid-snapped), attention tint. Edit/rename/color/delete live in a native context menu
// (right-click, or the ⋯ button in edit mode) so widgets stay clean.
export function WidgetFrame({ def, box, onDrag, setConfig, onRename, onDelete, pinned, onTogglePinned, spaceScoped, onToggleSpace, onToggleTitle, profiles, onSetProfileVisible, onFillColumn, editing, pulse }: Props) {
  const drag = useRef<{ mode: "move" | "resize"; px: number; py: number; start: Box } | null>(null);
  const [attention, setAttention] = useState<{ level: Attention; message?: string }>({ level: "ok" });
  const [editingTitle, setEditingTitle] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // The widget's callbacks stay the same across renders, so widgets can list them as effect deps.
  const latest = useRef({ setConfig, onRename });
  useLayoutEffect(() => {
    latest.current = { setConfig, onRename };
  });
  const widgetSetConfig = useCallback((patch: Config) => latest.current.setConfig(patch), []);
  const widgetSetTitle = useCallback((title: string) => latest.current.onRename(title), []);
  const widgetSetAttention = useCallback(
    (level: Attention, message?: string) => setAttention((a) => (a.level === level && a.message === message ? a : { level, message })),
    [],
  );
  // Report attention to the menu bar (aggregated across all widgets and monitors). Deleting a
  // widget clears it explicitly; unmounts don't, since moving monitors remounts it elsewhere.
  useEffect(() => {
    invoke("report_attention", {
      widgetId: def.id,
      title: def.title,
      level: attention.level,
      message: attention.message ?? "",
    }).catch(() => {});
  }, [def.id, def.title, attention.level, attention.message]);

  // Data freshness, reported by widgets that use useSource().
  const [fresh, setFresh] = useState<Freshness | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!fresh) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, [fresh]);
  const stale = fresh?.updatedAt != null && isStale(fresh.updatedAt, fresh.intervalSec, now);
  const freshLabel = !fresh
    ? null
    : fresh.error
      ? `Update failed${fresh.retryAt ? ` · retrying ${fresh.retryAt - now < 60_000 ? "soon" : `in ${Math.round((fresh.retryAt - now) / 60_000)}m`}` : ""}`
      : fresh.updatedAt
        ? `Updated ${ago(now - fresh.updatedAt)}`
        : "Loading…";

  const mod = registry[def.type]; // undefined if this widget's type was removed
  const look = mod?.look ?? "panel";
  const color = look === "note" ? NOTE_COLORS[String(def.config.color ?? "yellow")] : undefined;

  const next = (e: React.PointerEvent) => {
    const d = drag.current!;
    return dragBox(d.start, d.mode, e.clientX - d.px, e.clientY - d.py);
  };
  const start = (mode: "move" | "resize") => (e: React.PointerEvent) => {
    // Only a plain left press drags. Right-click / ctrl-click open the context menu, which
    // swallows the pointerup and would otherwise leave the drag stuck.
    if (e.button !== 0 || e.ctrlKey) return;
    if ((e.target as HTMLElement).closest("button, input")) return;
    e.stopPropagation();
    e.preventDefault(); // don't start a text selection while dragging
    window.getSelection()?.removeAllRanges();
    drag.current = { mode, px: e.clientX, py: e.clientY, start: box };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    onDrag("start", box, { x: e.clientX, y: e.clientY });
  };
  const move = (e: React.PointerEvent) => {
    if (drag.current) onDrag("move", next(e), { x: e.clientX, y: e.clientY });
  };
  const end = (e: React.PointerEvent) => {
    if (!drag.current) return;
    const b = next(e);
    drag.current = null;
    onDrag("end", b, { x: e.clientX, y: e.clientY });
  };
  const handlers = { onPointerMove: move, onPointerUp: end, onPointerCancel: end, onLostPointerCapture: end };

  const openMenu = async () => {
    const sep = () => PredefinedMenuItem.new({ item: "Separator" });
    const items = [
      ...(mod?.fields
        ? [await MenuItem.new({ text: "Edit Widget…", action: () => setSettingsOpen(true) })]
        : []),
      await MenuItem.new({ text: "Rename…", action: () => setEditingTitle(true) }),
      await CheckMenuItem.new({ text: "Show Title", checked: !def.hideTitle, action: onToggleTitle }),
      await CheckMenuItem.new({ text: "Always on Top", checked: pinned, action: onTogglePinned }),
      await CheckMenuItem.new({ text: "Only on This Space", checked: spaceScoped, action: onToggleSpace }),
      ...(profiles.length > 1
        ? [
            await Submenu.new({
              text: "Show on Profiles",
              items: await Promise.all(
                profiles.map((p) =>
                  CheckMenuItem.new({
                    text: p.label,
                    checked: p.shown,
                    enabled: !p.locked,
                    action: () => onSetProfileVisible(p.key, !p.shown),
                  }),
                ),
              ),
            }),
          ]
        : []),
      await MenuItem.new({ text: "Fill Column Height", action: onFillColumn }),
      ...(look === "note"
        ? [
            await Submenu.new({
              text: "Color",
              items: await Promise.all(
                Object.keys(NOTE_COLORS).map((name) =>
                  CheckMenuItem.new({
                    text: name[0].toUpperCase() + name.slice(1),
                    checked: (def.config.color ?? "yellow") === name,
                    action: () => setConfig({ color: name }),
                  }),
                ),
              ),
            }),
          ]
        : []),
      await sep(),
      await MenuItem.new({ text: "Delete Widget", action: onDelete }),
    ];
    const menu = await Menu.new({ items });
    await menu.popup();
  };
  const onContextMenu = (e: React.MouseEvent) => {
    // Inside a note's text, keep the native text menu (copy/paste, spelling) only when text is
    // selected; otherwise the note's text fills the widget and its menu would be unreachable.
    const body = (e.target as HTMLElement).closest(".note-body");
    const sel = window.getSelection();
    if (body && sel && !sel.isCollapsed && body.contains(sel.anchorNode)) return;
    e.preventDefault();
    openMenu();
  };

  return (
    <div
      className={`widget kind-${look} attention-${attention.level}${pulse ? " pulse" : ""}${stale ? " stale" : ""}${editing ? " editing" : ""}`}
      style={{ left: box.x, top: box.y, width: box.w, height: box.h, background: color, ["--note-bg" as string]: color }}
      onContextMenu={onContextMenu}
    >
      {/* A hidden title bar comes back while editing, so the widget can still be moved and renamed. */}
      {(!def.hideTitle || editing || editingTitle) && (
      <div className="widget-bar" onPointerDown={start("move")} {...handlers}>
        {editingTitle ? (
          <input
            className="widget-title-input"
            autoFocus
            defaultValue={def.title}
            onBlur={(e) => {
              const t = e.currentTarget.value.trim();
              if (t && t !== def.title) onRename(t);
              setEditingTitle(false);
            }}
            onKeyDown={(e) => {
              e.stopPropagation(); // Esc here cancels the rename, not edit mode
              if (e.key === "Enter") e.currentTarget.blur();
              if (e.key === "Escape") setEditingTitle(false);
            }}
          />
        ) : (
          <span className="widget-title" onDoubleClick={() => setEditingTitle(true)} title="Double-click to rename">
            {def.title}
          </span>
        )}
        {attention.level !== "ok" && attention.message && (
          <span className="widget-attention">{attention.message}</span>
        )}
        {freshLabel && (!mod?.quietFreshness || fresh?.error || stale) && (
          <span className={`widget-fresh${fresh?.error || stale ? " problem" : ""}`}>{freshLabel}</span>
        )}
        {editing && (
          <button className="widget-menu-button" title="Widget menu" onClick={openMenu}>
            ⋯
          </button>
        )}
      </div>
      )}
      <div
        className="widget-body"
        {...(mod?.dragAnywhere && !settingsOpen ? { onPointerDown: start("move"), ...handlers } : {})}
      >
        {!mod ? (
          <div className="status-msg">Unknown widget type “{def.type}”. Delete it, or re-add the type.</div>
        ) : settingsOpen && mod.fields ? (
          <SettingsForm
            fields={mod.fields}
            config={def.config}
            onCancel={() => setSettingsOpen(false)}
            onDone={(patch) => {
              setConfig(patch);
              setSettingsOpen(false);
            }}
          />
        ) : (
          <FreshnessContext.Provider value={setFresh}>
          <WidgetErrorBoundary
            resetKey={def.config}
            onError={(e) => invoke("js_log", { message: `widget ${def.id} (${def.type}) crashed: ${e.stack ?? e.message}` }).catch(() => {})}
          >
          <mod.component
            config={def.config}
            setConfig={widgetSetConfig}
            setAttention={widgetSetAttention}
            setTitle={widgetSetTitle}
          />
          </WidgetErrorBoundary>
          </FreshnessContext.Provider>
        )}
      </div>
      <div className="widget-resize" onPointerDown={start("resize")} {...handlers} />
    </div>
  );
}
