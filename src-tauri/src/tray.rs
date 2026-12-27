//! Menu bar icon: actions, launch-at-login, and the attention list (icon color + count + items).

use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use tauri::image::Image;
use tauri::menu::{CheckMenuItem, IsMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager, Wry};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_notification::NotificationExt;

use crate::attention::{Attention, Item, Level};
use crate::focus::{self, Status};

const TRAY_ID: &str = "main";
const MENU_WEEKLY_STUDIO: &str = "weekly-studio";
const MENU_TIDY: &str = "weekly-studio-tidy";
const SNOOZE_MS: u64 = 60 * 60 * 1000;
const ICON_OK: &[u8] = include_bytes!("../icons/tray/tray.png");
const ICON_WARN: &[u8] = include_bytes!("../icons/tray/tray-warn.png");
const ICON_ALERT: &[u8] = include_bytes!("../icons/tray/tray-alert.png");

#[derive(Default)]
pub struct AttentionState {
    pub attention: Mutex<Attention>,
    last_active: Mutex<Option<Vec<Item>>>,
}

fn attention_changed(attention: &Attention, last_active: &mut Option<Vec<Item>>, now: u64) -> bool {
    let current = attention.active(now);
    if last_active.as_ref() == Some(&current) {
        return false;
    }
    *last_active = Some(current);
    true
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn truncate(s: &str, n: usize) -> String {
    if s.chars().count() <= n { s.to_string() } else { format!("{}…", s.chars().take(n).collect::<String>()) }
}

fn build_menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let active = app.state::<AttentionState>().attention.lock().unwrap().active(now_ms());
    let mut items: Vec<Box<dyn IsMenuItem<Wry>>> = Vec::new();

    if active.is_empty() {
        items.push(Box::new(MenuItem::with_id(app, "none", "Nothing needs attention", false, None::<&str>)?));
    }
    for i in &active {
        let dot = if i.level == Level::Alert { "🔴" } else { "🟠" };
        let label = if i.message.is_empty() {
            format!("{dot} {}", i.title)
        } else {
            format!("{dot} {} — {}", i.title, truncate(&i.message, 50))
        };
        let id = &i.widget_id;
        items.push(Box::new(Submenu::with_items(
            app,
            label,
            true,
            &[
                &MenuItem::with_id(app, format!("att-show:{id}"), "Show", true, None::<&str>)?,
                &MenuItem::with_id(app, format!("att-snooze:{id}"), "Snooze 1 Hour", true, None::<&str>)?,
                &MenuItem::with_id(app, format!("att-ack:{id}"), "Acknowledge", true, None::<&str>)?,
            ],
        )?));
    }

    items.push(Box::new(PredefinedMenuItem::separator(app)?));
    match focus::status(app) {
        Status::NoWidget => items.push(Box::new(MenuItem::with_id(app, "focus-none", "Add a Focus Widget to Start Focusing", false, None::<&str>)?)),
        Status::Idle => {
            let times: Vec<MenuItem<Wry>> = [15, 25, 45, 60]
                .iter()
                .map(|m| MenuItem::with_id(app, format!("focus-start:{m}"), format!("{m} Minutes"), true, None::<&str>))
                .collect::<tauri::Result<_>>()?;
            let refs: Vec<&dyn IsMenuItem<Wry>> = times.iter().map(|m| m as &dyn IsMenuItem<Wry>).collect();
            items.push(Box::new(Submenu::with_items(app, "Start Focus", true, &refs)?));
        }
        status => {
            let (id, label) = if status == Status::Paused { ("focus-resume", "Resume Focus") } else { ("focus-pause", "Pause Focus") };
            items.push(Box::new(MenuItem::with_id(app, id, label, true, None::<&str>)?));
            items.push(Box::new(MenuItem::with_id(app, "focus-end", "End Focus", true, None::<&str>)?));
        }
    }

    let autostart = app.autolaunch().is_enabled().unwrap_or(false);
    items.push(Box::new(PredefinedMenuItem::separator(app)?));
    items.push(Box::new(MenuItem::with_id(app, MENU_WEEKLY_STUDIO, "Open Weekly Studio", true, None::<&str>)?));
    items.push(Box::new(MenuItem::with_id(app, MENU_TIDY, "Tidy Up Todoist", true, None::<&str>)?));
    items.push(Box::new(MenuItem::with_id(app, "raise", "Manage Widgets (⌃⌥Space)", true, None::<&str>)?));
    items.push(Box::new(PredefinedMenuItem::separator(app)?));
    items.push(Box::new(CheckMenuItem::with_id(app, "autostart", "Launch at Login", true, autostart, None::<&str>)?));
    items.push(Box::new(MenuItem::with_id(app, "claude-folder", "Claude Folder…", true, None::<&str>)?));
    items.push(Box::new(PredefinedMenuItem::separator(app)?));
    items.push(Box::new(MenuItem::with_id(app, "quit", "Quit Talos", true, None::<&str>)?));

    let refs: Vec<&dyn IsMenuItem<Wry>> = items.iter().map(|b| b.as_ref()).collect();
    Menu::with_items(app, &refs)
}

