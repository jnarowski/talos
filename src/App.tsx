import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import { currentMonitor } from "@tauri-apps/api/window";
import { subscribe } from "./sdk/events";
import { useOverlayRects } from "./sdk/overlays";
import { useShownPopover } from "./sdk/popover";
import { useSpaces } from "./sdk/spaces";
import { Popover } from "./widgets/Popover";
import { GRID, type Box } from "./layout/grid";
import { type Placement, type Profile, displayAt, dropPlacement, visibleOnSpace } from "./layout/profiles";
import { alignRows, fillColumn } from "./layout/arrange";
import {
  type Removed,
  addWidget,
  deleteProfile,
  newWidgetId,
  newWidgetPlacement,
  profileChoices,
  removeWidget,
  renameProfile,
  restoreWidget,
  setProfileVisible,
  updateLayout,
  updatePlacement,
  updateWidget,
} from "./layout/widgets";
import { myDisplay, myLayer, useTalos } from "./store/useTalos";
import { FocusReminder } from "./widgets/FocusReminder";
import { type FocusRecord, addFocusSession } from "./widgets/focus";
import { FocusLogContext } from "./sdk/focusLog";
import { EditBar } from "./EditBar";
import { type GalleryDragPhase, Gallery } from "./Gallery";
import { type DragPhase, WidgetFrame } from "./widgets/WidgetFrame";
import { registry } from "./widgets/registry";
import "./App.css";

/** Where the undo toast sits: top-left of the deleted widget's spot. */
const toastRect = (b: Box) => ({ x: b.x, y: b.y, w: 220, h: 36 });

/**
 * Broadcast while dragging so the destination monitor can preview where the widget will land.
 * `isNew`: dragged from the gallery (preview on every monitor, including the source).
 */
type DragGhost = { source: string; title: string; landing: Placement; isNew?: boolean } | null;

