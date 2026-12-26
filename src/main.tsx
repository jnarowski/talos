import React from "react";
import ReactDOM from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import "./index.css";
import App from "./App";
import WeeklyStudioApp from "./studio/WeeklyStudioApp";

const windowMode = new URLSearchParams(window.location.search).get("window");

// Forward webview errors to the Rust process so they show up in the terminal.
const forward = (message: string) => invoke("js_log", { message }).catch(() => {});
window.addEventListener("error", (e) => forward(`${e.message} @ ${e.filename}:${e.lineno}`));
window.addEventListener("unhandledrejection", (e) => forward(`unhandled: ${e.reason}`));
if (windowMode !== "weekly-studio") {
  // Diagnostics: confirms polling pauses when the desktop is covered (see sdk/visibility.ts).
  import("@tauri-apps/api/webviewWindow")
    .then(({ getCurrentWebviewWindow }) =>
      getCurrentWebviewWindow().listen<boolean>("canvas-visible", (e) => forward(`canvas visible: ${e.payload}`)),
    )
    .catch(() => {});
}
const consoleError = console.error;
console.error = (...args: unknown[]) => {
  consoleError(...args);
  forward(args.map((a) => (a instanceof Error ? a.stack ?? a.message : String(a))).join(" "));
};

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>{windowMode === "weekly-studio" ? <WeeklyStudioApp /> : <App />}</React.StrictMode>,
);
