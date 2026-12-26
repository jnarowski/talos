//! Thin macOS glue: display geometry, cursor location, and NSWindow level/Spaces behavior.

use std::collections::HashMap;
use std::ffi::c_void;
use std::ptr::NonNull;

use block2::RcBlock;
use objc2::MainThreadMarker;
use objc2::rc::Retained;
use objc2::runtime::AnyObject;
use objc2_app_kit::{
    NSApplication, NSScreen, NSWindow, NSWindowCollectionBehavior, NSWindowOcclusionState, NSWindowSharingType, NSWorkspace,
    NSWorkspaceActiveSpaceDidChangeNotification,
};
use objc2_foundation::{NSArray, NSDictionary, NSNotification, NSNumber, NSString};
use serde::Serialize;

#[repr(C)]
#[derive(Clone, Copy, Debug, Default)]
pub struct CGPoint {
    pub x: f64,
    pub y: f64,
}

#[repr(C)]
#[derive(Clone, Copy, Debug, Default)]
pub struct CGSize {
    pub width: f64,
    pub height: f64,
}

#[repr(C)]
#[derive(Clone, Copy, Debug, Default)]
pub struct CGRect {
    pub origin: CGPoint,
    pub size: CGSize,
}

#[link(name = "CoreGraphics", kind = "framework")]
unsafe extern "C" {
    fn CGGetActiveDisplayList(max: u32, displays: *mut u32, count: *mut u32) -> i32;
    fn CGDisplayBounds(display: u32) -> CGRect;
    fn CGEventCreate(source: *const c_void) -> *mut c_void;
    fn CGEventGetLocation(event: *mut c_void) -> CGPoint;
    fn CGWindowLevelForKey(key: i32) -> i32;
    fn CGDisplayIsMain(display: u32) -> u32;
    fn CGDisplayRegisterReconfigurationCallback(
        callback: extern "C" fn(u32, u32, *mut c_void),
        user_info: *mut c_void,
    ) -> i32;
    // Private, read-only. There is no public API for Spaces.
    fn CGSMainConnectionID() -> i32;
    fn CGSCopyManagedDisplaySpaces(connection: i32) -> *const c_void;
}

#[link(name = "ColorSync", kind = "framework")]
unsafe extern "C" {
    fn CGDisplayCreateUUIDFromDisplayID(display: u32) -> *const c_void;
}

#[link(name = "CoreFoundation", kind = "framework")]
unsafe extern "C" {
    fn CFRelease(cf: *const c_void);
    fn CFUUIDCreateString(alloc: *const c_void, uuid: *const c_void) -> *const c_void;
    fn CFStringGetCString(s: *const c_void, buf: *mut std::ffi::c_char, size: isize, enc: u32) -> bool;
}

const K_CF_STRING_ENCODING_UTF8: u32 = 0x0800_0100;
const K_CG_DISPLAY_BEGIN_CONFIGURATION_FLAG: u32 = 1;

const K_CG_DESKTOP_ICON_WINDOW_LEVEL_KEY: i32 = 18;
const K_CG_DOCK_WINDOW_LEVEL_KEY: i32 = 7;
const NS_FLOATING_WINDOW_LEVEL: isize = 3;

/// While editing, canvases sit just above the Dock so the gallery sheet can cover it.
fn raised_level() -> isize {
    unsafe { CGWindowLevelForKey(K_CG_DOCK_WINDOW_LEVEL_KEY) as isize + 1 }
}

#[derive(Clone, Debug)]
pub struct Display {
    /// Stable across reboots/replugs (derived from vendor, model and serial).
    pub uuid: String,
    /// As shown in System Settings. None when read off the main thread.
    pub name: Option<String>,
    pub main: bool,
    /// Global points, origin at top-left of the main display (same space as the cursor).
    pub bounds: CGRect,
}

