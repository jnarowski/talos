import { invoke } from "@tauri-apps/api/core";

export type HttpOptions = {
  method?: string;
  /** Header values may contain env:NAME placeholders, filled from ~/.config/talos/.env by Rust. */
  headers?: Record<string, string>;
  body?: string;
  /** Share identical GET responses across widgets for this long (default 10s, 0 = off). */
  cacheSec?: number;
};

type RawResponse = { status: number; body: string };

/**
 * Fetch through the Rust proxy: no browser CORS limits, and secrets are referenced as env:NAME
 * (in the URL or headers) so tokens never reach the widget. Throws on HTTP errors.
 */
export async function httpText(url: string, opts: HttpOptions = {}): Promise<string> {
  const res = await invoke<RawResponse>("http_request", {
    request: { url, method: opts.method ?? "GET", headers: opts.headers ?? {}, body: opts.body, cacheSec: opts.cacheSec },
  });
  if (res.status >= 400) {
    const detail = res.body.slice(0, 200).trim();
    throw new Error(`HTTP ${res.status}${detail ? `: ${detail}` : ""}`);
  }
  return res.body;
}

export async function httpJson<T>(url: string, opts: HttpOptions = {}): Promise<T> {
  return JSON.parse(await httpText(url, opts)) as T;
}
