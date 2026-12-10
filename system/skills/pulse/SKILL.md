---
name: pulse
template_sha: {{template_sha}}
description: |
  Daily Pulse: where each of {{name}}'s quarter projects actually stands. Reads the current quarter's
  goals and projects from plan/quarter.md (owner, success line, Linear projects, Slack channels, docs),
  builds a one-line status per project from Linear status updates plus Granola, Todoist and Slack,
  scores progress, and lists what needs attention. Writes plan/pulse.md and ~/.config/talos/pulse.json.
  States facts only: it never suggests what to do next. Use when the user says "pulse", "run the pulse",
  "how are my projects", or when /daily-brief calls it.
argument-hint: "[YYYY-MM-DD]"
---

# Pulse

Answers one question: **where does each key project actually stand?** No next steps, no suggestions, no planning. Accuracy is the whole product, so every claim carries a date and a link the user can check.

This runs unattended. Never stop to ask questions. When a source or ref fails, note it in `### Source Issues` and keep going. Timezone is {{timezone}}. Paths are relative to the Talos repo root.

**Skipped integrations.** A setting of `none` below (Slack id, Linear workspace, ignore list) means it was skipped at setup: treat that integration as not connected, and match no meetings against an ignore list of `none`. To tell whether an integration is connected, look for its tools by name (for example `list_events` for Calendar, `get_project` for Linear, `search_meetings` for Granola, `slack_search_public_and_private` for Slack), whichever server provides them: a claude.ai connector or a local MCP. Tools may be deferred: if a tool isn't loaded, search for it (ToolSearch) before deciding. Only treat an integration as not connected when that search finds nothing or its first call fails on authentication.

## Sources

Todoist is required. Linear, Granola and Slack are optional: before using one, check that its MCP tools are available. If one isn't connected, skip it without failing and add one line to Source Issues (`Linear not connected: skipped`). Only add that line once per run.

Weigh the sources in this order:

1. **Linear status updates.** The team's own written account of each project.
2. **Granola meetings and transcripts.** What was decided and promised out loud.
3. **Todoist.** Commitments and what got done.
4. **Slack.** Supporting evidence only. It never sets status on its own.

When a lower source seems to contradict a higher one on interpretation, the higher one wins.

## Step 1: Load the projects