fn display_uuid(id: u32) -> String {
    unsafe {
        let uuid = CGDisplayCreateUUIDFromDisplayID(id);
        if uuid.is_null() {
            return format!("display-{id}");
        }
        let s = CFUUIDCreateString(std::ptr::null(), uuid);
        let mut buf = [0 as std::ffi::c_char; 64];
        let ok = CFStringGetCString(s, buf.as_mut_ptr(), buf.len() as isize, K_CF_STRING_ENCODING_UTF8);
        CFRelease(s);
        CFRelease(uuid);
        if !ok {
            return format!("display-{id}");
        }
        std::ffi::CStr::from_ptr(buf.as_ptr()).to_string_lossy().into_owned()
    }
}

static ON_DISPLAYS_CHANGED: std::sync::OnceLock<Box<dyn Fn() + Send + Sync>> = std::sync::OnceLock::new();

extern "C" fn reconfig_callback(_display: u32, flags: u32, _user: *mut c_void) {
    if flags & K_CG_DISPLAY_BEGIN_CONFIGURATION_FLAG == 0 {
        if let Some(f) = ON_DISPLAYS_CHANGED.get() {
            f();
        }
    }
}

/// Calls `f` after any display is added, removed, moved or changes resolution (once per display, per change).
pub fn on_displays_changed(f: impl Fn() + Send + Sync + 'static) {
    if ON_DISPLAYS_CHANGED.set(Box::new(f)).is_ok() {
        unsafe { CGDisplayRegisterReconfigurationCallback(reconfig_callback, std::ptr::null_mut()) };
    }
}

/// Display names by CGDirectDisplayID. NSScreen is main-thread only, so empty anywhere else.
fn display_names() -> HashMap<u32, String> {
    let Some(mtm) = MainThreadMarker::new() else { return HashMap::new() };
    NSScreen::screens(mtm)
        .iter()
        .filter_map(|screen| {
            let description = screen.deviceDescription();
            let number = description.objectForKey(&NSString::from_str("NSScreenNumber"))?;
            let id = number.downcast::<NSNumber>().ok()?.unsignedIntValue();
            Some((id, screen.localizedName().to_string()))
        })
        .collect()
}

pub fn active_displays() -> Vec<Display> {
    let names = display_names();
    let mut ids = [0u32; 16];
    let mut count = 0u32;
    unsafe {
        if CGGetActiveDisplayList(ids.len() as u32, ids.as_mut_ptr(), &mut count) != 0 {
            return vec![];
        }
        ids[..count as usize]
            .iter()
            .map(|&id| Display {
                uuid: display_uuid(id),
                name: names.get(&id).cloned(),
                main: CGDisplayIsMain(id) != 0,
                bounds: CGDisplayBounds(id),
            })
            .collect()
    }
}

/// A display's Spaces, by uuid. Uuids survive reboots and reordering; a display's first desktop is "".
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Spaces {
    pub current: String,
    pub all: Vec<String>,
}

type Dict = NSDictionary<NSString, AnyObject>;

fn as_dict(obj: Retained<AnyObject>) -> Option<Retained<Dict>> {
    let d = obj.downcast::<NSDictionary>().ok()?;
    // Plist-style dictionary: every key is a string.
    Some(unsafe { Retained::cast_unchecked(d) })
}

fn value_at(d: &Dict, key: &str) -> Option<Retained<AnyObject>> {
    d.objectForKey(&NSString::from_str(key))
}

fn string_at(d: &Dict, key: &str) -> Option<String> {
    Some(value_at(d, key)?.downcast::<NSString>().ok()?.to_string())
}

/// Spaces per "Display Identifier": a display uuid, or "Main" when displays share Spaces.
fn managed_spaces() -> Vec<(String, Spaces)> {
    let raw = unsafe { CGSCopyManagedDisplaySpaces(CGSMainConnectionID()) };
    let Some(list) = (unsafe { Retained::from_raw(raw as *mut NSArray) }) else {
        return vec![];
    };
    list.iter()
        .filter_map(|entry| {
            let entry = as_dict(entry)?;
            let display = string_at(&entry, "Display Identifier")?;
            let current = string_at(&*as_dict(value_at(&entry, "Current Space")?)?, "uuid")?;
            let all = value_at(&entry, "Spaces")?
                .downcast::<NSArray>()
                .ok()?
                .iter()
                .filter_map(|s| string_at(&*as_dict(s)?, "uuid"))
                .collect();
            Some((display, Spaces { current, all }))
        })
        .collect()
}

