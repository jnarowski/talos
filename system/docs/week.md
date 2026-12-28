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

- **`plan`**: `{ status: "draft" | "confirmed", confirmedAt?, priorities[], practice, letGo, focusBlocks[], capacity }`. `plan.practice` (or `recap.practice` as fallback) appears as the one-line weekly practice whisper in Talos's Theme widget. The Plan screen reads `priorities`, `practice` and `workHours` but doesn't write this file: the week's plan lives in Todoist, as due dates, durations and the `this-week` label. `focusBlocks` and `"confirmed"` remain for plans saved by older versions.
- **`recap`**: `{ headline, lede, patterns?, days[5..7], high?, low?, moved[], stuck[], practice?, letGo? }`. `patterns` holds up to three things that only show across several weeks.
- **`goals`** (or `effortByWeek`): per-goal `{ id, title, milestones: { done, total } | null, health, weeks: [{ week, total, summary?, bySource: { todoist, obsidian, linear, meeting }, actions: [{ date, source, title, url? }] }] }`. `summary` says what happened on the goal that week, in one to three sentences. The recap shows this week's on the goal and the earlier ones when it is opened, so keep past weeks in the file.
- **`coaches`** (optional): rubric scores `{ slug, label, hits, chances, rubricVersion, trend?, level?: { score, name?, week? }, history?: [{ week: "YYYY-Www", level?, measures: [{ label, hits, chances }] }], best?, miss?, practice?, moments?: [{ date, measure, hit, whatHappened }] }`. The recap opens with one expandable row per coach. It leads with `level.score` out of 10 when there is one, then the first measure over the last four scored weeks of `history`, then `hits`/`chances`. `history` holds scored weeks on the current rubric, oldest first. A measure is called up or down only when both four-week spans have 25 chances and the gap is 25 points. Omit if you don't run coaching rubrics.
- **`feeds`** (optional): pluggable extension cards `{ id, title, placement?: "recap" | "plan" | "both", items: [{ title, subtitle?, date?, url? }] }` — e.g., a weekly local events digest, reading queue, or family calendar summary.
- **`protectedTime`** (optional): minutes an activity took out of protected time, `{ title, note?, weeks: [{ week: "YYYY-Www", morning, evening, sunday }] }`. Weeks are oldest first and the last one is this week. It gets a row below the coaches, which charts the last 12 when opened; lower is better.
- **`personal`** (optional, local-only): `{ energy?, shifts[], themeMoments[], planningNote? }` for private journal/reflection context. Omit in generic setups.

See `src/widgets/fixtures/week.json` for a complete synthetic example and `system/skills/weekly-studio/SKILL.md` for the generic producer skill template.
