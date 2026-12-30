---
name: weekly-studio
template_sha: {{template_sha}}
description: |
  Weekly Recap producer: gathers {{name}}'s week into ~/.config/talos/week.json for the Friday recap.
  Reads plan/quarter.md (via quarterly-focus.json), feed.json, Todoist, and
  any connected optional sources (Calendar, Linear, Granola). Validates against
  contracts/week.schema.json before writing.
argument-hint: "[YYYY-MM-DD]"
---

# Weekly Recap Producer

Builds or updates `~/.config/talos/week.json` for {{name}}'s weekly recap. Timezone is {{timezone}}.

**Generic by design.** Todoist is the only required integration. Skip Calendar, Linear, and Granola when not connected or configured as `none`. Do not assume Obsidian or any specific note app; omit `coaches`, `protectedTime`, and `personal` whenever no local producer supplies them.

## Inputs

1. Read `~/.config/talos/quarterly-focus.json` and `~/.config/talos/feed.json` if present for goal ids, titles, milestones, and recent activity.
2. Read the week's completed tasks from Todoist (project `{{todoist_quarterly_focus_project_id}}` and any others).
3. If Calendar is connected, read the week's events to compute each day's `meetingHours`.
4. If Linear (`{{linear_workspace}}` ≠ `none`) or Granola are connected, gather weekly activity items with dates and URLs for `goals[].weeks[].actions[]`.

## Output (`~/.config/talos/week.json`)

Write JSON matching `contracts/week.schema.json` (documented in `system/docs/week.md`):

- `version`: `1`
- `period`: `{ start, end, label, week }`
- `updatedAt`: ISO 8601 timestamp in `{{timezone}}`
- `recap`: `headline`, `lede`, `days` (5 weekday entries, up to 7 with the weekend), `high`, `low`, `moved`, `stuck`, `practice`, `letGo`, and when there is one, `patterns` (up to three things that only show across several weeks) and `suggestion` (one small task for a quiet goal)
- `goals`: per-goal milestone counts, health, and weekly effort breakdowns (`summary` of what happened, `bySource` + dated `actions[]`)
- Optional extensions: `coaches[]`, `protectedTime`, and local-only `personal`

## Verify before finishing

Run:

```bash
node scripts/validate-data.mjs week --file ~/.config/talos/week.json
```

It must print `ok` and exit 0. Fix any reported error before completing.