/// Dev builds (`pnpm app`, identifier *.dev) say so next to the icon, so they can't be mistaken for release.
fn title(dev: bool, count: usize, countdown: Option<String>) -> Option<String> {
    let parts: Vec<String> = [dev.then(|| "DEV".to_string()), (count > 0).then(|| count.to_string()), countdown].into_iter().flatten().collect();
    (!parts.is_empty()).then(|| parts.join(" "))
}

/// Update the text beside the icon. Separate from `refresh`: replacing the menu closes it if open.
pub fn update_title(app: &AppHandle) {
    let Some(tray) = app.tray_by_id(TRAY_ID) else { return };
    let count = app.state::<AttentionState>().attention.lock().unwrap().active(now_ms()).len();
    let dev = app.config().identifier.ends_with(".dev");
    let _ = tray.set_title(title(dev, count, focus::countdown(app)));
}

/// Rebuild the menu and update icon color + count from the current attention state.
pub fn refresh(app: &AppHandle) {
    let Some(tray) = app.tray_by_id(TRAY_ID) else { return };
    let now = now_ms();
    let state = app.state::<AttentionState>();
    let (active, level) = {
        let att = state.attention.lock().unwrap();
        (att.active(now), att.highest(now))
    };
    *state.last_active.lock().unwrap() = Some(active);
    let icon = match level {
        Level::Ok => ICON_OK,
        Level::Warn => ICON_WARN,
        Level::Alert => ICON_ALERT,
    };
    if let Ok(img) = Image::from_bytes(icon) {
        let _ = tray.set_icon(Some(img));
        // Template = macOS tints it for light/dark menu bars; colored states keep their color.
        let _ = tray.set_icon_as_template(level == Level::Ok);
    }
    update_title(app);
    if let Ok(menu) = build_menu(app) {
        let _ = tray.set_menu(Some(menu));
    }
}

