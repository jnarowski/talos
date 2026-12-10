# Plan file formats

`quarter_json.py` reads `plan/year.md` and `plan/quarter.md` and writes `~/.config/talos/quarterly-focus.json`. These are the lines it reads. Anything else in `year.md` is ignored; `quarter.md` is strict inside a quarter's goals.

## year.md

```markdown
# 2027

Theme: Build in the Open

## What it feels like

One or more paragraphs. Talos's Theme widget shows them as the theme's summary.
**Bold** and _italic_ markers are stripped.

## Goals

### Ship the beta
Success: 200 weekly active users by December.

## Notes

Free-form. Not parsed.
```

- `Theme: <title>`: the first line starting `Theme:` is the year's theme. Required.
- `## What it feels like`: its paragraphs, up to the next `##` heading, become the theme summary. Optional.
- `## Goals` (3–5 `###` goals, each with a `Success:` line) is for you and the skills; the parser doesn't read it.

## quarter.md

```markdown
## Q1 (Jan 1 – Mar 31, 2027)

### Ship the beta
Why this goal matters, in a sentence or two (the goal's summary).

**Target**: 2027-03-15
**Docs**: [Beta plan](https://example.com/beta) [[beta-notes|Notes]]

- [ ] 50 design partners onboarded
- [x] Pricing page live

**Projects**:
- Onboarding flow · Owner: Sam
  - Success: New users finish setup without help.
  - Linear: [Onboarding](https://linear.app/acme/project/onboarding-abc123)
  - Slack: `#onboarding`
  - Docs: [Spec](https://example.com/spec)
- Billing · Owner: TBD

### Health (personal)

- [ ] Run three times a week

### Not Right Now

- [ ] Mobile app

## Q4 (Oct 1 – Dec 31, 2026)
...
```

- `## Qn (Mon D – Mon D, YYYY)`: en dash, three-letter months. The first `## Q` heading is the current quarter; it ends at the next `#`/`##` heading.
- `### Title` is a goal; its id is the kebab slug of the title (`Ship the beta` → `ship-the-beta`). Add ` (personal)` to mark a personal goal: no score and no stall alerts. `### Not Right Now` lists parked ideas; `### Other Projects` is tracked lightly.
- Under a goal: free text (summary), `- [ ]`/`- [x]` success checkboxes, and `**Target**:` (YYYY-MM-DD, default the quarter's last day), `**Docs**:`, `**Todoist**:` and `**Projects**:` labels.
- Links may be plain markdown `[Name](https://…)` or wikilinks `[[note|Name]]`.
- Inside `**Projects**:` every line must be a project bullet `- Name · Owner: X` (middle dot; `TBD` when unknown) or an indented `Success:`, `Linear:`, `Slack:` or `Docs:` sub-bullet. Anything else is an error, and the last good JSON stays in place.
