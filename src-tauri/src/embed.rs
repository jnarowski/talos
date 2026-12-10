//! Native child webviews layered over a widget's rect, for sites that refuse to be iframed
//! (e.g. claude.ai artifacts send `frame-ancestors 'self'`). A top-level WKWebView isn't subject
//! to frame-ancestors. Remote pages get no IPC: capabilities only cover the app's own origin.
//!
//! Commands are async so `add_child` (which hops to the main thread and blocks) can't deadlock.

use serde::Deserialize;
use tauri::{LogicalPosition, LogicalSize, Manager, Url, Webview, WebviewBuilder, WebviewUrl};

#[derive(Deserialize)]
pub struct Bounds {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

fn label(id: &str) -> String {
    format!("embed-{id}")
}

#[tauri::command]
pub async fn embed_open(webview: Webview, id: String, url: String, bounds: Bounds) -> Result<(), String> {
    let url: Url = url.parse().map_err(|_| "invalid url".to_string())?;
    if url.scheme() != "https" {
        return Err("only https urls can be embedded".into());
    }
    let pos = LogicalPosition::new(bounds.x, bounds.y);
    let size = LogicalSize::new(bounds.w.max(1.0), bounds.h.max(1.0));
    if let Some(wv) = webview.app_handle().get_webview(&label(&id)) {
        wv.navigate(url).map_err(|e| e.to_string())?;
        wv.set_position(pos).map_err(|e| e.to_string())?;
        wv.set_size(size).map_err(|e| e.to_string())?;
        return Ok(());
    }
    let builder = WebviewBuilder::new(label(&id), WebviewUrl::External(url));
    webview.window().add_child(builder, pos, size).map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub async fn embed_set_bounds(webview: Webview, id: String, bounds: Bounds) -> Result<(), String> {
    let Some(wv) = webview.app_handle().get_webview(&label(&id)) else { return Ok(()) };
    wv.set_position(LogicalPosition::new(bounds.x, bounds.y)).map_err(|e| e.to_string())?;
    wv.set_size(LogicalSize::new(bounds.w.max(1.0), bounds.h.max(1.0))).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn embed_close(webview: Webview, id: String) -> Result<(), String> {
    match webview.app_handle().get_webview(&label(&id)) {
        Some(wv) => wv.close().map_err(|e| e.to_string()),
        None => Ok(()),
    }
}
