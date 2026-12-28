---
name: weekly-studio
template_sha: {{template_sha}}
description: |
  Weekly Studio producer: gathers {{name}}'s week into ~/.config/talos/week.json for Friday recap
  and Monday planning. Reads plan/quarter.md (via quarterly-focus.json), feed.json, Todoist, and
  any connected optional sources (Calendar, Linear, Granola, custom feeds). Validates against
  contracts/week.schema.json before writing.
argument-hint: "[recap|plan] [YYYY-MM-DD]"
---

# Weekly Studio Producer

Builds or updates `~/.config/talos/week.json` for {{name}}'s weekly recap and weekly plan. Timezone is {{timezone}}.

**Generic by design.** Todoist is the only required integration. Skip Calendar, Linear, Granola, and any optional feeds when not connected or configured as `none`. Do not assume Obsidian or any specific note app; omit `coaches`, `feeds`, and `personal` whenever no local producer supplies them.

## Inputs

1. Read `~/.config/talos/quarterly-focus.json` and `~/.config/talos/feed.json` if present for goal ids, titles, milestones, and recent activity.
2. Read completed and upcoming tasks from Todoist (project `{{todoist_quarterly_focus_project_id}}` and active tasks).
3. If Calendar is connected, read the week's events to compute `meetingHours` and open blocks inside `workHours` (default `9..15`, `includeWeekend: false`).
4. If Linear (`{{linear_workspace}}` ≠ `none`) or Granola are connected, gather weekly activity items with dates and URLs for `goals[].weeks[].actions[]`.
5. If `~/.config/talos/week.json` already exists for the same `period.start`, preserve confirmed `plan` edits (including `focusBlocks[].calendarEventId`) unless explicitly regenerating the plan.

## Output (`~/.config/talos/week.json`)

Write JSON matching `contracts/week.schema.json` (documented in `system/docs/week.md`):

- `version`: `1`
- `period`: `{ start, end, label, week }`
- `updatedAt`: ISO 8601 timestamp in `{{timezone}}`
- `workHours`: `{ start, end, includeWeekend }` (default `9`, `15`, `false`)
- `recap`: `headline`, `lede`, `days` (5 weekday entries, or 7 when `includeWeekend` is true), `high`, `low`, `moved`, `stuck`, `practice`, `letGo`, and when there is one, `patterns` (up to three things that only show across several weeks) and `suggestion` (one small task for a quiet goal)
- `plan`: `status` (`"draft"`), `priorities` (1–3 items linked to `goalId`), `practice`, `letGo`, `focusBlocks`, `capacity`
- `goals`: per-goal milestone counts, health, and weekly effort breakdowns (`summary` of what happened, `bySource` + dated `actions[]`)
- Optional extensions: `coaches[]`, `feeds[]` (pluggable cards with `placement: "recap" | "plan" | "both"`), and local-only `personal`

## Verify before finishing

Run:

```bash
node scripts/validate-data.mjs week --file ~/.config/talos/week.json
```

It must print `ok` and exit 0. Fix any reported error before completing.
