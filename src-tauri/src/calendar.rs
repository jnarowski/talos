//! Calendar events via EventKit: every account synced into macOS Calendar (iCloud, Google,
//! Exchange, CalDAV). macOS asks for access once; the usage string lives in Info.plist.

use std::sync::mpsc;

use block2::RcBlock;
use objc2::rc::Retained;
use objc2::runtime::Bool;
use objc2_app_kit::{NSColor, NSColorSpace};
use objc2_event_kit::{
    EKAuthorizationStatus, EKCalendar, EKEntityType, EKEvent, EKEventAvailability, EKEventStatus, EKEventStore, EKParticipantRole,
    EKParticipantStatus, EKSpan,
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

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreatedCalEvent {
    id: String,
    title: String,
    start: f64,
    end: f64,
    calendar_id: String,
    calendar: String,
    notes: Option<String>,
}

#[derive(Debug, PartialEq)]
struct CreateEventInput {
    title: String,
    start_ms: f64,
    end_ms: f64,
    calendar_id: Option<String>,
    notes: Option<String>,
}

fn validate_create_input(
    title: &str,
    start_ms: f64,
    end_ms: f64,
    calendar_id: Option<&str>,
    notes: Option<&str>,
) -> Result<CreateEventInput, String> {
    let title = title.trim();
    if title.is_empty() {
        return Err("Event title cannot be empty.".into());
    }
    if !start_ms.is_finite() || !end_ms.is_finite() {
        return Err("Event start and end times must be valid timestamps.".into());
    }
    if end_ms <= start_ms {
        return Err("Event end time must be after start time.".into());
    }
    let calendar_id = match calendar_id {
        Some(id) => {
            let trimmed = id.trim();
            if trimmed.is_empty() {
                return Err("Calendar ID cannot be empty.".into());
            }
            Some(trimmed.to_string())
        }
        None => None,
    };
    let notes = notes.map(|n| n.trim().to_string()).filter(|n| !n.is_empty());
    Ok(CreateEventInput { title: title.to_string(), start_ms, end_ms, calendar_id, notes })
}

fn validate_delete_input(event_id: &str) -> Result<String, String> {
    let trimmed = event_id.trim();
    if trimmed.is_empty() {
        return Err("Event ID cannot be empty.".into());
    }
    if trimmed.contains('@') {
        return Err(
            "Composite occurrence IDs containing '@' cannot be deleted safely; pass an EventKit event identifier."
                .into(),
        );
    }
    Ok(trimmed.to_string())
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

fn create_event(input: CreateEventInput) -> Result<CreatedCalEvent, String> {
    let store = unsafe { EKEventStore::new() };
    ensure_access(&store)?;
    let cal = match &input.calendar_id {
        Some(id) => unsafe { store.calendarWithIdentifier(&NSString::from_str(id)) }
            .ok_or_else(|| format!("Calendar not found: {id}"))?,
        None => unsafe { store.defaultCalendarForNewEvents() }
            .ok_or_else(|| "No default calendar available for new events.".to_string())?,
    };
    if unsafe { !cal.allowsContentModifications() } {
        return Err(format!("Calendar \"{}\" is read-only.", unsafe { cal.title() }));
    }
    let ev = unsafe { EKEvent::eventWithEventStore(&store) };
    let title = NSString::from_str(&input.title);
    let start = NSDate::dateWithTimeIntervalSince1970(input.start_ms / 1000.0);
    let end = NSDate::dateWithTimeIntervalSince1970(input.end_ms / 1000.0);
    unsafe {
        ev.setTitle(Some(&title));
        ev.setStartDate(Some(&start));
        ev.setEndDate(Some(&end));
        ev.setCalendar(Some(&cal));
        if let Some(ref notes) = input.notes {
            let ns_notes = NSString::from_str(notes);
            ev.setNotes(Some(&ns_notes));
        }
        store
            .saveEvent_span_commit_error(&ev, EKSpan::ThisEvent, true)
            .map_err(|e| format!("Failed to create calendar event: {}", e.localizedDescription()))?;
    }
    let id = unsafe { ev.eventIdentifier() }
        .map(|s| s.to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Calendar event saved but returned no identifier.".to_string())?;
    let calendar_id = unsafe { cal.calendarIdentifier().to_string() };
    let calendar = unsafe { cal.title().to_string() };
    Ok(CreatedCalEvent {
        id,
        title: input.title,
        start: input.start_ms,
        end: input.end_ms,
        calendar_id,
        calendar,
        notes: input.notes,
    })
}

fn delete_event(event_id: &str) -> Result<(), String> {
    let store = unsafe { EKEventStore::new() };
    ensure_access(&store)?;
    let ev = unsafe { store.eventWithIdentifier(&NSString::from_str(event_id)) }
        .ok_or_else(|| format!("Calendar event not found: {event_id}"))?;
    if unsafe { ev.calendar().is_some_and(|c| !c.allowsContentModifications()) } {
        return Err("Calendar is read-only and cannot delete this event.".into());
    }
    unsafe {
        store
            .removeEvent_span_commit_error(&ev, EKSpan::ThisEvent, true)
            .map_err(|e| format!("Failed to delete calendar event: {}", e.localizedDescription()))
    }
}

/// All event calendars, sorted by account then name.
#[tauri::command]
pub async fn calendar_list() -> Result<Vec<CalInfo>, String> {
    tauri::async_runtime::spawn_blocking(calendars).await.map_err(|e| e.to_string())?
}

/// Create a calendar event (e.g. a Weekly Studio focus block) via EventKit.
#[tauri::command]
pub async fn calendar_create_event(
    title: String,
    start_ms: f64,
    end_ms: f64,
    calendar_id: Option<String>,
    notes: Option<String>,
) -> Result<CreatedCalEvent, String> {
    let input = validate_create_input(&title, start_ms, end_ms, calendar_id.as_deref(), notes.as_deref())?;
    tauri::async_runtime::spawn_blocking(move || create_event(input))
        .await
        .map_err(|e| e.to_string())?
}

/// Delete a calendar event by its EventKit identifier.
#[tauri::command]
pub async fn calendar_delete_event(event_id: String) -> Result<(), String> {
    let id = validate_delete_input(&event_id)?;
    tauri::async_runtime::spawn_blocking(move || delete_event(&id))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::{series_id, validate_create_input, validate_delete_input};

    #[test]
    fn series_id_strips_google_suffix_and_occurrence() {
        assert_eq!(series_id("abc123seriesidweekly000001@google.com/RID=817145100"), "abc123seriesidweekly000001");
        assert_eq!(series_id("abc123seriesidsplit0000002_R20260319T180000@google.com/RID=1"), "abc123seriesidsplit0000002_R20260319T180000");
        assert_eq!(series_id("abc123seriesidsingle000003@google.com"), "abc123seriesidsingle000003");
        assert_eq!(series_id("9ED96CBD-12C3-4EB1-8CC8-1EDFB8A09728"), "9ED96CBD-12C3-4EB1-8CC8-1EDFB8A09728");
    }

    #[test]
    fn create_event_validation_trims_and_rejects_invalid_inputs() {
        let ok = validate_create_input(
            "  Deep work: Q4 review  ",
            1_700_000_000_000.0,
            1_700_003_600_000.0,
            Some("  cal-1  "),
            Some("  Protected block  "),
        )
        .unwrap();
        assert_eq!(ok.title, "Deep work: Q4 review");
        assert_eq!(ok.calendar_id.as_deref(), Some("cal-1"));
        assert_eq!(ok.notes.as_deref(), Some("Protected block"));

        let default_cal = validate_create_input("Focus", 1000.0, 2000.0, None, Some("   ")).unwrap();
        assert_eq!(default_cal.calendar_id, None);
        assert_eq!(default_cal.notes, None);

        assert!(validate_create_input("   ", 1000.0, 2000.0, None, None).is_err());
        assert!(validate_create_input("Focus", 2000.0, 2000.0, None, None).is_err());
        assert!(validate_create_input("Focus", 3000.0, 2000.0, None, None).is_err());
        assert!(validate_create_input("Focus", f64::NAN, 2000.0, None, None).is_err());
        assert!(validate_create_input("Focus", 1000.0, f64::INFINITY, None, None).is_err());
        assert!(validate_create_input("Focus", 1000.0, 2000.0, Some("   "), None).is_err());
    }

    #[test]
    fn delete_event_validation_rejects_empty_and_composite_occurrence_ids() {
        assert_eq!(validate_delete_input("  evt-123  ").unwrap(), "evt-123");
        assert_eq!(validate_delete_input("9ED96CBD-12C3-4EB1-8CC8-1EDFB8A09728:ABC").unwrap(), "9ED96CBD-12C3-4EB1-8CC8-1EDFB8A09728:ABC");
        assert!(validate_delete_input("").is_err());
        assert!(validate_delete_input("   \t\n ").is_err());

        let composite_err = validate_delete_input("ABC-123:DEF@1700000000000").unwrap_err();
        assert!(composite_err.contains("Composite occurrence IDs"));
        assert!(validate_delete_input("user@example.com").is_err());
        assert!(validate_delete_input("@1700000000000").is_err());
    }

    #[test]
    fn async_commands_reject_invalid_inputs_before_touching_eventkit() {
        let create_err = tauri::async_runtime::block_on(super::calendar_create_event(
            "   ".into(),
            1000.0,
            2000.0,
            None,
            None,
        ))
        .err()
        .expect("empty title must fail");
        assert!(create_err.contains("title"));

        let range_err = tauri::async_runtime::block_on(super::calendar_create_event(
            "Focus block".into(),
            2000.0,
            1000.0,
            None,
            None,
        ))
        .err()
        .expect("end <= start must fail");
        assert!(range_err.contains("after start"));

        let delete_err = tauri::async_runtime::block_on(super::calendar_delete_event("   ".into()))
            .err()
            .expect("empty event_id must fail");
        assert!(delete_err.contains("Event ID"));

        let composite_delete_err =
            tauri::async_runtime::block_on(super::calendar_delete_event("ABC-123:DEF@1700000000000".into()))
                .err()
                .expect("composite occurrence ID must fail");
        assert!(composite_delete_err.contains("Composite occurrence IDs"));
    }
}
