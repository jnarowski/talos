import type { WidgetModule } from "./types";

/**
 * Built-in widget types plus the ones found in custom-widgets/ (path → default export).
 * Custom types come after the built-ins, by name. Invalid modules and types that collide with
 * an existing one are skipped and logged, so one bad widget can't take the others down.
 */
export function withCustom(builtins: WidgetModule[], found: Record<string, unknown>): WidgetModule[] {
  const types = new Set(builtins.map((m) => m.type));
  const custom: WidgetModule[] = [];
  for (const [path, mod] of Object.entries(found)) {
    const m = mod as Partial<WidgetModule> | undefined;
    if (!m?.type || !m.name || !m.component) {
      console.error(`custom widget ${path}: default export must be a WidgetModule with type, name and component`);
      continue;
    }
    if (types.has(m.type)) {
      console.error(`custom widget ${path}: type "${m.type}" is already taken`);
      continue;
    }
    types.add(m.type);
    custom.push(m as WidgetModule);
  }
  return [...builtins, ...custom.sort((a, b) => a.name.localeCompare(b.name))];
}
