# Weekly Studio data contract (`week.json`)

`~/.config/talos/week.json` feeds Talos's Weekly Studio and the quiet weekly practice footer in the Theme widget. Its schema lives in `contracts/week.schema.json`.

Validate any file before saving it with:

```bash
node scripts/validate-data.mjs week --file ~/.config/talos/week.json
```

## Required fields

- `version`: `1`
- `period`: `{ start, end, label?, week? }` — Monday (`start`) through Friday or Sunday (`end`) in `YYYY-MM-DD`.
- `updatedAt`: ISO 8601 timestamp with UTC offset.

## Work window (`workHours`, optional)

```json
"workHours": { "start": 9, "end": 15, "includeWeekend": false }
```

Defaults to `9..15` local time, weekdays only (`includeWeekend: false`). Set `includeWeekend: true` to include Saturday and Sunday in capacity and recap days (up to 7 days).

## Sections

All sections are optional so producers can write a Friday recap, a Monday draft plan, or both:

- **`plan`**: `{ status: "draft" | "confirmed", confirmedAt?, priorities[], practice, letGo, focusBlocks[], capacity }`. `plan.practice` (or `recap.practice` as fallback) appears as the one-line weekly practice whisper in Talos's Theme widget. The Plan screen reads `priorities`, `practice` and `workHours` but doesn't write this file: the week's plan lives in Todoist, as due dates and durations. `focusBlocks` and `"confirmed"` remain for plans saved by older versions.
- **`recap`**: `{ headline, lede?, days[5..7], high?, low?, moved[], stuck[], practice?, letGo?, insight?, suggestion? }`. `practice` starts off "One change to try", which you can edit in Recap; your version stays on this Mac. `insight` is `{ title, detail }`, the week's strongest pattern with the numbers behind it; omit it when there isn't a clear one. `suggestion` is `{ title, goalId, minutes? }`, one small task for a goal that has gone quiet.
- **`goals`** (or `effortByWeek`): per-goal `{ id, title, milestones: { done, total } | null, health, win?, weeks: [{ week, total, bySource: { todoist, obsidian, linear, meeting }, actions: [{ date, source, title, url? }] }] }`. `win` is one line on what this week did for the goal; without it Recap uses `recap.moved` with that `goalId`, then the week's first action.
- **`coaches`** (optional): rubric scores `{ slug, label, hits, chances, rubricVersion, trend?, best?, miss?, tip?, moments?: [{ date, measure, hit, whatHappened }] }`. `tip` is one line to take into next week. Omit if you don't run coaching rubrics.
- **`feeds`** (optional): pluggable extension cards `{ id, title, placement?: "recap" | "plan" | "both", items: [{ title, subtitle?, date?, url? }] }` — e.g., a weekly local events digest, reading queue, or family calendar summary.
- **`protectedTime`** (optional): minutes an activity took out of protected time, `{ title, note?, weeks: [{ week: "YYYY-Www", morning, evening, sunday }] }`. Weeks are oldest first and the last one is this week. Lower is better. Recap charts the last 12 weeks with the change from last week, and leaves the section out when the field is absent.
- **`personal`** (optional, local-only): `{ energy?, shifts[], themeMoments[], planningNote?, insight? }` for private journal/reflection context. Recap sets the first of `shifts` large and folds away the rest. `insight` replaces `recap.insight` when the pattern draws on journals or health data. Omit in generic setups.

See `src/widgets/fixtures/week.json` for a complete synthetic example and `system/skills/weekly-studio/SKILL.md` for the generic producer skill template.
