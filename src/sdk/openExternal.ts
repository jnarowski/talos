import { invoke } from "@tauri-apps/api/core";

/** Open a URL in its app (the browser, or e.g. Obsidian for obsidian:// links). Rejects with the reason it couldn't. */
export const openExternal = (url: string) => invoke<void>("open_external", { url });