fn spaces_by_display(managed: &[(String, Spaces)], displays: &[String]) -> HashMap<String, Spaces> {
    let find = |id: &str| managed.iter().find(|(d, _)| d == id).map(|(_, s)| s.clone());
    displays
        .iter()
        .filter_map(|d| Some((d.clone(), find(d).or_else(|| find("Main"))?)))
        .collect()
}

/// Each active display's Spaces, keyed by display uuid.
pub fn display_spaces() -> HashMap<String, Spaces> {
    let displays: Vec<String> = active_displays().into_iter().map(|d| d.uuid).collect();
    spaces_by_display(&managed_spaces(), &displays)
}

/// Calls `f` on the main thread after the active Space changes, on any display. Observes for the
/// life of the app. Must be called on the main thread.
pub fn on_space_changed(f: impl Fn() + 'static) {
    let block = RcBlock::new(move |_: NonNull<NSNotification>| f());
    let center = NSWorkspace::sharedWorkspace().notificationCenter();
    let observer = unsafe {
        center.addObserverForName_object_queue_usingBlock(
            Some(NSWorkspaceActiveSpaceDidChangeNotification),
            None,
            None,
            &block,
        )
    };
    std::mem::forget(observer);
}

/// Cursor location in global points (top-left origin). Safe to call from any thread.
pub fn cursor_location() -> CGPoint {
    unsafe {
        let ev = CGEventCreate(std::ptr::null());
        if ev.is_null() {
            return CGPoint::default();
        }
        let p = CGEventGetLocation(ev);
        CFRelease(ev);
        p
    }
}

/// Convert an AppKit (bottom-left origin) rectangle to top-left global points using the primary screen's height.
fn cocoa_rect_to_top_left(main_height: f64, origin_x: f64, origin_y: f64, width: f64, height: f64) -> CGRect {
    CGRect {
        origin: CGPoint { x: origin_x, y: main_height - (origin_y + height) },
        size: CGSize { width, height },
    }
}

/// Visible work area (excluding menu bar and Dock) of the display under the cursor, falling back to the primary display.
/// Coordinates are top-left global points matching Tauri's `LogicalPosition`. Must be called on the main thread.
pub fn active_work_area() -> Option<CGRect> {
    let mtm = MainThreadMarker::new()?;
    let screens = NSScreen::screens(mtm);
    let first = screens.iter().next()?;
    let main_height = first.frame().size.height;
    let cursor = cursor_location();
    let chosen = screens
        .iter()
        .find(|s| {
            let f = s.frame();
            let r = cocoa_rect_to_top_left(main_height, f.origin.x, f.origin.y, f.size.width, f.size.height);
            cursor.x >= r.origin.x
                && cursor.x < r.origin.x + r.size.width
                && cursor.y >= r.origin.y
                && cursor.y < r.origin.y + r.size.height
        })
        .unwrap_or(first);
    let vf = chosen.visibleFrame();
    Some(cocoa_rect_to_top_left(main_height, vf.origin.x, vf.origin.y, vf.size.width, vf.size.height))
}

fn ns_window<'a>(ptr: *mut c_void) -> &'a NSWindow {
    unsafe { &*(ptr as *const NSWindow) }
}

fn desktop_level() -> isize {
    unsafe { CGWindowLevelForKey(K_CG_DESKTOP_ICON_WINDOW_LEVEL_KEY) as isize }
}

