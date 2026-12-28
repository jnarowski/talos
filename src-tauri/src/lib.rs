mod assistant;
mod attention;
mod calendar;
mod embed;
mod files;
mod focus;
mod macos;
mod proxy;
mod store;
mod tray;

use std::collections::HashMap;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{
    ActivationPolicy, AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, State,
    Webview, WebviewUrl, WebviewWindowBuilder, Window,
};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

#[derive(Clone, Copy, Debug, Deserialize)]
struct Rect {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

/// Display info sent to the frontend. Coordinates are global points (top-left of main display = 0,0).
#[derive(Clone, Debug, Serialize)]
struct DisplayInfo {
    uuid: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    name: Option<String>,
    main: bool,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

/// Two full-frame transparent windows per display: the desktop layer (behind apps unless raised)
/// and the "always on top" layer holding pinned widgets.
struct Canvas {
    origin: macos::CGPoint,
    /// The always-on-top layer: stays floating and click-through outside its widgets, even when raised.
    top: bool,
    /// Interactive regions (widgets), in window-local points.
    rects: Vec<Rect>,
    /// Last value passed to set_ignore_cursor_events; None forces a refresh.
    ignoring: Option<bool>,
}

#[derive(Default)]
struct AppState {
    canvases: Mutex<HashMap<String, Canvas>>,
    raised: AtomicBool,
    display_generation: AtomicU64,
    hit_state_version: AtomicU64,
}

impl AppState {
    fn bump_hit_state(&self) -> u64 {
        self.hit_state_version.fetch_add(1, Ordering::SeqCst) + 1
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
struct ClickthroughCursorState {
    x: f64,
    y: f64,
    version: u64,
}

fn should_evaluate_clickthrough(
    last: &mut Option<ClickthroughCursorState>,
    x: f64,
    y: f64,
    version: u64,
) -> bool {
    let current = ClickthroughCursorState { x, y, version };
    if *last == Some(current) {
        return false;
    }
    *last = Some(current);
    true
}

fn canvas_label(uuid: &str) -> String {
    format!("canvas-{uuid}")
}

fn top_canvas_label(uuid: &str) -> String {
    format!("canvas-top-{uuid}")
}

const WEEKLY_STUDIO_LABEL: &str = "weekly-studio";

/// Open (or focus) the full-screen-capable Weekly Studio window on the active display.
/// Async so `WebviewWindowBuilder::build()` (which dispatches to the main thread) cannot deadlock.
/// `view` goes straight to `recap`, `plan` or `tidy` (Plan's Tidy up list).
pub(crate) async fn show_weekly_studio(app: AppHandle, view: Option<&str>) -> Result<(), String> {
    let bounds = {
        let (tx, rx) = std::sync::mpsc::channel();
        let _ = app.run_on_main_thread(move || {
            let _ = tx.send(macos::active_work_area());
        });
        rx.recv().ok().flatten()
    };

    if let Some(w) = app.get_webview_window(WEEKLY_STUDIO_LABEL) {
        if !w.is_fullscreen().unwrap_or(false) {
            if let Some(b) = bounds {
                let _ = w.set_position(LogicalPosition::new(b.origin.x, b.origin.y));
                let _ = w.set_size(LogicalSize::new(b.size.width, b.size.height));
            }
        }
        let _ = w.unminimize();
        w.show().map_err(|e| e.to_string())?;
        if let Some(view) = view {
            let _ = app.emit_to(WEEKLY_STUDIO_LABEL, "weekly-studio-view", view);
        }
        let app2 = app.clone();
        let _ = app.run_on_main_thread(move || {
            macos::activate_app();
            if let Some(win) = app2.get_webview_window(WEEKLY_STUDIO_LABEL) {
                let _ = win.set_focus();
            }
        });
        return Ok(());
    }

    let view = view.map(|v| format!("&view={v}")).unwrap_or_default();
    let mut builder = WebviewWindowBuilder::new(
        &app,
        WEEKLY_STUDIO_LABEL,
        WebviewUrl::App(format!("index.html?window=weekly-studio{view}").into()),
    )
    .title("Weekly Studio")
    .decorations(true)
    .resizable(true)
    .transparent(false)
    .shadow(true)
    .visible(false)
    // Tauri's own file-drop handler swallows HTML drag and drop, which the Plan screen needs.
    .disable_drag_drop_handler();

    if let Some(b) = bounds {
        builder = builder
            .position(b.origin.x, b.origin.y)
            .inner_size(b.size.width, b.size.height);
    } else {
        builder = builder.inner_size(1280.0, 820.0).center();
    }

    let w = builder.build().map_err(|e| e.to_string())?;
    w.show().map_err(|e| e.to_string())?;
    let app2 = app.clone();
    let _ = app.run_on_main_thread(move || {
        macos::activate_app();
        if let Some(win) = app2.get_webview_window(WEEKLY_STUDIO_LABEL) {
            let _ = win.set_focus();
        }
    });
    Ok(())
}

#[tauri::command]
async fn open_weekly_studio(app: AppHandle) -> Result<(), String> {
    show_weekly_studio(app, None).await
}

/// Close the Weekly Studio window (exiting native fullscreen first if active) and return focus to the prior app.
#[tauri::command]
async fn close_weekly_studio(app: AppHandle) -> Result<(), String> {
    if let Some(w) = app.get_webview_window(WEEKLY_STUDIO_LABEL) {
        if w.is_fullscreen().unwrap_or(false) {
            let _ = w.set_fullscreen(false);
        }
        w.close().map_err(|e| e.to_string())?;
    }
    let _ = app.run_on_main_thread(macos::deactivate_app);
    Ok(())
}

fn display_infos() -> Vec<DisplayInfo> {
    macos::active_displays()
        .into_iter()
        .map(|d| DisplayInfo {
            uuid: d.uuid,
            name: d.name,
            main: d.main,
            x: d.bounds.origin.x,
            y: d.bounds.origin.y,
            w: d.bounds.size.width,
            h: d.bounds.size.height,
        })
        .collect()
}

#[tauri::command]
fn get_displays() -> Vec<DisplayInfo> {
    display_infos()
}

#[tauri::command]
fn get_spaces() -> HashMap<String, macos::Spaces> {
    macos::display_spaces()
}

#[tauri::command]
fn get_state(store: State<store::Store>) -> store::Snapshot {
    store.get()
}

/// Compare-and-swap the Talos document, then broadcast it to every canvas window.
/// Fails with "conflict" if `base_rev` is stale; the caller re-applies its change and retries.
#[tauri::command]
fn set_state(app: AppHandle, store: State<store::Store>, json: String, base_rev: u64) -> Result<u64, String> {
    let snap = store.set(json, base_rev)?;
    let rev = snap.rev;
    app.emit("state", snap).map_err(|e| e.to_string())?;
    Ok(rev)
}

#[tauri::command]
fn set_hit_rects(webview: Webview, state: State<AppState>, rects: Vec<Rect>) {
    if let Some(c) = state.canvases.lock().unwrap().get_mut(webview.label()) {
        c.rects = rects;
        state.bump_hit_state();
    }
}

/// Webview errors don't reach the terminal on their own; the frontend forwards them here.
#[tauri::command]
fn js_log(webview: Webview, message: String) {
    eprintln!("[js:{}] {}", webview.label(), message);
}

#[tauri::command]
fn raise(app: AppHandle) {
    set_raised(&app, true);
}

#[tauri::command]
fn lower(app: AppHandle) {
    set_raised(&app, false);
}

pub(crate) fn set_raised(app: &AppHandle, raised: bool) {
    let state = app.state::<AppState>();
    state.raised.store(raised, Ordering::SeqCst);
    // The desktop layer becomes interactive; the top layer only moves up to stay above it.
    let labels: Vec<(String, bool)> = {
        let mut canvases = state.canvases.lock().unwrap();
        canvases.values_mut().for_each(|c| c.ignoring = None);
        canvases.iter().map(|(l, c)| (l.clone(), c.top)).collect()
    };
    state.bump_hit_state();
    let app2 = app.clone();
    let _ = app.run_on_main_thread(move || {
        for (label, top) in &labels {
            let Some(w) = app2.get_window(label) else { continue };
            if *top {
                if let Ok(ptr) = w.ns_window() {
                    if raised {
                        macos::make_pinned_raised(ptr);
                    } else {
                        macos::make_pinned_level(ptr);
                    }
                }
                continue;
            }
            if let Ok(ptr) = w.ns_window() {
                if raised {
                    macos::make_floating(ptr);
                } else {
                    macos::make_desktop_level(ptr);
                }
            }
            if raised {
                let _ = w.set_ignore_cursor_events(false);
            }
        }
        if raised {
            macos::activate_app();
            if let Some(w) = canvas_under_cursor(&app2) {
                let _ = w.set_focus();
            }
        } else {
            macos::deactivate_app();
        }
        let _ = app2.emit("raised", raised);
    });
}

fn canvas_under_cursor(app: &AppHandle) -> Option<Window> {
    let p = macos::cursor_location();
    macos::active_displays()
        .into_iter()
        .find(|d| {
            let b = d.bounds;
            p.x >= b.origin.x
                && p.x < b.origin.x + b.size.width
                && p.y >= b.origin.y
                && p.y < b.origin.y + b.size.height
        })
        .and_then(|d| app.get_window(&canvas_label(&d.uuid)))
}

fn toggle_raised(app: &AppHandle) {
    let raised = app.state::<AppState>().raised.load(Ordering::SeqCst);
    set_raised(app, !raised);
}

/// Make the set of canvas windows match the connected displays: create, reposition, or close.
/// Main thread only.
fn sync_canvases(app: &AppHandle) -> tauri::Result<()> {
    let displays = macos::active_displays();
    let state = app.state::<AppState>();
    let wanted: Vec<String> = displays
        .iter()
        .flat_map(|d| [canvas_label(&d.uuid), top_canvas_label(&d.uuid)])
        .collect();

    let stale: Vec<String> = state
        .canvases
        .lock()
        .unwrap()
        .keys()
        .filter(|l| !wanted.contains(l))
        .cloned()
        .collect();
    for label in stale {
        if let Some(w) = app.get_window(&label) {
            w.destroy()?;
        }
        state.canvases.lock().unwrap().remove(&label);
    }

    let raised = state.raised.load(Ordering::SeqCst);
    for (d, top) in displays.iter().flat_map(|d| [(d, false), (d, true)]) {
        let (label, url) = if top {
            (top_canvas_label(&d.uuid), format!("index.html?display={}&layer=top", d.uuid))
        } else {
            (canvas_label(&d.uuid), format!("index.html?display={}", d.uuid))
        };
        let b = d.bounds;
        let w = match app.get_window(&label) {
            Some(w) => w,
            None => WebviewWindowBuilder::new(
                app,
                &label,
                WebviewUrl::App(url.into()),
            )
            .title("talos")
            .transparent(true)
            .decorations(false)
            .shadow(false)
            .resizable(false)
            .skip_taskbar(true)
            .accept_first_mouse(true)
            .visible(false)
            .build()?
            .as_ref()
            .window(),
        };
        // Set explicitly (also after build): macOS can nudge borderless windows off the menu-bar area.
        w.set_position(LogicalPosition::new(b.origin.x, b.origin.y))?;
        w.set_size(LogicalSize::new(b.size.width, b.size.height))?;
        if top {
            macos::make_pinned_level(w.ns_window()?);
            if raised {
                macos::make_pinned_raised(w.ns_window()?);
            }
            w.set_ignore_cursor_events(true)?;
        } else if raised {
            macos::make_floating(w.ns_window()?);
        } else {
            macos::make_desktop_level(w.ns_window()?);
            w.set_ignore_cursor_events(true)?;
        }
        w.show()?;
        // Showing a window above desktop level pushes it below the menu bar, which offsets the top
        // layer from the desktop layer. Both must share one coordinate space (popovers rely on it).
        w.set_position(LogicalPosition::new(b.origin.x, b.origin.y))?;
        let mut canvases = state.canvases.lock().unwrap();
        let c = canvases.entry(label).or_insert(Canvas {
            origin: b.origin,
            top,
            rects: vec![],
            ignoring: None,
        });
        c.origin = b.origin;
        c.ignoring = None;
    }
    state.bump_hit_state();

    app.emit("displays-changed", display_infos())?;
    app.emit("spaces", macos::display_spaces())?;
    Ok(())
}

/// Display reconfiguration fires once per display per change; debounce, then resync on the main thread.
fn watch_displays(app: AppHandle) {
    macos::on_displays_changed(move || {
        let app = app.clone();
        let generation = app.state::<AppState>().display_generation.fetch_add(1, Ordering::SeqCst) + 1;
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(500));
            if app.state::<AppState>().display_generation.load(Ordering::SeqCst) != generation {
                return;
            }
            let app2 = app.clone();
            let _ = app.run_on_main_thread(move || {
                if let Err(e) = sync_canvases(&app2) {
                    eprintln!("sync_canvases failed: {e}");
                }
            });
        });
    });
}

/// Tell each canvas whether it's actually visible (not covered by app windows, screen awake), so
/// data widgets can pause polling. WKWebView doesn't reliably report this to the page itself.
fn spawn_occlusion_loop(app: AppHandle) {
    std::thread::spawn(move || {
        let last: std::sync::Arc<Mutex<HashMap<String, bool>>> = Default::default();
        loop {
            std::thread::sleep(Duration::from_secs(1));
            let labels: Vec<String> = app.state::<AppState>().canvases.lock().unwrap().keys().cloned().collect();
            let (app2, last) = (app.clone(), last.clone());
            let _ = app.run_on_main_thread(move || {
                let mut last = last.lock().unwrap();
                for label in labels {
                    let Some(w) = app2.get_window(&label) else { continue };
                    let Ok(ptr) = w.ns_window() else { continue };
                    let visible = macos::is_visible_on_screen(ptr);
                    if last.get(&label) != Some(&visible) {
                        last.insert(label.clone(), visible);
                        let _ = app2.emit_to(label.as_str(), "canvas-visible", visible);
                    }
                }
            });
        }
    });
}

fn set_desktop_hover(app: &AppHandle, label: String, hover: bool) {
    let app2 = app.clone();
    let _ = app.run_on_main_thread(move || {
        // Raising may have run since this was queued; its level wins.
        if app2.state::<AppState>().raised.load(Ordering::SeqCst) {
            return;
        }
        if let Some(Ok(ptr)) = app2.get_window(&label).map(|w| w.ns_window()) {
            macos::set_desktop_hover(ptr, hover);
        }
    });
}

/// Click-through: a window ignores the mouse unless the cursor is over one of its widgets.
fn spawn_clickthrough_loop(app: AppHandle) {
    std::thread::spawn(move || {
        let mut last: Option<ClickthroughCursorState> = None;
        loop {
            std::thread::sleep(Duration::from_millis(16));
            let state = app.state::<AppState>();
            let version = state.hit_state_version.load(Ordering::SeqCst);
            let p = macos::cursor_location();
            if !should_evaluate_clickthrough(&mut last, p.x, p.y, version) {
                continue;
            }
            // Raised desktop canvases take all input; the top layer stays click-through around its widgets.
            let raised = state.raised.load(Ordering::SeqCst);
            let mut canvases = state.canvases.lock().unwrap();
            let mut retry = false;
            for (label, c) in canvases.iter_mut().filter(|(_, c)| !(raised && !c.top)) {
                let (lx, ly) = (p.x - c.origin.x, p.y - c.origin.y);
                let over = c
                    .rects
                    .iter()
                    .any(|r| lx >= r.x && lx < r.x + r.w && ly >= r.y && ly < r.y + r.h);
                let want_ignore = !over;
                if c.ignoring != Some(want_ignore) {
                    if let Some(w) = app.get_window(label) {
                        if w.set_ignore_cursor_events(want_ignore).is_ok() {
                            c.ignoring = Some(want_ignore);
                            if !c.top {
                                set_desktop_hover(&app, label.clone(), over);
                            }
                        } else {
                            retry = true;
                        }
                    } else {
                        retry = true;
                    }
                }
            }
            if retry {
                last = None;
            }
        }
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(debug_assertions)]
    macos::relaunch_as_responsible();
    let hotkey = Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::Space);
    tauri::Builder::default()
        // Must be first: a second launch just exits instead of opening duplicate windows.
        .plugin(tauri_plugin_single_instance::init(|_app, _args, _cwd| {}))
        .manage(AppState::default())
        .manage(tray::AttentionState::default())
        .manage(focus::FocusState::default())
        .manage(assistant::AssistantState::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, None))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, sc, ev| {
                    if sc == &hotkey && ev.state() == ShortcutState::Pressed {
                        toggle_raised(app);
                    }
                })
                .build(),
        )
        .setup(move |app| {
            app.set_activation_policy(ActivationPolicy::Accessory);
            let handle = app.handle().clone();
            // Pre-rename ("Dashboard") data: com.sourceborn.dashboard[.dev]. Config moved from
            // ~/Talos (or ~/Dashboard before the rename) to ~/.config/talos.
            let data_dir = app.path().app_data_dir()?;
            let old_id = app.config().identifier.replace("talos", "dashboard");
            store::migrate_dir(&data_dir.with_file_name(old_id), &data_dir)?;
            for old in ["Talos", "Dashboard"] {
                store::migrate_dir(&proxy::home_dir().join(old), &proxy::config_dir())?;
            }
            app.manage(store::Store::open(data_dir)?);
            app.manage(proxy::EnvFile::new(proxy::ensure_env_file(&proxy::config_dir())?));
            app.manage(proxy::Cache::default());
            sync_canvases(&handle)?;
            tray::setup(&handle)?;
            assistant::resume_watching(&handle);
            app.global_shortcut().register(hotkey)?;
            watch_displays(handle.clone());
            let spaces_handle = handle.clone();
            macos::on_space_changed(move || {
                let _ = spaces_handle.emit("spaces", macos::display_spaces());
            });
            spawn_occlusion_loop(handle.clone());
            focus::spawn_focus_loop(handle.clone());
            spawn_clickthrough_loop(handle);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            set_hit_rects,
            raise,
            lower,
            open_weekly_studio,
            close_weekly_studio,
            js_log,
            get_displays,
            get_spaces,
            get_state,
            set_state,
            files::read_text_file,
            files::read_config_file,
            files::write_config_file,
            files::write_text_file,
            files::file_mtime,
            files::check_embeddable,
            files::open_external,
            files::open_wikilink,
            files::list_obsidian_notes,
            files::open_obsidian_note,
            tray::report_attention,
            tray::forget_attention,
            proxy::http_request,
            embed::embed_open,
            embed::embed_set_bounds,
            embed::embed_close,
            calendar::calendar_events,
            calendar::calendar_list,
            calendar::calendar_create_event,
            calendar::calendar_delete_event,
            focus::focus_start,
            focus::focus_stop,
            focus::focus_widget_ready,
            assistant::assistant_threads,
            assistant::assistant_choose_folder,
            assistant::assistant_send,
            assistant::assistant_read,
            assistant::assistant_stop,
            assistant::assistant_new,
            assistant::assistant_open_terminal
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clickthrough_skips_idle_ticks_and_reruns_on_cursor_or_hit_state_change() {
        let state = AppState::default();
        let mut last = None;
        let v0 = state.hit_state_version.load(Ordering::SeqCst);

        assert!(should_evaluate_clickthrough(&mut last, 100.0, 200.0, v0));
        assert!(!should_evaluate_clickthrough(&mut last, 100.0, 200.0, v0), "stationary cursor with same version skips");
        assert!(should_evaluate_clickthrough(&mut last, 101.0, 200.0, v0), "cursor move re-evaluates");
        assert!(!should_evaluate_clickthrough(&mut last, 101.0, 200.0, v0));

        // Bumping hit_state_version (e.g. set_hit_rects, set_raised, sync_canvases) invalidates stationary cursor.
        let v1 = state.bump_hit_state();
        assert!(v1 > v0);
        assert!(should_evaluate_clickthrough(&mut last, 101.0, 200.0, v1));
        assert!(!should_evaluate_clickthrough(&mut last, 101.0, 200.0, v1));
    }
}
