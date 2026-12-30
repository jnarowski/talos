import { invoke } from "@tauri-apps/api/core";

/** Data files local Claude skills write for widgets, in ~/.config/talos/. Rust allows only these names. */
export type ConfigFileName = "meeting-prep.json" | "quarterly-focus.json" | "pulse.json" | "feed.json" | "week.json" | "knowledge.json";

export type TextFile = { content: string; mtime: number };

/** The file's text, or null if it doesn't exist yet. */
export const readConfigFile = (name: ConfigFileName) => invoke<TextFile | null>("read_config_file", { name });