// One canvas per display window; renders the widgets the active profile places on this display.
export default function App() {
  const { displays, state, profile, update, error } = useTalos();
  const focusSessions = state?.focusSessions;
  const focusLog = useMemo(
    () => ({ sessions: focusSessions ?? [], add: (record: FocusRecord) => void update((s) => addFocusSession(s, record)) }),
    [focusSessions, update],
  );
  const mySpaces = useSpaces()[myDisplay];
  const [raised, setRaised] = useState(false);
  const [drag, setDrag] = useState<{ id: string; box: Box } | null>(null);
  const [ghost, setGhost] = useState<DragGhost>(null);
  const [pulseId, setPulseId] = useState<string | null>(null);
  const [undo, setUndo] = useState<{ removed: Removed; at: Box } | null>(null);
  const [undoArrange, setUndoArrange] = useState<Record<string, Placement> | null>(null);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const me = displays.find((d) => d.uuid === myDisplay);

  useEffect(() => {
    if (!pulseId) return;
    const t = setTimeout(() => setPulseId(null), 2500);
    return () => clearTimeout(t);
  }, [pulseId]);

  // Undo toast disappears after a few seconds.
  useEffect(() => {
    if (!undo) return;
    const t = setTimeout(() => setUndo(null), 6000);
    return () => clearTimeout(t);
  }, [undo]);

  useEffect(() => {
    if (!undoArrange) return;
    const t = setTimeout(() => setUndoArrange(null), 6000);
    return () => clearTimeout(t);
  }, [undoArrange]);

  useEffect(() => {
    if (raised) return;
    setUndoArrange(null);
    setGalleryOpen(false);
  }, [raised]);

  useEffect(() => {
    const unsubscribe = [
      subscribe<boolean>("raised", setRaised),
      subscribe<string>("focus-widget", setPulseId),
      subscribe<DragGhost>("drag-ghost", setGhost),
    ];
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && invoke("lower");
    window.addEventListener("keydown", onKey);
    return () => {
      unsubscribe.forEach((f) => f());
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  // This window's layer shows either the pinned ("Always on Top") widgets or the rest.
  const desktop = myLayer === "desktop";
  const placed = Object.entries(profile?.layout ?? {}).filter(
    ([id, p]) => p.display === myDisplay && state?.widgets[id] && !p.hidden && !!p.pinned === !desktop && visibleOnSpace(p, mySpaces),
  );
  const hiddenWidgets = Object.entries(profile?.layout ?? {}).flatMap(([id, p]) => (p.hidden && state?.widgets[id]) || []);

  // A hidden widget is unmounted, so clear what it last reported instead of leaving it in the menu bar.
  const hiddenIds = hiddenWidgets.map((w) => w.id).join(",");
  useEffect(() => {
    if (!desktop || !me?.main || !hiddenIds) return;
    for (const id of hiddenIds.split(",")) invoke("forget_attention", { widgetId: id }).catch(() => {});
  }, [hiddenIds, desktop, me?.main]);
  const boxOf = (id: string, p: Box) => (drag?.id === id ? drag.box : p);

  const overlays = useOverlayRects();
  // Popovers render only in the top layer, so they float above other apps.
  const [popover, closePopover] = useShownPopover(myDisplay, myLayer === "top");
  const PopoverContent = popover && registry[popover.type]?.popover;

  // Tell Rust which regions are interactive so everything else clicks through to the desktop.
  // While dragging, the whole window stays interactive so a fast drag can't escape its widget.
  // Compared as JSON so Rust hears only when the rects actually change.
  const hitRects = JSON.stringify(
    drag
      ? [{ x: 0, y: 0, w: window.innerWidth, h: window.innerHeight }]
      : [...placed.map(([, { x, y, w, h }]) => ({ x, y, w, h })), ...(undo ? [toastRect(undo.at)] : []), ...overlays],
  );
  useLayoutEffect(() => {
    invoke("set_hit_rects", { rects: JSON.parse(hitRects) });
  }, [hitRects]);

  const onDrag = (id: string) => (phase: DragPhase, box: Box, pointer: { x: number; y: number }) => {
    if (!me || !profile) return;
    if (phase === "start") return setDrag({ id, box });
    const global = { ...box, x: box.x + me.x, y: box.y + me.y };
    const landing = dropPlacement(displays, global, { x: pointer.x + me.x, y: pointer.y + me.y });
    if (phase === "move") {
      setDrag({ id, box });
      emit("drag-ghost", { source: myDisplay, title: state!.widgets[id].title, landing } satisfies DragGhost);
      return;
    }
    emit("drag-ghost", null);
    setDrag(null);
    setPlacement(id, (p) => ({
      ...landing,
      ...(p.pinned && { pinned: true }),
      ...(p.space != null && landing.display === p.display && { space: p.space }),
    }));
  };

  const setPlacement = (id: string, fn: (p: Placement) => Placement) => {
    if (profile) void update((s) => updatePlacement(s, profile.key, id, fn));
  };

  const setLayout = (fn: (layout: Record<string, Placement>, displays: Profile["displays"]) => Record<string, Placement>) => {
    if (profile) void update((s) => updateLayout(s, profile.key, fn));
  };

  const arrange = (fraction: number) => {
    if (!profile) return;
    setUndoArrange(profile.layout);
    setLayout((layout, sizes) => alignRows(layout, sizes, fraction));
  };

  const fillToDock = async (id: string) => {
    const m = await currentMonitor();
    const bottom = m ? (m.workArea.position.y - m.position.y + m.workArea.size.height) / m.scaleFactor : Infinity;
    setLayout((layout, sizes) => fillColumn(layout, id, sizes, bottom));
  };

  const togglePinned = (id: string) => () =>
    setPlacement(id, ({ pinned, ...p }) => (pinned ? p : { ...p, pinned: true }));

  const toggleSpace = (id: string) => () =>
    setPlacement(id, ({ space, ...p }) => (space != null || !mySpaces ? p : { ...p, space: mySpaces.current }));

  const toggleTitle = (id: string) => () => update((s) => updateWidget(s, id, (d) => ({ ...d, hideTitle: !d.hideTitle })));

  const setConfig = (id: string) => (patch: Record<string, unknown>) =>
    update((s) => updateWidget(s, id, (d) => ({ ...d, config: { ...d.config, ...patch } })));

  const rename = (id: string) => (title: string) => update((s) => updateWidget(s, id, (d) => ({ ...d, title })));

  const setVisible = (id: string) => (key: string, visible: boolean) =>
    update((s) => setProfileVisible(s, id, key, visible));

  const remove = (id: string, at: Box) => async () => {
    let removed = null as Removed | null; // assigned inside the updater
    await update((s) => {
      const r = removeWidget(s, id);
      removed = r.removed;
      return r.state;
    });
    if (!removed) return;
    invoke("forget_attention", { widgetId: id }).catch(() => {});
    setUndo({ removed, at });
  };

  const add = (type: string) => {
    if (!me || !profile) return;
    const id = newWidgetId(type);
    update((s) => addWidget(s, profile.key, type, me, "free", id).state);
    emit("focus-widget", id); // highlight where it landed
  };

  // Dragging a card out of the gallery onto any monitor.
  const onDragNew = (type: string, phase: GalleryDragPhase, pointer: { x: number; y: number }) => {
    if (!me || !profile || phase === "cancel") return void emit("drag-ghost", null);
    const gx = pointer.x + me.x;
    const gy = pointer.y + me.y;
    const d = displayAt(displays, gx, gy);
    const at = { x: gx - d.x, y: gy - d.y };
    if (phase === "move") {
      const landing = newWidgetPlacement(type, d, at);
      emit("drag-ghost", { source: myDisplay, title: registry[type].name, landing, isNew: true } satisfies DragGhost);
      return;
    }
    emit("drag-ghost", null);
    const id = newWidgetId(type);
    update((s) => addWidget(s, profile.key, type, d, at, id).state);
    emit("focus-widget", id);
  };

  const showGhost =
    desktop && ghost && ghost.landing.display === myDisplay && (ghost.isNew || ghost.source !== myDisplay);

  return (
    <FocusLogContext.Provider value={focusLog}>
      {raised && desktop && <div className="backdrop" onClick={() => invoke("lower")} />}
      {error && desktop && me?.main && <div className="error-banner">Talos storage error: {error}</div>}
      {(drag || showGhost) && <div className="canvas-grid" style={{ backgroundSize: `${GRID}px ${GRID}px` }} />}
      {raised && desktop && me?.main && profile && state && (
        <EditBar
          state={state}
          profile={profile}
          onRenameProfile={(name) =>
            update((s) => renameProfile(s, profile.key, name))
          }
          onDeleteProfile={(key) => update((s) => deleteProfile(s, key))}
          onArrange={arrange}
          galleryOpen={galleryOpen}
          onToggleGallery={() => setGalleryOpen((o) => !o)}
        />
      )}
      {raised && desktop && me?.main && galleryOpen && (
        <Gallery
          onAdd={add}
          onDragNew={onDragNew}
          onClose={() => setGalleryOpen(false)}
          hiddenWidgets={hiddenWidgets}
          onShow={(id) => {
            if (profile) setVisible(id)(profile.key, true);
            emit("focus-widget", id);
          }}
        />
      )}
      {placed.map(([id, p]) => (
        <WidgetFrame
          key={id}
          def={state!.widgets[id]}
          box={boxOf(id, p)}
          onDrag={onDrag(id)}
          setConfig={setConfig(id)}
          onRename={rename(id)}
          onDelete={remove(id, p)}
          pinned={!!p.pinned}
          onTogglePinned={togglePinned(id)}
          spaceScoped={p.space != null}
          onToggleSpace={toggleSpace(id)}
          onToggleTitle={toggleTitle(id)}
          profiles={profileChoices(state!, id)}
          onSetProfileVisible={setVisible(id)}
          onFillColumn={() => fillToDock(id)}
          editing={raised}
          pulse={pulseId === id}
        />
      ))}
      {!desktop && <FocusReminder />}
      {popover && PopoverContent && (
        <Popover frame={popover.frame} anchor={popover.anchor} onClose={closePopover} width={registry[popover.type]?.popoverWidth}>
          <PopoverContent key={`${popover.owner}:${popover.key}`} data={popover.data} close={closePopover} />
        </Popover>
      )}
      {undo && (
        <div className="toast" style={{ left: toastRect(undo.at).x, top: toastRect(undo.at).y }}>
          Deleted “{undo.removed.def.title}”
          <button
            onClick={() => {
              update((s) => restoreWidget(s, undo.removed));
              setUndo(null);
            }}
          >
            Undo
          </button>
        </div>
      )}
      {undoArrange && (
        <div className="toast arrange-toast">
          Widgets arranged
          <button
            onClick={() => {
              setLayout(() => undoArrange);
              setUndoArrange(null);
            }}
          >
            Undo
          </button>
        </div>
      )}
      {showGhost && (
        <div
          className="ghost"
          style={{ left: ghost.landing.x, top: ghost.landing.y, width: ghost.landing.w, height: ghost.landing.h }}
        >
          {ghost.title}
        </div>
      )}
    </FocusLogContext.Provider>
  );
}