/// Pin a window at the desktop icons' level, on every Space. Like the icons, it stays up for Show
/// Desktop and hides during Mission Control; one level higher, it hides for both.
/// Must be called on the main thread.
pub fn make_desktop_level(ptr: *mut c_void) {
    let w = ns_window(ptr);
    w.setLevel(desktop_level());
    w.setCollectionBehavior(
        NSWindowCollectionBehavior::CanJoinAllSpaces
            | NSWindowCollectionBehavior::IgnoresCycle,
    );
    w.setHasShadow(false);
    // Explicitly allow the widgets in screenshots/screen recordings. (CleanShot's "hide desktop
    // icons" mode still hides them, along with native desktop widgets.)
    w.setSharingType(NSWindowSharingType::ReadOnly);
}

/// macOS treats a click at the icons' level as a click on the wallpaper, which triggers Show Desktop.
/// Step one level up while the cursor is over a widget so its clicks reach the widget.
/// Must be called on the main thread.
pub fn set_desktop_hover(ptr: *mut c_void, hover: bool) {
    ns_window(ptr).setLevel(desktop_level() + hover as isize);
}

/// A running app with a Dock presence.
#[derive(Clone)]
pub struct RunningApp {
    pub pid: i32,
    pub name: String,
}

/// Must be called on the main thread.
pub fn running_apps() -> Vec<RunningApp> {
    objc2_app_kit::NSWorkspace::sharedWorkspace()
        .runningApplications()
        .iter()
        .filter(|a| a.activationPolicy() == objc2_app_kit::NSApplicationActivationPolicy::Regular)
        .filter_map(|a| Some(RunningApp { pid: a.processIdentifier(), name: a.localizedName()?.to_string() }))
        .collect()
}

/// Ask an app to quit, as Cmd-Q would, so it can save or prompt. Must be called on the main thread.
pub fn quit_app(pid: i32) {
    if let Some(a) = objc2_app_kit::NSRunningApplication::runningApplicationWithProcessIdentifier(pid) {
        a.terminate();
    }
}

/// Raise above app windows and the Dock for editing. Must be called on the main thread.
pub fn make_floating(ptr: *mut c_void) {
    ns_window(ptr).setLevel(raised_level());
}

/// The "Always on top" layer while editing: stays above the raised canvases (and their backdrop).
/// Must be called on the main thread.
pub fn make_pinned_raised(ptr: *mut c_void) {
    ns_window(ptr).setLevel(raised_level() + 1);
}

/// "Always on top" layer: above app windows (and above raised canvases, so pinned widgets aren't
/// dimmed by the edit backdrop), on every Space. Must be called on the main thread.
pub fn make_pinned_level(ptr: *mut c_void) {
    make_desktop_level(ptr);
    ns_window(ptr).setLevel(NS_FLOATING_WINDOW_LEVEL + 1);
}

pub fn activate_app() {
    if let Some(mtm) = MainThreadMarker::new() {
        #[allow(deprecated)]
        NSApplication::sharedApplication(mtm).activateIgnoringOtherApps(true);
    }
}

/// Give focus back to whatever app was frontmost before we were raised.
pub fn deactivate_app() {
    if let Some(mtm) = MainThreadMarker::new() {
        NSApplication::sharedApplication(mtm).deactivate();
    }
}

/// Whether any part of the window is visible on screen (false when fully covered by other windows,
/// or the display is asleep/locked). Main thread only.
pub fn is_visible_on_screen(ptr: *mut c_void) -> bool {
    ns_window(ptr).occlusionState().contains(NSWindowOcclusionState::Visible)
}

unsafe extern "C" {
    /// Private libsystem SPI (what Xcode/LLDB use): the spawned process becomes its own
    /// "responsible process" for privacy (TCC) prompts instead of inheriting the terminal's.
    fn responsibility_spawnattrs_setdisclaim(attrs: *mut libc::posix_spawnattr_t, disclaim: libc::c_int) -> libc::c_int;
    static environ: *const *mut libc::c_char;
}

