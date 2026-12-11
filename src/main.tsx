import React from "react";
import ReactDOM from "react-dom/client";
import { invoke } from "@tauri-apps/api/core";
import "./index.css";
import App from "./App";

// Forward webview errors to the Rust process so they show up in the terminal.
const forward = (message: string) => invoke("js_log", { message }).catch(() => {});
window.addEventListener("error", (e) => forward(`${e.message} @ ${e.filename}:${e.lineno}`));
window.addEventListener("unhandledrejection", (e) => forward(`unhandled: ${e.reason}`));
const consoleError = console.error;
console.error = (...args: unknown[]) => {
  consoleError(...args);
  forward(args.map((a) => (a instanceof Error ? a.stack ?? a.message : String(a))).join(" "));
};

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
