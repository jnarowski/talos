---
name: daily-brief
template_sha: {{template_sha}}
description: |
  Morning brief for {{name}}'s day. Runs /pulse and puts what needs attention across the quarter's
  projects at the top, preps each of today's meetings with the /meeting-prep types, summarizes the
  previous business day's meetings, then runs /action-items to suggest follow-ups in Todoist. Writes
  plan/brief.md and ~/.config/talos/meeting-prep.json for the Talos Agenda widget. Designed to run
  unattended each morning as a scheduled task, or manually with an optional date argument.
argument-hint: "[YYYY-MM-DD]"
---

# Daily Brief

Writes one note at a fixed path, `plan/brief.md`, holding only the current day's brief as one `## YYYY-MM-DD` section. Earlier days move to `plan/archive/brief-YYYY-MM-DD.md`. Paths are relative to the Talos repo root. Timezone is {{timezone}}.

This runs unattended. Never stop to ask questions. When a source fails or isn't connected, note it in `### Source Issues` and keep going. Todoist is required; Google Calendar, Granola, Linear and Slack are optional. Each part below says what to do without its source.

**Skipped integrations.** A setting of `none` below (Slack id, Linear workspace, ignore list) means it was skipped at setup: treat that integration as not connected, and match no meetings against an ignore list of `none`. To tell whether an integration is connected, look for its tools by name (for example `list_events` for Calendar, `get_project` for Linear, `search_meetings` for Granola, `slack_search_public_and_private` for Slack), whichever server provides them: a claude.ai connector or a local MCP. Tools may be deferred: if a tool isn't loaded, search for it (ToolSearch) before deciding. Only treat an integration as not connected when that search finds nothing or its first call fails on authentication.

The brief has three parts, and each also runs on its own: `/pulse`, `/meeting-prep`, `/action-items`. The brief does no pulse, prep or action-item logic of its own: it follows those skills' files.

## Step 1: Target date

Date comes from `$ARGUMENTS` if one is given, otherwise today: `TZ="{{timezone}}" date +%Y-%m-%d`. The **previous business day** is the day before, or Friday when the target date is a Monday.

## Step 2: Run the pulse

Follow `.claude/skills/pulse/SKILL.md` for the target date, all the way through its Step 5. It writes `plan/pulse.md` and `~/.config/talos/pulse.json`, which the rest of this brief reads.

If the pulse fails, add `Pulse: <what failed>` to Source Issues, leave `### Pulse` out, and keep going.

## Step 3: Pull the calendar

Without Google Calendar connected, add `Calendar not connected: no meeting prep` to Source Issues, write `### Today` as `Calendar not connected.`, skip Steps 4, 5 and 7b, and go on to Step 6.

Otherwise, `list_events` with `orderBy: startTime`:
- the target date (00:00 to 23:59)
- the previous business day

## Step 4: Prep today's meetings

For each event today, follow `.claude/skills/meeting-prep/SKILL.md` Steps 2–3: classify it and gather context for its type (and its base type, when it extends one). Then write its block from the type file's Brief block (layered on the base type's, when it extends one) and the rules in Step 7, not meeting-prep's Step 4. Skip events don't show up at all.

Also leave these out of the brief entirely, whatever their type:

- Events where the user is optional (their attendee entry has `optionalAttendee: true`).
- Meetings on the ignore list, matched by exact title: {{meeting_ignore_list}}.

They don't count toward `(N meetings · X need prep)` either.

## Step 5: Yesterday's takeaways

Skip this without Granola, and leave `### Yesterday` out.

For each event on the previous business day, apply the same Skip and ignore rules as Step 4. Find its notes with `search_meetings` (that date, title keywords), then read them with `get_meetings`. Check owners and decisions against the transcript with `search_transcripts` when transcripts are available, before stating them as fact.

Write the takeaways in the Finished meetings format from Step 7. Leave out a meeting with no notes, and don't count these toward `(N meetings · X need prep)`.

## Step 6: Pulse context for the brief

Read `~/.config/talos/pulse.json` and `~/.config/talos/quarterly-focus.json`. The pulse holds status keyed by `projectId`. The focus file holds each project's `label` and `owner` under the same `id`, so join them by id. Don't research anything new.

1. **`### Pulse`** is the pulse note's `### Needs your attention` lines, copied as written, with the `+N more` line if there is one. Then one line: `Full pulse: plan/pulse.md`. When the pulse says nothing needs the user, write that one line instead.
2. **Raise lines in meeting prep.** For each of today's meetings, check its attendees against the owners (from quarterly-focus.json, or the pulse project's `owner` when set) of work projects that are stalled, slow, or have an item in the pulse's `attention` list. When one matches, add one bullet at the top of that meeting's **Know**: `Raise: <project> · <the pulse's one-liner or attention text>`, with its link. Match named attendees only: a group invite doesn't count, and neither does the user. At most one Raise bullet per project per day, on the first matching meeting. It counts toward the Know limit of 3.

## Step 7: Write the brief

