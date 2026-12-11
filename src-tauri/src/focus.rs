//! Focus sessions: closes the chosen apps until the session ends, except while it's paused. This runs here, not in the
//! widget, because a webview behind other windows gets throttled just when it matters. So does the
//! menu bar countdown. The session itself belongs to the widget: menu actions are sent to it.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_notification::NotificationExt;

use crate::macos::{self, RunningApp};
use crate::tray;

const POLL: Duration = Duration::from_secs(1);
/// An app can refuse to quit (e.g. to ask about unsaved work), so give the user time to answer.
const RETRY: Duration = Duration::from_secs(30);

struct Session {
    apps: Vec<String>,
    message: String,
    /// None while paused: the clock stops and the apps may be opened again.
    ends_at_ms: Option<u64>,
    /// Time left while paused.
    remaining_ms: u64,
    /// When each process was last asked to quit.
    asked: HashMap<i32, Instant>,
}

#[derive(Default)]
struct Inner {
    session: Option<Session>,
    /// Mounted Focus widgets. The first one takes menu actions.
    widgets: Vec<String>,
}

#[derive(Default)]
pub struct FocusState(Mutex<Inner>);

/// What the menu should offer.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Status {
    NoWidget,
    Idle,
    Running,
    Paused,
}

/// Shown as a card in the top layer of every display. See FocusReminder.tsx.
#[derive(Clone, Serialize)]
struct Reminder {
    apps: Vec<String>,
    message: String,
    at: u64,
}

#[derive(Clone, Serialize)]
struct Command {
    owner: String,
    action: String,
    minutes: Option<u32>,
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// Rounded up, so the clock only reads 00:00 at the end.
fn clock(ms: u64) -> String {
    let seconds = ms.div_ceil(1000);
    format!("{:02}:{:02}", seconds / 60, seconds % 60)
}

pub fn status(app: &AppHandle) -> Status {
    let state = app.state::<FocusState>();
    let inner = state.0.lock().unwrap();
    match &inner.session {
        Some(s) if s.ends_at_ms.is_some() => Status::Running,
        Some(_) => Status::Paused,
        None if inner.widgets.is_empty() => Status::NoWidget,
        None => Status::Idle,
    }
}

/// The countdown for the menu bar, if a session is in progress.
pub fn countdown(app: &AppHandle) -> Option<String> {
    let state = app.state::<FocusState>();
    let inner = state.0.lock().unwrap();
    let s = inner.session.as_ref()?;
    Some(match s.ends_at_ms {
        Some(end) => clock(end.saturating_sub(now_ms())),
        None => format!("⏸ {}", clock(s.remaining_ms)),
    })
}

/// Pass a menu action to the Focus widget.
pub fn command(app: &AppHandle, action: &str, minutes: Option<u32>) {
    let owner = app.state::<FocusState>().0.lock().unwrap().widgets.first().cloned();
    if let Some(owner) = owner {
        let _ = app.emit("focus-command", Command { owner, action: action.into(), minutes });
    }
}

/// The running apps on the list that are due a quit request, recording the request.
fn to_close(
    running: &[RunningApp],
    apps: &[String],
    asked: &mut HashMap<i32, Instant>,
    now: Instant,
) -> Vec<RunningApp> {
    let mut closing = Vec::new();
    for a in running.iter().filter(|a| apps.iter().any(|name| name.eq_ignore_ascii_case(&a.name))) {
        if asked.get(&a.pid).is_none_or(|t| now.duration_since(*t) >= RETRY) {
            asked.insert(a.pid, now);
            closing.push(a.clone());
        }
    }
    closing
}

/// Must be called on the main thread.
fn enforce(app: &AppHandle) {
    let state = app.state::<FocusState>();
    let mut inner = state.0.lock().unwrap();
    let Some(s) = inner.session.as_mut().filter(|s| s.ends_at_ms.is_some()) else { return };
    let closing = to_close(&macos::running_apps(), &s.apps, &mut s.asked, Instant::now());
    if closing.is_empty() {
        return;
    }
    closing.iter().for_each(|a| macos::quit_app(a.pid));
    let apps = closing.into_iter().map(|a| a.name).collect();
    let _ = app.emit("focus-reminder", Reminder { apps, message: s.message.clone(), at: now_ms() });
}

pub fn spawn_focus_loop(app: AppHandle) {
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(POLL);
            let state = app.state::<FocusState>();
            let finished = {
                let mut inner = state.0.lock().unwrap();
                let Some(s) = inner.session.as_ref() else { continue };
                let finished = s.ends_at_ms.is_some_and(|end| now_ms() >= end);
                if finished {
                    inner.session = None;
                }
                finished
            };
            if finished {
                let _ = app.notification().builder().title("Focus session complete").show();
                let _ = app.emit("focus-finished", ());
                tray::refresh(&app);
            } else {
                let app2 = app.clone();
                let _ = app.run_on_main_thread(move || enforce(&app2));
                tray::update_title(&app);
            }
        }
    });
}

/// Close `apps` until `ends_at_ms` (or `focus_stop`), replacing any session in progress.
#[tauri::command]
pub fn focus_start(app: AppHandle, apps: Vec<String>, message: String, ends_at_ms: Option<u64>, remaining_ms: u64) {
    app.state::<FocusState>().0.lock().unwrap().session =
        Some(Session { apps, message, ends_at_ms, remaining_ms, asked: HashMap::new() });
    tray::refresh(&app);
}

#[tauri::command]
pub fn focus_stop(app: AppHandle) {
    app.state::<FocusState>().0.lock().unwrap().session = None;
    tray::refresh(&app);
}

/// A Focus widget mounted or unmounted, which decides whether the menu can start a session.
#[tauri::command]
pub fn focus_widget_ready(app: AppHandle, id: String, ready: bool) {
    {
        let state = app.state::<FocusState>();
        let mut inner = state.0.lock().unwrap();
        inner.widgets.retain(|w| *w != id);
        if ready {
            inner.widgets.push(id);
        }
    }
    tray::refresh(&app);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn app(pid: i32, name: &str) -> RunningApp {
        RunningApp { pid, name: name.into() }
    }

    #[test]
    fn clock_rounds_up_to_the_second() {
        assert_eq!(clock(25 * 60_000), "25:00");
        assert_eq!(clock(61_000), "01:01");
        assert_eq!(clock(100), "00:01");
        assert_eq!(clock(0), "00:00");
    }

    #[test]
    fn closes_only_listed_apps_by_exact_name() {
        let running = [app(1, "Slack"), app(2, "Mail"), app(3, "Slack Helper")];
        let closing = to_close(&running, &["slack".into()], &mut HashMap::new(), Instant::now());
        assert_eq!(closing.iter().map(|a| a.pid).collect::<Vec<_>>(), [1]);
    }

    #[test]
    fn waits_before_asking_the_same_process_again() {
        let running = [app(1, "Slack")];
        let apps = ["Slack".to_string()];
        let mut asked = HashMap::new();
        let start = Instant::now();
        assert_eq!(to_close(&running, &apps, &mut asked, start).len(), 1);
        assert_eq!(to_close(&running, &apps, &mut asked, start + POLL).len(), 0);
        assert_eq!(to_close(&running, &apps, &mut asked, start + RETRY).len(), 1);
    }

    #[test]
    fn closes_a_reopened_app_right_away() {
        let apps = ["Slack".to_string()];
        let mut asked = HashMap::new();
        let start = Instant::now();
        to_close(&[app(1, "Slack")], &apps, &mut asked, start);
        assert_eq!(to_close(&[app(2, "Slack")], &apps, &mut asked, start + POLL).len(), 1);
    }
}
