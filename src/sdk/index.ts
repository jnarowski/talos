/**
 * The public API for widgets, especially personal ones in custom-widgets/ (import from "@talos/sdk").
 * Custom widgets should import only from here; exporting something new is a shared change.
 */
import { invoke } from "@tauri-apps/api/core";

/** Call any Talos Rust command (see generate_handler! in src-tauri/src/lib.rs). */
export { invoke };

export { useSource, type Source } from "./useSource";
export { httpJson, httpText, type HttpOptions } from "./http";
export { subscribe } from "./events";
export { usePopover } from "./popover";
export { openExternal } from "./openExternal";
export { readConfigFile, type ConfigFileName, type TextFile } from "../widgets/configFiles";
export { Segmented } from "../components/Segmented";
export type { Attention, ConfigField, PopoverProps, WidgetModule, WidgetProps } from "../widgets/types";