1. Date comes from `$ARGUMENTS` if given, otherwise `TZ="{{timezone}}" date +%Y-%m-%d`. The **window** is the 14 days ending on that date. Slack uses only the last 3 days.
2. Run `python3 .claude/skills/pulse/scripts/quarter_json.py --tz {{timezone}}`. If it exits 1, copy each problem line into Source Issues and carry on with the last good file. Then read `~/.config/talos/quarterly-focus.json` (contract: `contracts/quarterly-focus.schema.json`). It holds the theme, the quarter (with its dates) and the goals. Each goal has an `id`, `personal` (true for a personal goal), `success` checkboxes, `todoist` links and `projects`. Each project has:
   - `id` (the stable key everything joins on), `label`, `owner` (null when the doc says TBD), `success` (the project's definition of done, or null)
   - `linear`: Linear project slugs from the project URLs (`get_project` accepts a slug as its query)
   - `slack`: channel names
   - `docs`: reference links
3. Read the previous `~/.config/talos/pulse.json` (yesterday's, or today's earlier run on a rerun) if it exists, before anything overwrites it. Its per-project `progress`, matched by `projectId`, is the starting point for Step 3c.

**Personal goals.** A goal with `personal: true` runs lighter than the work goals:
- Sources: its Todoist section, and Granola meetings where the user made a commitment about it. Skip Linear and Slack.
- **Theme moments.** The year's theme is `theme.title` in `quarterly-focus.json`. Read the "What it feels like" section of `plan/year.md`. Set `theme: true` on any evidence where the user lived the theme or struggled with it. These are the most important evidence for a personal goal, so look for them first.
- Paraphrase in your own words, one sentence per insight, and never quote. Leave out details about other people the user wouldn't want on a desk screen.
- Automated output is never evidence: skip `plan/brief.md`, `plan/pulse.md` and anything else a scheduled skill wrote. Only what the user did, said or wrote counts. With nothing in the window, a row says so plainly (`Nothing new in the window`).
- No status, no progress percentage, no stall rules, never in Needs your attention (a missing success line included). Each row gets a plain one-line read of where it stands, with no icon.
- Put personal goals last in Where things stand, each under its own bold line.

**Other Projects.** The goal with id `other-projects`, when there is one, holds projects the user watches outside the goals. Gather evidence and set status and a one-liner exactly as for a work project. It gets no progress score, no verdict, and never goes in Needs your attention. Put it last in Where things stand, under `**Other Projects**`.

## Step 2: Gather evidence

Do this per project. Record every piece of evidence as `{date, source, title, who, health, theme, text, url}` (`theme` only for personal goals; leave it out elsewhere), where `source` is `linear`, `granola`, `todoist` or `slack`. Talos shows every item in the same row layout (title, then the fact, then who), so fill the fields the same way for every project:

| source | `title` | `who` | `health` | `text` |
| --- | --- | --- | --- | --- |
| `linear` | The Linear project's exact name | Status update author | The update's health | The update's key fact, or what changed (`ENG-3052 done: …`) |
| `slack` | `#channel`, or `DM with <name>` | Who posted it | null | What was said |
| `granola` | The meeting title as Granola has it | The other person in a 1:1, else null | null | What was decided or promised |
| `todoist` | The task title | null | null | The fact |

`text` never repeats the title, who or health, and starts with a capital. Leave out anything older than the window, except Linear status updates (Step 3a needs the latest one however old it is).

**Linear** (for each slug in `linear`, in the `{{linear_workspace}}` workspace):
- `get_project`: name, url, lead, status, start date, target date, created date. The project's `updatedAt` is not its last status update; ignore it.
- `get_status_updates` (`type: project`, `project: <slug>`, `orderBy: createdAt`, `limit: 1`; the default order is by edit time, which can return an older edited update): the latest update's date, author, health (`onTrack`, `atRisk`, `offTrack`) and body. Health comes from here, not from the project.
- `list_milestones`: its **milestone** is the next open one (progress under 100), earliest target date first, but an open one whose date has passed always comes first. Record `{name, targetDate, progress}`, or null when it has none.
- Count its issues with `list_issues` (`project: <slug>`), paging through all of them: completed vs. everything not canceled or duplicate. Skip the count (use null) for a project with more than 250 issues. That skip is by design, so leave it out of Source Issues.
- Record each Linear project for the project's `linear` list: `slug`, `name`, `url`, `state`, `health`, `lead`, `startDate`, `targetDate`, `lastUpdate` (date of the latest status update), `milestone`, `issues` (`{done, total}` or null) and `update` (the first one or two sentences of the latest status update, or null). Skip title and header lines, strip markdown, and keep the update's wording. Talos shows this on each project row.
- A slug that doesn't resolve is a broken ref: add `Linear project <slug> not found under <project>` to Source Issues.
- Use each Linear project's name exactly as `get_project` returns it, everywhere. When a project's link text in `quarter.md` differs from that name, add `Linear name changed: "<link text>" is now "<name>" under <project>` to Source Issues.

**Granola** (meetings in the window):
- `search_meetings` with `attended_only: true`, `from_date` = window start, and specific keywords: the project label and its Linear project names as phrases, plus the owner's name. Avoid generic words ("review", "sync") on their own.
- Read the relevant hits with `get_meetings`, at most 4 IDs per call. Before stating a decision, owner, date or promise as fact, confirm it in the transcript with `search_transcripts` (pass `meeting_ids`) when transcripts are available. Report what was said in your own words, never as a quote.
- Note any promise the user made about the project ("I'll…", "I'm going to…"), with its date.

**Todoist**:
- Always read the goal's section of the **Quarterly Focus** project (`{{todoist_quarterly_focus_project_id}}`): the section whose name matches the goal title exactly. A goal with no matching section gets one Source Issues line (`No Todoist section "<goal title>" in Quarterly Focus`).
- Also read whole any other projects in the goal's `todoist` links (the project ID is the last path segment of each URL). A link to Quarterly Focus itself adds nothing.
- Open tasks with a due date before today = overdue. Tasks completed in the window = movement.
- Attach a task to a project when its text clearly names that project. Otherwise list it at the goal level.

**Slack** (for each channel in `slack`, last 3 days only, meaning from 00:00 {{timezone}} two days before the target date):
- Resolve the name with `slack_search_channels`, then `slack_read_channel` to see what was said. The read gives no permalinks, so for every Slack message you cite, find it again with `slack_search_public_and_private` (a keyword from the message, `filters: in:#<channel> after:<date>`) and use its permalink. A Slack item without a link is not allowed; if the search can't find the message, leave it out.
- Keep only messages that say something about the project's progress, a blocker, or a date.
- A status update posted in Slack instead of Linear (a project name, a status like On Track, then what was completed and what's next) counts as that project's status update, exactly like a Linear one: `title` is the project's name, `who` the poster, `health` its status, `text` its most important fact. Use it for the one-liner and `lastUpdate` when it's newer than the Linear update.
- One evidence item per conversation, not per message. A message and its replies become a single item: `who` lists the people in it, `text` says the ask and the answer in one or two sentences, and `url` is the first message's permalink, dated by the latest reply.
- Action items in a listed channel that are assigned to the user by name (`<@{{slack_user_id}}>` or their first name) count as **waiting on you**. Name who posted them and when, and link the message. To check whether the user already handled one, search `from:<@{{slack_user_id}}> in:#<channel> after:<that date>` and read the message's thread. If they covered part of it, keep only the part still open.
- A channel that can't be found is a broken ref for Source Issues.

## Step 3: Set each project's status

Check the stall rules first. Any one of them makes the project **Stalled**:

- One of its Linear projects has had no status update in 14 days. Apply this per Linear project: one created less than 14 days ago is exempt and reads `New, no update yet (created Nov 10)`.
- An overdue Todoist task is attached to the project.
- The user made a promise about it in a meeting more than 7 days ago, and there's no matching Todoist task and no sign it was followed up.

Otherwise:

- **Slow**: moving, but behind. A Linear health is `atRisk` or `offTrack`, a project or milestone target date has passed with the work not done, a target date moved later, or the owner says it's slower than planned. Name the date in the slow attention item.
- **Moving**: dated evidence of progress in the window (a Linear update, a completed task, a decision or delivery in a meeting).
- **Quiet**: nothing found in any source in the window. Quiet is a fact, not a judgment.

A meeting where a project was only mentioned is not progress. Moving needs something that changed: a decision made, work delivered, a date set, an update posted.

**Owner** is the project's `owner` from quarterly-focus.json, which always wins. Without one, fall back to the Linear lead (only when the project has a single Linear project), then to an owner named in meetings. If nobody is named, the owner is `no owner`.

## Step 3a: Write each project's one-liner

The one-liner answers "where does this stand?" in about 25 words, as a sentence with a capital first letter. Build it from the **latest Linear status update** first:

- **One Linear project with an update:** `<update date>: <the update's single most important fact>`.
- **Several Linear projects:** roll them up. Health is the worst of them, the date is the stalest update, and the fact comes from the most recent update.
- **Linear project with no update ever:** `New, no update yet (created <date>)` while under 14 days old; after that, `No Linear update since it was created <date>`.
- **No Linear project:** use the strongest dated fact from Granola, Todoist or Slack.

Add a fact from Granola or Slack only when it's material and the Linear update doesn't already say it.

## Step 3b: List what needs your attention

List every candidate a rule produces, never from judgment, and only for work goals. The build script (Step 4) orders them. Each candidate is `{kind, goalId, projectId, text, url}`, where `projectId` is null for goal-level items:

- `waiting`: a Slack action item waiting on the user (Step 2).
- `stalled`: a stalled project, with the rule that fired.
- `overdue`: an overdue Todoist task in a goal section or attached to a project.
- `slow`: a slow project, with why (health, slipped date).
- `success`: a project with no `success`. No project runs without a definition of done.
- `owner`: a project with `no owner`, or a project with a single Linear project whose lead differs from the doc's owner.

Write each `text` in plain words that say what the item is, and link its source in `url`.

**The altitude rule:** a line earns its place only if it would change what the user does or believes about the project. Everything else stays in evidence.

## Step 3c: Score each project's progress

Each work project gets a `progress` percentage, a `progressBasis` and a `progressReason`. Personal goals get none.

**Basis `steps` is the default.** Issue counts measure build tasks, while most success lines describe outcomes.

**Basis `linear`** only when every Linear project in the row has a target date and at least one issue, and none of them is an ongoing bucket (a standing backlog with no finish line). Progress is completed issues divided by all issues that aren't canceled or duplicate, summed across its Linear projects. If the result lands above the next ladder rung over the `steps` score, use `steps` and say why in `progressReason`.

Score `steps` against the project's `success` line on this ladder:

| % | Means |
|---|---|
| 0 | Not started |
| 10 | Owner and success defined |
| 25 | Plan or brief written and agreed |
| 50 | Underway, with first results |
| 75 | Most of the success line met |
| 100 | Success line met |

**Keep it honest and stable.** Start from yesterday's `progress` (Step 1). A `steps` score moves up only with new dated evidence, recorded in `progressReason`. It moves down only when scope was added or something was undone, and the reason says which. When the basis changes, score fresh and say so.

## Step 3d: Write each work goal's verdict

Two sentences that answer "is this goal on track, and why?" for someone who reads nothing else. Talos shows it at the top of the goal's card.

- The first sentence gives the read and names what carries the goal.
- The second names what holds it back, with the fact that shows it.
- To say what changed since last week, read last week's status lines with `python3 .claude/skills/pulse/scripts/pulse_history.py --tz {{timezone}} query --kind project --goal <goal id> --since <date 7-9 days ago> --until <date 7 days ago>` (never open `plan/history.jsonl` itself). Without any, describe today only.
- Facts only, each traceable to a project's one-liner or evidence. No advice. Personal goals get none.

## Step 4: Build pulse.json

You write the judgment; a script does the arithmetic. Write a facts file to `~/.config/talos/pulse.facts.json` (shape in the docstring of `.claude/skills/pulse/scripts/pulse_json.py`), then run:

```bash
python3 .claude/skills/pulse/scripts/pulse_json.py --facts ~/.config/talos/pulse.facts.json --tz {{timezone}}
```

- **Facts per project**, keyed by project `id`: `status`, `stallReason`, `summary` (Step 3a), `linear` (Step 2), `lastUpdate` (`{date, health, url}` of the latest status update, the stalest one for a roll-up, or null), `progress`, `progressBasis`, `progressReason` (Step 3c), `owner` (only when you fell back from the doc's owner, otherwise null), `url` (the project's best link) and `evidence`. Every project in quarterly-focus.json needs an entry, personal goals' included.
- **Facts per goal**, keyed by goal `id`: `verdict` (Step 3d; required for every work goal, left out for personal goals), `todoist` (goal-level items that matched no project) and `tasks` (open tasks from its Quarterly Focus Todoist section, plus any overdue task from the goal's other Todoist projects, each `{text, due, overdue, url}` with `url` = `https://app.todoist.com/app/task/<id>`). Talos shows overdue tasks here, so every overdue task for the goal must be in this list.
- Plus `date`, `sourceIssues` and the Step 3b `attention` candidates.
- `url` values are https or null.

The script computes the rest the same way every run: quarter elapsed, goal status (worst of its projects), goal progress (average), success met, counts, personal goals' nulls, attention order and overflow, the top 3 tasks, the evidence window, and each project's trend against last week (from `plan/history.jsonl`). After writing `pulse.json` it adds the day to `plan/history.jsonl` and rebuilds `feed.json`. It validates against `contracts/pulse.schema.json` and only then replaces `pulse.json`. On a problem it prints one line each and exits 1: fix the facts and run it again. If it still fails after one retry, keep yesterday's file and add `pulse.json: <first problem>` to Source Issues.

## Step 5: Write the note

Write the note **from the `pulse.json` the script just wrote**, so the two always agree: take goal status, goal progress, success met, quarter elapsed and the attention order from it.

The note is `plan/pulse.md` and holds only the current day. Replace the whole file each run. If an older day is in it, move that section to `plan/archive/pulse-YYYY-MM-DD.md` unchanged first (create `plan/archive/` if needed; if that file already exists, leave it).

```markdown
# Pulse

## YYYY-MM-DD (Weekday)

Quarter 54% elapsed.

### Needs your attention
- [Search rewrite](linear-url) · Sam: no Linear update since it was created Oct 29.
- Hiring plan doc: overdue since Nov 19.

### Where things stand

**🟡 Ship the new search** · 30% · 0/3 success met
*Indexing is moving and on track for the December cutover. The ranking work has had no update in three weeks.*
- 🟢 [Indexing pipeline](url) · Priya · 50%: Nov 16, backfill finished for all tenants, cutover set for Dec 9.
- 🔴 [Ranking v2](url) · Sam · 10%: no Linear update since it was created Oct 29.

**Get stronger** (personal)
- Run three times a week · {{name}}: ran Monday and Thursday; skipped the weekend.

### Source Issues
- (only when something failed or a ref is broken, one line each)
```

Rules:

- **Needs your attention** shows the first 5 items of `attention`, in order, then `+N more in pulse.json` when `attentionOverflow` is above 0. When the list is empty, write `Nothing needs you today.`
- **Where things stand** has one line per project: status icon, linked name, owner, progress, then the one-liner.
- Goal lines are bold: status icon, title, goal progress, success met. A personal goal's line is just its title and `(personal)`. A work goal's `verdict` goes on the line below it, in italics.
- Icons: 🟢 moving, 🟡 slow, 🔴 stalled, ⚪ quiet. A new Linear project with no update yet is 🟢.
- Link each project name to its main Linear project, otherwise its first doc link, otherwise none.
- Goals in quarter.md order, projects in the order listed.
- Never suggest what to do. State what is. Plain words, no em dashes, no filler.

## Step 6: Report

Print one line with the counts across the work goals and the path to the note.
