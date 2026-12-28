//! Calendar events via EventKit: every account synced into macOS Calendar (iCloud, Google,
//! Exchange, CalDAV). macOS asks for access once; the usage string lives in Info.plist.

use std::sync::mpsc;

use block2::RcBlock;
use objc2::rc::Retained;
use objc2::runtime::Bool;
use objc2_app_kit::{NSColor, NSColorSpace};
use objc2_event_kit::{
    EKAuthorizationStatus, EKCalendar, EKEntityType, EKEvent, EKEventAvailability, EKEventStatus, EKEventStore, EKParticipantRole,
    EKParticipantStatus,
};
use objc2_foundation::{NSArray, NSDate, NSError, NSString};
use serde::Serialize;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CalEvent {
    id: String,
    title: String,
    /// Epoch milliseconds.
    start: f64,
    end: f64,
    all_day: bool,
    calendar: String,
    /// `#rrggbb`, or empty if the calendar has no color.
    color: String,
    location: Option<String>,
    notes: Option<String>,
    url: Option<String>,
    /// You're an optional attendee, or RSVP'd Maybe.
    optional: bool,
    /// You said no.
    declined: bool,
    /// Shown as free, so it doesn't take up time.
    free: bool,
    /// The series (or one-off) id as Google Calendar names it; see `series_id`.
    series_id: Option<String>,
}

#[derive(Serialize)]
pub struct CalInfo {
    id: String,
    title: String,
    /// Account name, e.g. "iCloud" or an email address.
    source: String,
    color: String,
}

/// `#rrggbb`, or empty if the color can't be converted to sRGB.
fn hex(color: &NSColor) -> String {
    let Some(c) = color.colorUsingColorSpace(&NSColorSpace::sRGBColorSpace()) else { return String::new() };
    let b = |v: f64| (v.clamp(0.0, 1.0) * 255.0).round() as u8;
    format!("#{:02x}{:02x}{:02x}", b(c.redComponent()), b(c.greenComponent()), b(c.blueComponent()))
}

/// Whether your own attendee entry is optional or tentative. False for events without attendees.
unsafe fn is_optional(ev: &EKEvent) -> bool {
    let Some(attendees) = ev.attendees() else { return false };
    let me = attendees.iter().find(|p| p.isCurrentUser());
    me.is_some_and(|p| p.participantRole() == EKParticipantRole::Optional || p.participantStatus() == EKParticipantStatus::Tentative)
}

/// Whether you declined the invitation.
unsafe fn is_declined(ev: &EKEvent) -> bool {
    let Some(attendees) = (unsafe { ev.attendees() }) else { return false };
    attendees.iter().any(|p| unsafe { p.isCurrentUser() && p.participantStatus() == EKParticipantStatus::Declined })
}

/// Google's `recurringEventId` (or `id` for a one-off) from EventKit's external identifier, which
/// looks like `<id>@google.com` or `<id>@google.com/RID=<n>` for an occurrence. Stays put when one
/// occurrence is moved, so meeting prep can find a rescheduled event.
fn series_id(external: &str) -> String {
    let base = external.split("/RID=").next().unwrap_or(external);
    base.strip_suffix("@google.com").unwrap_or(base).to_string()
}

const DENIED: &str = "Calendar access denied. Allow Talos in System Settings → Privacy & Security → Calendars.";

/// Blocks until the user answers the permission prompt (only shown the first time).
fn ensure_access(store: &EKEventStore) -> Result<(), String> {
    let status = unsafe { EKEventStore::authorizationStatusForEntityType(EKEntityType::Event) };
    if status == EKAuthorizationStatus::FullAccess {
        return Ok(());
    }
    if status != EKAuthorizationStatus::NotDetermined {
        return Err(DENIED.into());
    }
    let (tx, rx) = mpsc::channel();
    let done = RcBlock::new(move |granted: Bool, _err: *mut NSError| {
        let _ = tx.send(granted.as_bool());
    });
    unsafe { store.requestFullAccessToEventsWithCompletion(RcBlock::as_ptr(&done)) };
    if rx.recv().unwrap_or(false) { Ok(()) } else { Err(DENIED.into()) }
}