If `plan/brief.md` exists and holds a section for an earlier date, move that section to `plan/archive/brief-YYYY-MM-DD.md` unchanged (create `plan/archive/` if needed; if that file already exists, leave it and report it). A section for the same date gets replaced in place. Then write the file:

```markdown
# Daily Brief

## YYYY-MM-DD (Weekday)

### Source Issues
- (only if something failed or isn't connected, one line each)

### Pulse
(Needs your attention, from the pulse)

### Today
(N meetings · X need prep)

#### 9:00–9:30 AM · [Title](htmlLink)

### Yesterday
(previous business day's takeaways; leave out if there are none)

#### 9:00–9:30 AM · [Title](htmlLink)

### Suggested
(filled in by Step 8)
```

Each meeting's block comes from its type file's **Brief block** section (`.claude/skills/meeting-prep/types/`), which sets the sections and their order. The user should get what they need in 20 seconds per meeting. These rules apply to every type:

- The italic line under the title: `*<Type> · organizer: <name> · with <names>*`, plus the minutes doc link and `· Linear: [Project](url)` when there's a match, so a wrong guess is easy to spot.
- **Know:** at most 3 bullets. **Ask:** at most 3. **Open:** at most 3 links, on one line.
- **Last time:** at most 4 lines, Late and Open first. Done items only appear when there's room. Leave it out when there's no carryover. (1:1s list every commitment.)
- The `Since <date>:` Linear bullet goes first in Know, and only when something material changed.
- Every bullet is one line, about 20 words at most. Leave out anything that wouldn't change what the user says or asks. Links carry the detail.
- **Finished meetings:** applies to everything under `### Yesterday`, and to any of today's meetings that ended before the brief ran. Write the title line, then `Done. From the [Granola notes](url):` and at most 3 bullets on key takeaways and the user's follow-ups.
- Use 12-hour times in {{timezone}} and link the title to the event's `htmlLink`.
- Everything inside a day sits one heading level below the date, so meeting headings are `####`.
- Put meetings in time order. On a day with no meetings to prep, `### Today` says "No meetings to prep." in one line.
- Plain words, no em dashes, no filler.

## Step 7b: Talos meeting prep

Skip this step when the target date isn't today: Talos shows only today's prep, and a backfill run would overwrite it.

Write the same blocks to `~/.config/talos/meeting-prep.json`, so the Talos Agenda widget can show each meeting's prep when the user clicks the event. Do this even when sources failed: write whatever `### Today` holds. Don't research anything new. Copy from the blocks you just wrote.

```json
{
  "date": "YYYY-MM-DD",
  "generatedAt": "<ISO datetime with offset>",
  "meetings": [
    {
      "seriesId": "<the event's recurringEventId, or its id when it has none>",
      "title": "<calendar event title, verbatim>",
      "start": "<event start, ISO datetime with offset>",
      "tier": "One-off",
      "summary": "<the Goal line, or a one-line gist when there's no Goal>",
      "sections": [
        { "heading": "Know", "items": ["<one bullet, inline markdown links allowed>"] },
        { "heading": "Ask", "items": ["…"] }
      ],
      "links": [{ "label": "Oct 22 notes", "url": "https://…" }]
    }
  ]
}
```

- One entry per meeting under `### Today`, finished ones included. Leave out everything the brief leaves out.
- `seriesId` is the event's `recurringEventId`, or its `id` for a one-off. Talos matches on it first, so prep stays attached when a meeting moves after the brief runs. `title` and `start` must be the calendar event's own title and start time; Talos falls back to matching by them.
- `tier` is the meeting's type name (`1:1`, `Recurring`, `External`, `One-off`).
- `sections` follow the block in the order its type file gives (Goal goes in `summary`, not a section); for finished meetings, one `Done` section with its takeaways. Each bullet is one item. Leave out a section with no bullets.
- `links` hold the block's **Open** links plus the minutes doc and matched Linear project from the italic line. http(s) URLs only, Linear project first. Label each with the real name, short enough for a chip ("Search rewrite RFC", "Oct 22 notes"), not its type. Talos picks the icon from the URL's host.
- Write it with a short script using a JSON encoder: create `~/.config/talos/` if needed, write a temp file in that folder, then `mv` it over `meeting-prep.json`. Replace the whole file each run.
- **Verify it.** Run `node scripts/validate-data.mjs meeting-prep`. It prints `ok`, or one line per problem. Then check yourself that `date` is the target date, every `start` falls on it in {{timezone}}, no two meetings share a start minute and title, and every meeting matches one of today's calendar events by `seriesId`, or by start minute and title. Fix the file and verify again, once. If it still fails, add `Talos meeting prep: <first problem>` to Source Issues and keep going.

## Step 8: Suggest action items

Follow `.claude/skills/action-items/SKILL.md` for the previous business day. Under `### Suggested` in the brief, write one line per suggestion added (`- <content> · from [<source>](<link>)`), or `No new suggestions.` If it failed or had no sources, put its message in Source Issues instead and leave `### Suggested` out.

## Step 9: Report

Print one line: meetings prepped, attention items, suggestions added, and the path to the brief.
