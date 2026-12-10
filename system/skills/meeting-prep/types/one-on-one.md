---
name: meeting-prep-type-one-on-one
description: 1:1 meeting type for /meeting-prep
template_sha: {{template_sha}}
---

# 1:1

**Match:** the title says it's a 1:1 ("1:1", "1-on-1", "one-on-one" or "one on one", case-insensitive), or there's exactly one attendee besides the user and they're internal (`@{{internal_domain}}`).

**Question:** what fell through the cracks with this person?

## Sources

Process the event description for context first, since a running minutes doc link often lives there. The review below covers carryover, commitments and Linear on its own terms, so skip those shared lookups. For a 1:1 that isn't today, run only the shared Carryover lookup.

## Brief block

When a minutes doc sets the agenda, never write one; link it on the italic line. Sections in this order: Last time, Watch. The job is catching what fell through the cracks, so be skeptical: a status in the notes is a claim until something backs it up.

```markdown
#### 2:00–3:00 PM · [Title](htmlLink)
*1:1 · organizer: you · with Jane Doe · [Minutes](minutes-url)*

**Last time** ([Oct 28](granola-url))
- Late: Ranking go/no-go, due 11/2, no evidence found (Jane)
- Open: Hiring plan draft (you)
- Done: Exec summary to the VP (Jane)

**Watch**
- **Backfill errors** · QUIET: dropped from the notes with no finish. Did anyone confirm the fix?
- **Indexing cutover** · DATE: says on track, target is 9 days out with no plan listed
```

- **Last time** lists every commitment from the previous 1:1, with its state, the owner, and the due date if it has one. Put anything not done first. Say `no evidence found` rather than assuming it's done.
- **Watch** holds the top 3 ranked items from the review, each one line of fact and, when useful, the question to ask. If nothing survives, write `Nothing flagged.`

## Standalone prep

Context with `Last time:`, then the To think about block from Step 5. Link the minutes doc on the italic line when there is one. No Agenda or checkbox.

---

# 1:1 Review

For a 1:1 happening today. Run these steps in this order, every time, so the same notes give the same result. Steps 2 to 4 apply fixed rules. Judgment comes in only at the wording in Step 5. The tables are working notes; don't print them. Read-only: write nothing to any source.

## Step 1: Load the sources

The window is the 8 weeks before the meeting. Ignore anything from the meeting itself or after its start time. If a source fails, record it for Source Issues.

- **Minutes doc** (if the invite links one you can read): keep each dated entry. Entries usually run newest first.
- **Granola:** `search_meetings` with the person as `participant`, for every meeting in the window. Read them with `get_meetings`. Skip meetings with no notes.
- **Last 1:1's next actions:** the most recent earlier 1:1 with this person always gets read in full. Take its next steps and action items, then check each owner and due date against its transcript with `search_transcripts` when transcripts are available, and look in the transcript for promises the notes missed ("I'll", "by Friday"). These feed Step 3 and the brief's Last time.

## Step 2: Project flags

List every project or ongoing thread the person reported on in the last 3 meetings, one row each, with status now, status before, and target date. Add Linear's health and target date when it matches a Linear project. Apply every rule to every row:

| Flag | Rule |
|---|---|
| QUIET | In either of the two prior meetings with no stated finish, and missing from the newest |
| DATE | The target has passed, or is within 14 days and the status isn't on track or has no plan |
| MOVED | Date, scope or owner differs from an earlier meeting with no reason given |
| SURPRISE | Status got worse and the risk wasn't named the time before |
| MISMATCH | The notes and Linear disagree on status or date |

## Step 3: Commitments

List every commitment in the window owned by the person or the user: action items in the notes, and promises in prose ("I'll", "we will", "by EOW", any dated next step). Each gets one state:

| State | Rule |
|---|---|
| DONE | Direct evidence found: a completed Todoist task, a done Linear issue, or a later note saying so |
| OPEN | Not due yet, or no due date and under 2 weeks old |
| LATE | Due date passed with no evidence |
| ROLLED | The same item appears open in 2+ meetings |
| UNKNOWN | No due date, 2+ weeks old, no evidence |

Silence proves nothing. Only direct evidence clears an item; related activity leaves it where it is.

## Step 4: Rank

Merge everything on one project or commitment into a single item, and rank it by its highest flag:

1. Customer data, security or production risk
2. DATE, MISMATCH
3. SURPRISE, ROLLED, LATE
4. QUIET, MOVED, UNKNOWN

Break ties by nearest date (past dates nearest, missing dates last), then by oldest raised. Keep the top five. If none of them is the user's own and they have a LATE, ROLLED or OPEN item, their oldest dated one replaces the fifth.

## Step 5: Write the block

Put this after `Last time:` in standalone prep. This example is made up, so match its shape only.

```markdown
**To think about**
1. **Backfill errors** · QUIET · raised [Sep 14](granola-url)
   A customer fix was waiting on confirmation. Not in the latest meeting, no evidence found in Linear.
   *Ask:* What told you the fix worked?
```

Each item gets a title, its flags, a linked date, one or two lines of facts, and a question that makes them do the thinking. Items the user owns skip the question. Quote numbers exactly and keep the tone curious: this prompts a conversation with someone doing good work.
