import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { DisplaySpaces } from "../layout/profiles";
import { subscribe } from "./events";

/** Each connected display's macOS Spaces, keyed by display uuid; updates when the active Space changes. */
export function useSpaces() {
  const [spaces, setSpaces] = useState<Record<string, DisplaySpaces>>({});
  useEffect(() => {
    const unsubscribe = subscribe<Record<string, DisplaySpaces>>("spaces", setSpaces);
    invoke<Record<string, DisplaySpaces>>("get_spaces").then(setSpaces).catch(console.error);
    return unsubscribe;
  }, []);
  return spaces;
}