/// `calendars`: calendar ids to include; `None` = all. Ids that no longer exist are ignored.
fn list(start_ms: f64, end_ms: f64, calendars: Option<Vec<String>>) -> Result<Vec<CalEvent>, String> {
    let store = unsafe { EKEventStore::new() };
    ensure_access(&store)?;
    let filter: Option<Retained<NSArray<EKCalendar>>> = calendars.map(|ids| {
        let cals: Vec<_> =
            ids.iter().filter_map(|id| unsafe { store.calendarWithIdentifier(&NSString::from_str(id)) }).collect();
        NSArray::from_retained_slice(&cals)
    });
    // An empty array would mean "all calendars" to EventKit; nothing selected still exists, so nothing to show.
    if filter.as_ref().is_some_and(|f| f.count() == 0) {
        return Ok(Vec::new());
    }
    let start = NSDate::dateWithTimeIntervalSince1970(start_ms / 1000.0);
    let end = NSDate::dateWithTimeIntervalSince1970(end_ms / 1000.0);
    let events = unsafe {
        let pred = store.predicateForEventsWithStartDate_endDate_calendars(&start, &end, filter.as_deref());
        store.eventsMatchingPredicate(&pred)
    };
    let mut out = Vec::new();
    for ev in events.iter() {
        unsafe {
            if ev.status() == EKEventStatus::Canceled {
                continue;
            }
            let cal = ev.calendar();
            let color = cal.as_ref().map(|c| hex(&c.color())).unwrap_or_default();
            let start = ev.startDate().timeIntervalSince1970() * 1000.0;
            out.push(CalEvent {
                // Recurring events share an identifier; the start time makes each occurrence unique.
                id: format!("{}@{}", ev.eventIdentifier().map(|s| s.to_string()).unwrap_or_default(), start),
                title: ev.title().to_string(),
                start,
                end: ev.endDate().timeIntervalSince1970() * 1000.0,
                all_day: ev.isAllDay(),
                calendar: cal.map(|c| c.title().to_string()).unwrap_or_default(),
                color,
                location: ev.location().map(|s| s.to_string()).filter(|s| !s.is_empty()),
                notes: ev.notes().map(|s| s.to_string()).filter(|s| !s.trim().is_empty()),
                url: ev.URL().and_then(|u| u.absoluteString()).map(|s| s.to_string()),
                optional: is_optional(&ev),
                declined: is_declined(&ev),
                free: ev.availability() == EKEventAvailability::Free,
                series_id: ev.calendarItemExternalIdentifier().map(|s| series_id(&s.to_string())),
            });
        }
    }
    out.sort_by(|a, b| a.start.total_cmp(&b.start));
    Ok(out)
}

fn calendars() -> Result<Vec<CalInfo>, String> {
    let store = unsafe { EKEventStore::new() };
    ensure_access(&store)?;
    let cals = unsafe { store.calendarsForEntityType(EKEntityType::Event) };
    let mut out: Vec<CalInfo> = cals
        .iter()
        .map(|c| unsafe {
            CalInfo {
                id: c.calendarIdentifier().to_string(),
                title: c.title().to_string(),
                source: c.source().map(|s| s.title().to_string()).unwrap_or_default(),
                color: hex(&c.color()),
            }
        })
        .collect();
    out.sort_by(|a, b| (&a.source, &a.title).cmp(&(&b.source, &b.title)));
    Ok(out)
}

/// Events overlapping [start, end) in `calendars` (ids; omit for all), sorted by start.
/// Errors with a user-facing message when access is denied.
#[tauri::command]
pub async fn calendar_events(start: f64, end: f64, calendars: Option<Vec<String>>) -> Result<Vec<CalEvent>, String> {
    tauri::async_runtime::spawn_blocking(move || list(start, end, calendars)).await.map_err(|e| e.to_string())?
}

/// All event calendars, sorted by account then name.
#[tauri::command]
pub async fn calendar_list() -> Result<Vec<CalInfo>, String> {
    tauri::async_runtime::spawn_blocking(calendars).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::series_id;

    #[test]
    fn series_id_strips_google_suffix_and_occurrence() {
        assert_eq!(series_id("abc123seriesidweekly000001@google.com/RID=817145100"), "abc123seriesidweekly000001");
        assert_eq!(series_id("abc123seriesidsplit0000002_R20260319T180000@google.com/RID=1"), "abc123seriesidsplit0000002_R20260319T180000");
        assert_eq!(series_id("abc123seriesidsingle000003@google.com"), "abc123seriesidsingle000003");
        assert_eq!(series_id("9ED96CBD-12C3-4EB1-8CC8-1EDFB8A09728"), "9ED96CBD-12C3-4EB1-8CC8-1EDFB8A09728");
    }
}