/// Dev builds only. `tauri dev` runs the bare binary from a terminal, so macOS charges privacy
/// requests (e.g. Calendars) to the terminal app, which can't be granted them. Re-launch ourselves
/// with responsibility disclaimed so the prompt is for Talos Dev, and wait for that child.
/// Must run before any threads start. Falls through (runs normally) if the spawn fails.
#[cfg(debug_assertions)]
pub fn relaunch_as_responsible() {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;
    const MARK: &str = "TALOS_DISCLAIMED";

    if std::env::var_os(MARK).is_some() {
        // `tauri dev` kills our launcher on rebuild; don't outlive it.
        let parent = unsafe { libc::getppid() };
        std::thread::spawn(move || loop {
            std::thread::sleep(std::time::Duration::from_millis(500));
            if unsafe { libc::getppid() } != parent {
                std::process::exit(0);
            }
        });
        return;
    }
    let Ok(exe) = std::env::current_exe() else { return };
    let path = CString::new(exe.as_os_str().as_bytes()).unwrap();
    let args: Vec<CString> = std::env::args_os().map(|a| CString::new(a.as_bytes()).unwrap()).collect();
    let mut argv: Vec<*mut libc::c_char> = args.iter().map(|a| a.as_ptr() as *mut _).collect();
    argv.push(std::ptr::null_mut());
    unsafe {
        std::env::set_var(MARK, "1"); // single-threaded here; inherited via `environ`
        let mut attr: libc::posix_spawnattr_t = std::mem::zeroed();
        libc::posix_spawnattr_init(&mut attr);
        responsibility_spawnattrs_setdisclaim(&mut attr, 1);
        let mut pid = 0;
        let rc = libc::posix_spawn(&mut pid, path.as_ptr(), std::ptr::null(), &attr, argv.as_ptr(), environ);
        libc::posix_spawnattr_destroy(&mut attr);
        if rc != 0 {
            eprintln!("relaunch_as_responsible: posix_spawn failed ({rc}); privacy prompts will go to the terminal");
            std::env::remove_var(MARK);
            return;
        }
        let mut status = 0;
        libc::waitpid(pid, &mut status, 0);
        std::process::exit(if libc::WIFEXITED(status) { libc::WEXITSTATUS(status) } else { 1 });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn spaces(current: &str, all: &[&str]) -> Spaces {
        Spaces { current: current.into(), all: all.iter().map(|s| s.to_string()).collect() }
    }

    #[test]
    fn maps_separate_spaces_by_display_uuid() {
        let managed = [("A".to_string(), spaces("", &["", "x"])), ("B".to_string(), spaces("y", &["y"]))];
        let got = spaces_by_display(&managed, &["A".to_string(), "B".to_string(), "C".to_string()]);
        assert_eq!(got.len(), 2);
        assert_eq!(got["A"], spaces("", &["", "x"]));
        assert_eq!(got["B"], spaces("y", &["y"]));
    }

    #[test]
    fn shared_spaces_apply_to_every_display() {
        let managed = [("Main".to_string(), spaces("x", &["", "x"]))];
        let got = spaces_by_display(&managed, &["A".to_string(), "B".to_string()]);
        assert_eq!(got["A"], got["B"]);
        assert_eq!(got["A"].current, "x");
    }

    /// Reads the real WindowServer data, so a change in the private API's shape fails here.
    #[test]
    fn reads_this_machines_spaces() {
        let got = display_spaces();
        println!("{got:#?}");
        assert!(!got.is_empty());
        assert!(got.values().all(|s| s.all.contains(&s.current)));
    }

    #[test]
    fn converts_cocoa_visible_frame_to_top_left_points() {
        // Primary 1440x900 display with 25pt menu bar at top and 70pt Dock at bottom.
        let r = cocoa_rect_to_top_left(900.0, 0.0, 70.0, 1440.0, 805.0);
        assert_eq!((r.origin.x, r.origin.y, r.size.width, r.size.height), (0.0, 25.0, 1440.0, 805.0));

        // Secondary 1920x1080 display positioned directly above primary (AppKit y = 900..1980, 25pt menu bar).
        let above = cocoa_rect_to_top_left(900.0, 0.0, 900.0, 1920.0, 1055.0);
        assert_eq!((above.origin.x, above.origin.y, above.size.width, above.size.height), (0.0, -1055.0, 1920.0, 1055.0));
    }
}
