import type { TalosState } from "./profiles";

export const CURRENT_VERSION = 3;

type AnyDoc = { version?: number; [k: string]: unknown };
type Migration = (doc: AnyDoc) => AnyDoc;

/** migrations[n] upgrades a version-n document to n+1. Never edit one that has shipped; add a new one. */
const migrations: Record<number, Migration> = {
  // v1 → v2: widget `props` renamed to `config`; clock zones become IANA strings;
  // status refresh stored in seconds.
  1: (doc) => {
    const widgets = doc.widgets as Record<string, Record<string, unknown>>;
    const next = Object.fromEntries(
      Object.entries(widgets).map(([id, w]) => {
        const { props = {}, ...rest } = w as { props?: Record<string, unknown>; type?: string };
        const config = { ...props };
        if (rest.type === "clock" && Array.isArray(config.zones)) {
          config.zones = config.zones.map((z: unknown) =>
            typeof z === "string" ? z : (z as { tz: string }).tz,
          );
        }
        if (rest.type === "status" && "intervalMs" in config) {
          config.intervalSec = Math.round(Number(config.intervalMs) / 1000);
          delete config.intervalMs;
        }
        return [id, { ...rest, config }];
      }),
    );
    return { ...doc, version: 2, widgets: next };
  },
  // v2 → v3: Obsidian behavior split out of the markdown widget into its own "obsidian" type.
  // Every existing markdown widget had that behavior, so they all become Obsidian notes.
  2: (doc) => {
    const widgets = doc.widgets as Record<string, Record<string, unknown>>;
    const next = Object.fromEntries(
      Object.entries(widgets).map(([id, w]) => [id, w.type === "markdown" ? { ...w, type: "obsidian" } : w]),
    );
    return { ...doc, version: 3, widgets: next };
  },
};

/** Bring any stored document up to the current schema. */
export function migrate(raw: AnyDoc): TalosState {
  let doc = raw;
  let v = doc.version ?? 1;
  if (v > CURRENT_VERSION) {
    throw new Error(`State version ${v} is newer than this app (${CURRENT_VERSION}); refusing to load.`);
  }
  while (v < CURRENT_VERSION) {
    doc = migrations[v](doc);
    v = doc.version as number;
  }
  return doc as unknown as TalosState;
}
