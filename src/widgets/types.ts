import type { ComponentType } from "react";

export type Attention = "ok" | "warn" | "alert";

export type Config = Record<string, unknown>;

/** One widget instance. Any number per type; `id` is unique. Placement lives in profile layouts. */
export type WidgetDef = {
  id: string;
  /** Widget type id (a key in the registry). May refer to a type that has since been removed. */
  type: string;
  title: string;
  config: Config;
  /** Hide the title bar except while editing (all profiles). */
  hideTitle?: boolean;
};

/** The callbacks are stable across renders, so they're safe in effect deps. */
export type WidgetProps = {
  config: Config;
  /** Merge and persist a config patch (e.g. note content). Shared across all profiles. */
  setConfig: (patch: Config) => void;
  /** Report whether this widget needs attention; drives the frame tint. */
  setAttention: (a: Attention, message?: string) => void;
  /** Rename the widget (e.g. a markdown widget naming itself after its file). */
  setTitle: (title: string) => void;
};

/** A field in a widget type's settings form ("Edit Widget"). */
export type ConfigField = {
  key: string;
  label: string;
  /** "claude-folder" is the app-wide folder for Claude, so it isn't saved in the widget's config. */
  kind: "text" | "url" | "number" | "textarea" | "lines" | "select" | "toggle" | "file" | "checklist" | "claude-folder";
  help?: string;
  placeholder?: string;
  /** For "select". */
  options?: { value: string; label: string }[];
  /** For "checklist" and "select": options loaded when the form opens. A checklist's value is the checked values (string[]). */
  loadOptions?: () => Promise<ChecklistOption[]>;
  /** For "number". */
  min?: number;
  max?: number;
  /** Monospace textarea, e.g. for HTML. */
  code?: boolean;
  /** For "file": allowed extensions, e.g. ["md"]. */
  extensions?: string[];
  /** For "lines": shown until the widget has saved its own. */
  seed?: string[];
  /** For "lines": textarea height. */
  rows?: number;
};

export type ChecklistOption = { value: string; label: string; group?: string; color?: string };

/** Content of a widget type's popover; `data` is whatever the widget passed to `usePopover().open`. */
export type PopoverProps = { data: unknown; close: () => void };

/** Everything that defines a widget type. Add a type = add a module + one registry line. */
export type WidgetModule = {
  type: string;
  name: string;
  /** Shown in the gallery. */
  icon: string;
  description: string;
  /** Frame style: sticky-note paper or dark translucent panel. */
  look: "note" | "panel";
  defaults: { title: string; w: number; h: number; config: Config };
  /** Move the widget by dragging anywhere on it, for types with nothing interactive in the body. */
  dragAnywhere?: boolean;
  /** Settings form; omit for types with no user settings. */
  fields?: ConfigField[];
  component: ComponentType<WidgetProps>;
  /** Popover content, shown above all apps beside the widget (see sdk/popover.ts). */
  popover?: ComponentType<PopoverProps>;
  /** Popover width in px, for content that needs more room than the default 400. */
  popoverWidth?: number;
  /** Hide the frame's "Updated …" label unless the data is stale or failing, for widgets that show their own freshness. */
  quietFreshness?: boolean;
};
