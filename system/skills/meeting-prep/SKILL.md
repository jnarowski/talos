---
name: meeting-prep
template_sha: {{template_sha}}
description: |
  Prep {{name}} for a meeting: a desired-outcome draft, a timeboxed agenda, attendee context, and
  pre-reads, pulled from Google Calendar, Granola, Linear, Todoist, Gmail and Slack. What it researches
  depends on the meeting type (1:1, recurring, external or one-off). Also pushes approved agendas into
  the calendar invite. Use when the user says "prep me for my 2pm", "meeting prep for X", "agenda for my
  meeting with Y", or "push the agenda for X". /daily-brief uses these rules for every meeting.
argument-hint: "<meeting name or time> | --push"
---

# Meeting Prep

Two modes:

- **Prep** (default): `/meeting-prep <meeting name or time>`. Preps one meeting and prints it in chat. `/daily-brief` uses the same types and sources (Steps 2–3) for every meeting on the day and writes its own shorter block.
- **Push**: `/meeting-prep --push`. Finds approved agendas in `plan/brief.md` and writes them into the calendar invites.

Timezone is {{timezone}}. Paths are relative to the Talos repo root.

**Sources are optional except Calendar.** Google Calendar is required for this skill. Granola, Linear, Gmail and Slack are used when their MCP tools are available; when one isn't connected, skip its lookups and note `<Source> not connected: skipped` once. A setting of `none` below (Slack id, Linear workspace, ignore list) means it was skipped at setup: treat that integration as not connected, and match no meetings against an ignore list of `none`. To tell whether an integration is connected, look for its tools by name (for example `list_events` for Calendar, `get_project` for Linear, `search_meetings` for Granola, `slack_search_public_and_private` for Slack), whichever server provides them: a claude.ai connector or a local MCP. Tools may be deferred: if a tool isn't loaded, search for it (ToolSearch) before deciding. Only treat an integration as not connected when that search finds nothing or its first call fails on authentication.

---

## Prep mode

### Step 1: Find the event

Use the calendar `list_events` (or `search_events` for a name). Resolve `$ARGUMENTS` to one event. If it matches more than one, ask which.

Keep from the event: `id`, title, start/end, organizer, attendees (with response status), description, attached docs, recurrence info.

### Step 2: Classify it

The type decides what the user needs to know walking in, and that decides what to research and write. Each type lives in its own file under `types/` (next to this file), which holds its match rule, the question it answers, its sources, and its block shape.

Check types in this order. The first match wins:

1. **Skip:** all-day, focus time, out-of-office, the user declined, or no attendees besides the user. Nothing to prep.
2. **1:1:** `types/one-on-one.md`
3. **Recurring:** `types/recurring.md`
4. **External:** `types/external.md`
5. **One-off:** `types/one-off.md` (the fallback)

Read only the matched type's file, plus its base when it has an **Extends:** line. An extending type runs the base type's sources and block first, then adds its own, except where its **Overrides** say otherwise. Put its name after the base on the italic line (`*Recurring · Design Review · organizer: …*`).

To add a type, write `types/<name>.md` with the same sections (Match, Extends (optional), Question, Sources, Brief block, Overrides (optional), Standalone prep), then add one line to this list above the type it should take precedence over. Types for a specific named meeting go above 1:1.

Internal means an `@{{internal_domain}}` address. Anything else is external, except personal domains (gmail.com, icloud.com, and the like) and calendar resources.

When the user is the organizer (`organizer.self` is true), standalone prep also drafts an agenda (Step 4).

### Step 3: Gather context

Every type processes the event description first. Then run the lookups the type file lists under Sources (the base type's first, when it extends one). Skip a source when it isn't available and note it.

**Event description:** the organizer's own words about the meeting, so they outrank anything inferred. Pull out:
- The stated purpose or ask. When there is one, it becomes the Goal and drives Ask.
- The agenda. When there is one, the Know bullets cover what the user needs for each item, and no drafted agenda is needed.
- Links (Linear, Google Docs, minutes docs). They seed Linear project, Linked docs, and Open.
- Topic words. The later Granola and Linear searches use them alongside the title.
An empty or boilerplate description (only a video link) gives nothing. Move on.

**Carryover:** the last instance of this meeting, or else the last meeting with these attendees. Find it with Granola `search_meetings` using the title keywords over the last 30 days. If that turns up nothing, run `search_meetings` with `participant` set to each other attendee (up to 3) and take the latest meeting they were in together. Read it with `get_meetings` for its summary and action items, and link the Granola note. If the invite links a running minutes doc you can read, read its latest entry too.

**Commitments (when carryover exists):** list the action items from the carryover meeting with owner, due date if any, and a state:
- **Done**: direct evidence only, such as a completed Todoist task (`find-completed-tasks`), a Linear issue in a done state, or a later meeting note that says so.
- **Late**: due date passed with no evidence.
- **Open**: everything else. Write `no evidence found` rather than assuming it's done.

Then check `find-tasks` for the user's open Todoist tasks that mention the meeting, an attendee, or the matched Linear project, and add up to 2 of them marked `(Todoist)`.

**Linear project:** match the meeting to 0–2 Linear projects in the `{{linear_workspace}}` workspace. Use a Linear link or project name from the event description or the carryover notes first. Otherwise call `list_projects` with `query` set to the topic's distinctive words, taken from the title, or from the description and carryover notes when the title is generic. Leave out words like sync, weekly, chat, check-in, and people's names. Ignore catch-all buckets and projects that are done or canceled. Only keep a match you're confident in. For each match, look at what changed since the carryover meeting (14 days if there wasn't one): `get_status_updates` for the project, and `list_issues` for issues that moved to Done, Canceled or Blocked, or were opened as Urgent/High. Boil it down to the one change most likely to shift what the user says. If nothing material changed, write nothing.

