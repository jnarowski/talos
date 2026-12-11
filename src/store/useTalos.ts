import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { subscribe } from "../sdk/events";
import { CURRENT_VERSION, migrate } from "../layout/migrations";
import { type TalosState, type Display, clampToDisplay, ensureProfile, mainDisplay, profileKey } from "../layout/profiles";
import { exampleBoxes, exampleWidgets } from "../widgets/examples";

const params = new URLSearchParams(location.search);
export const myDisplay = params.get("display") ?? "";
/** Each display has two windows: the desktop layer and an always-on-top layer for pinned widgets. */
export const myLayer: "desktop" | "top" = params.get("layer") === "top" ? "top" : "desktop";

/** Rust store snapshot: the JSON document plus its revision (for compare-and-swap). */
type Snapshot = { rev: number; json: string | null };

function seedState(displays: Display[]): TalosState {
  const widgets = Object.fromEntries(exampleWidgets.map((w) => [w.id, w]));
  const { state } = ensureProfile({ version: CURRENT_VERSION, widgets, profiles: {} }, displays);
  const main = mainDisplay(displays);
  const profile = state.profiles[profileKey(displays)];
  for (const [id, box] of Object.entries(exampleBoxes)) {
    profile.layout[id] = { display: main.uuid, ...clampToDisplay(box, main) };
  }
  return state;
}

const MAX_RETRIES = 5;

/**
 * Shared Talos state, with database-style semantics:
 * - `update(fn)` is a transaction: `fn` is applied to the latest state and written with
 *   compare-and-swap; on conflict (another window wrote first) it re-reads and re-applies.
 * - Stored documents are migrated to the current schema on load.
 * Rust persists atomically and broadcasts every committed write to all canvas windows.
 * Only the main display's window seeds state and switches profiles, so windows don't race on that.
 */
export function useTalos() {
  const [displays, setDisplays] = useState<Display[]>([]);
  const [state, setState] = useState<TalosState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cur = useRef<{ rev: number; state: TalosState | null }>({ rev: 0, state: null });

  const accept = useCallback((snap: Snapshot) => {
    if (snap.rev < cur.current.rev) return; // older broadcast arriving late
    const s = snap.json ? migrate(JSON.parse(snap.json)) : null;
    cur.current = { rev: snap.rev, state: s };
    setState(s);
  }, []);

  /** Transaction: apply `fn` to the latest state and compare-and-swap; re-apply on conflict. */
  const transact = useCallback(
    async (fn: (s: TalosState | null) => TalosState | null) => {
      for (let i = 0; i < MAX_RETRIES; i++) {
        const base = cur.current;
        const next = fn(base.state);
        if (next === null || next === base.state) return;
        setState(next); // optimistic
        try {
          const rev = await invoke<number>("set_state", { json: JSON.stringify(next), baseRev: base.rev });
          if (rev > cur.current.rev) cur.current = { rev, state: next };
          return;
        } catch (e) {
          if (String(e) !== "conflict") {
            setState(cur.current.state); // undo the optimistic change
            setError(String(e));
            return;
          }
          accept(await invoke<Snapshot>("get_state"));
        }
      }
      setState(cur.current.state);
      setError("Could not save after several retries (too many concurrent writes).");
    },
    [accept],
  );

  const update = useCallback(
    (fn: (s: TalosState) => TalosState) => transact((s) => (s ? fn(s) : null)),
    [transact],
  );

  useEffect(() => {
    const isLeader = (ds: Display[]) => myLayer === "desktop" && mainDisplay(ds)?.uuid === myDisplay;
    const reconcile = (ds: Display[]) => {
      if (!isLeader(ds)) return;
      // Seed on first run; otherwise make sure a profile exists for these displays.
      transact((s) => {
        if (!s) return seedState(ds);
        const r = ensureProfile(s, ds);
        return r.changed ? r.state : s;
      });
    };

    let disposed = false;
    const unsubscribe = [
      subscribe<Snapshot>("state", (snap) => {
        try {
          accept(snap);
        } catch (e) {
          setError(String(e));
        }
      }),
      subscribe<Display[]>("displays-changed", (ds) => {
        setDisplays(ds);
        reconcile(ds);
      }),
    ];

    Promise.all([invoke<Display[]>("get_displays"), invoke<Snapshot>("get_state")])
      .then(([ds, snap]) => {
        if (disposed) return;
        setDisplays(ds);
        accept(snap);
        reconcile(ds);
      })
      .catch((e) => setError(String(e)));

    return () => {
      disposed = true;
      unsubscribe.forEach((f) => f());
    };
  }, [accept, transact]);

  const profile = state && displays.length ? state.profiles[profileKey(displays)] : undefined;
  return { displays, state, profile, update, error };
}