fn on_menu(app: &AppHandle, id: &str) {
    if let Some(w) = id.strip_prefix("att-show:") {
        crate::set_raised(app, true);
        let _ = app.emit("focus-widget", w);
        return;
    }
    if let Some(w) = id.strip_prefix("att-snooze:") {
        app.state::<AttentionState>().attention.lock().unwrap().snooze(w, now_ms() + SNOOZE_MS);
        return refresh(app);
    }
    if let Some(w) = id.strip_prefix("att-ack:") {
        app.state::<AttentionState>().attention.lock().unwrap().ack(w);
        return refresh(app);
    }
    if let Some(m) = id.strip_prefix("focus-start:") {
        return focus::command(app, "start", m.parse().ok());
    }
    match id {
        "focus-pause" => focus::command(app, "pause", None),
        "focus-resume" => focus::command(app, "resume", None),
        "focus-end" => focus::command(app, "end", None),
        MENU_WEEKLY_STUDIO | MENU_TIDY => {
            let app2 = app.clone();
            let tidy = id == MENU_TIDY;
            tauri::async_runtime::spawn(async move {
                if let Err(e) = crate::show_weekly_studio(app2, tidy).await {
                    eprintln!("open_weekly_studio failed: {e}");
                }
            });
        }
        // Edit mode always shows the widget gallery.
        "raise" => crate::set_raised(app, true),
        "autostart" => {
            let al = app.autolaunch();
            let _ = if al.is_enabled().unwrap_or(false) { al.disable() } else { al.enable() };
            refresh(app);
        }
        "claude-folder" => crate::assistant::pick_folder_from_menu(app),
        "quit" => app.exit(0),
        _ => {}
    }
}

pub fn setup(app: &AppHandle) -> tauri::Result<()> {
    TrayIconBuilder::with_id(TRAY_ID)
        .icon(Image::from_bytes(ICON_OK)?)
        .icon_as_template(true)
        .menu(&build_menu(app)?)
        .on_menu_event(|app, e| on_menu(app, e.id().as_ref()))
        .build(app)?;
    refresh(app);
    // Snoozes expire on their own; only rebuild the menu when active attention actually changes.
    let handle = app.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(60));
        let changed = {
            let state = handle.state::<AttentionState>();
            let att = state.attention.lock().unwrap();
            let mut last = state.last_active.lock().unwrap();
            attention_changed(&att, &mut last, now_ms())
        };
        if changed {
            refresh(&handle);
        }
    });
    Ok(())
}

#[tauri::command]
pub fn report_attention(app: AppHandle, widget_id: String, title: String, level: Level, message: String) {
    let notify = app
        .state::<AttentionState>()
        .attention
        .lock()
        .unwrap()
        .report(Item { widget_id, title, level, message }, now_ms());
    if let Some(i) = notify {
        let _ = app
            .notification()
            .builder()
            .title(format!("{} needs attention", i.title))
            .body(if i.message.is_empty() { "Open Talos to see details." } else { &i.message })
            .show();
    }
    refresh(&app);
}

/// A widget was deleted or unmounted: drop its attention entry.
#[tauri::command]
pub fn forget_attention(app: AppHandle, widget_id: String) {
    app.state::<AttentionState>().attention.lock().unwrap().remove(&widget_id);
    refresh(&app);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn title_combines_whatever_applies() {
        assert_eq!(title(false, 0, None), None);
        assert_eq!(title(true, 0, None).as_deref(), Some("DEV"));
        assert_eq!(title(true, 2, None).as_deref(), Some("DEV 2"));
        assert_eq!(title(false, 2, None).as_deref(), Some("2"));
        assert_eq!(title(false, 0, Some("18:27".into())).as_deref(), Some("18:27"));
        assert_eq!(title(true, 1, Some("18:27".into())).as_deref(), Some("DEV 1 18:27"));
    }

    #[test]
    fn tray_timer_skips_rebuild_until_attention_or_snooze_changes() {
        let mut att = Attention::default();
        let mut last = None;
        assert!(attention_changed(&att, &mut last, 0), "initial tick records baseline");
        assert!(!attention_changed(&att, &mut last, 60_000), "idle tick skips rebuild");

        att.report(Item { widget_id: "w1".into(), title: "Pulse".into(), level: Level::Warn, message: "stale".into() }, 60_000);
        att.snooze("w1", 120_000);
        assert!(!attention_changed(&att, &mut last, 90_000), "still snoozed, active list unchanged");
        assert!(attention_changed(&att, &mut last, 120_000), "snooze expiry triggers rebuild");
        assert!(!attention_changed(&att, &mut last, 180_000), "subsequent unchanged tick skips rebuild");
    }
}