**Related conversations:** past Granola meetings on the same topic, not just the same series. Over the last 60 days, run `search_meetings` with the topic keywords, then again with `participant` set to the 1–2 people driving it. Keep the 2–4 most relevant. Before stating a decision or owner, confirm it with `search_transcripts` when available. Write one line for each, with the date, what was decided or left open, and the Granola link. Skip meetings already used for carryover.

**Linked docs:** the docs the user would want open before walking in: any doc linked in the invite or carryover notes, the matched Linear project, and issues whose ticket IDs show up in the notes. Links only, with a few words on what each one is. At most 3.

**Company:** for each external company in the meeting (2 at most, picked by email domain), answer three things: what they do, why it matters to the user's work, and where the relationship stands.
- History first: Granola `search_meetings` with the company name, and Gmail `search_threads` for mail from that domain in the last 90 days.
- What they do: one web search on the company name plus its domain, read from their own site.
- Why care: tie them to something live: whoever brought them in and what for, a goal or project in `plan/quarter.md`, or a matched Linear project. If nothing ties them in, say so.
- Relationship stage: first contact, evaluating, active vendor, customer, or partner, taken from the history.
Write it as one line per company, under 30 words.

**Attendees, why it exists, pre-reads:**
- **Attendees.** For each attendee, one Granola `search_meetings` call with `participant` set to them for recent history. External attendees get one line from their email domain and any Gmail thread.
- **LinkedIn + short bio.** Each attendee in the `Who:` list gets a LinkedIn people-search link, `https://www.linkedin.com/search/results/people/?keywords=<First>%20<Last>%20<Company>`, labeled `(search)`, and a one-line bio (role, company, one thing relevant to this meeting) from Granola history, Gmail threads, or their email domain. Never guess a profile URL. At most 6 people per meeting, picking the ones who matter most to the outcome.
- **Why the meeting exists.** Start from the event description, then Gmail `search_threads` for the thread that set it up (title keywords or attendee emails, last 30 days).
- **Pre-reads.** Docs attached to the invite or linked in the thread, merged with the linked docs above. Links only.

### Step 4: Write the prep

This is the full long-form shape. The type file picks which sections to include.

```markdown
### 10:00–10:30 AM · [Title](htmlLink)
*One-off · organizer: Jane Doe · with Jane Doe, Sam Lee · Linear: [Search rewrite](url)*

**What I want out of it** *(draft, sharpen this)*
- One or two outcomes framed as decisions or answers, e.g. "Leave with an owner for X"

**Agenda**
1. Topic (5 min)
2. Topic (15 min)
3. Next steps and owners (5 min)

- [ ] Approved, push agenda to invite

**Context**
- Who:
  - Jane Doe [(search)](https://www.linkedin.com/search/results/people/?keywords=Jane%20Doe%20Acme) · VP Eng at Acme. Ran their SOC 2 last year, so she'll push on access reviews.
- Last time: commitments from the previous meeting, each Done, Open, or Late
- Since last time: the one Linear change that matters, linked
- Why now: what triggered this meeting

**Related conversations**
- Oct 22 · [Search kickoff](granola-url): split into indexing and ranking, ranking owner still open

**Pre-reads**
- [Search rewrite RFC](url)
```

Rules:
- **Times use 12-hour AM/PM** in {{timezone}}: `9:00–9:45 AM`, `2:00–2:40 PM`, and `11:30 AM–12:15 PM` when a meeting crosses noon.
- **The title links to the event's `htmlLink`**, so the user can click straight into the calendar. Push mode reads the event ID back out of this link.
- **Which sections:** the type file's Standalone prep line decides. Leave out any section with nothing in it.
- **Agenda and checkbox** only when the user is the organizer and the type file allows it.
- The agenda's timeboxes add up to the meeting length, minus about 5 minutes of slack. The last item is always next steps and owners.
- Phrase the outcome draft as something checkable. Lean toward questions the user will ask over answers they'll supply.
- Plain words, no em dashes, no filler.

In standalone prep mode, print the block in chat and offer to push the agenda.

---

## Push mode

1. Read `plan/brief.md`. Use today's `## YYYY-MM-DD` section.
2. Find every agenda whose checkbox is checked (`- [x] Approved, push agenda to invite`) and not yet pushed.
3. For each one, get the event ID from the heading's calendar link: base64-decode the `eid` query param (pad with `=` as needed), which gives `<eventId> <calendarEmail>`, and take the part before the space. If the heading has no link, fall back to `list_events` for that day and match on start time and title. Then call `get_event` and `update_event` with:
   - `description`: the agenda (and outcome, if present) as simple HTML, **prepended** above the existing description with a `<hr>` between them. Never drop the existing description.
   - `notificationLevel: "NONE"`, so attendees see the agenda without getting an email about it.
4. Edit the brief to change the line to `- [x] Pushed to invite HH:MM` so the agenda never gets pushed twice.
5. Report what was pushed. If an event is no longer found or the user isn't the organizer, skip it and say so.

Only push agendas the user checked. Never push anything automatically.
