---
name: setup
description: Set up the Talos planning system for a new person, or update an installed copy. Interviews them for their year and quarter plans, writes plan/year.md and plan/quarter.md, creates the Todoist projects, installs the personalized skills (/pulse, /daily-brief, /meeting-prep, /action-items, /weekly-studio) and runs them once. Use when someone runs /setup, asks to set up or onboard Talos's planning system, or runs /setup update after pulling.
---

# /setup

Turns the shared templates in `system/` into one person's own system. Everything personal goes in gitignored places:

| Installed copy | From template |
| --- | --- |
| `plan/year.md`, `plan/quarter.md` | written from the interview; `system/docs/` shows the format |
| `.claude/skills/<name>/` | `system/skills/<name>/` for pulse, daily-brief, meeting-prep, action-items, weekly-studio. The pulse skill's `scripts/` holds the quarter parser and the pulse rollup scripts, so they can be personalized too. |
| `plan/setup.json` | the answers (placeholder values), so `update` can re-render |

Run from the Talos repo root. Read `system/method.md` first: the interview follows it. Three modes: **install** (default), **plan** (`/setup plan`: finish or revisit the year and quarter plans) and **update** (`/setup update`). If `plan/setup.json` already exists and no mode was given, ask which they want: finish their plan, update the skills, or a fresh install (a fresh install never overwrites `plan/year.md` or `plan/quarter.md` without asking).

Ask one question at a time, and recommend an answer where one exists.

## Install

### 1. Check

- `~/.config/talos/.env` has `TODOIST_TOKEN` (never print its value: `grep -c '^TODOIST_TOKEN=.' ~/.config/talos/.env`). If not, explain where to get it (Todoist → Settings → Integrations → Developer) and stop until it's there. Talos itself needs it for the Todoist widget.
- Which integrations are connected: Todoist (required), Google Calendar, Linear, Slack, Granola (optional). Check by tool name, not server name: claude.ai connectors (the usual case, including ones the organization enabled for everyone) and local MCP servers both count. Search for deferred tools (ToolSearch) before calling one missing. An org-enabled connector still needs each person to sign in once in Claude's settings, so if a tool exists but fails on authentication, tell them where to connect it. Say what each optional one adds (Calendar: meeting prep; Linear: project health in /pulse; Slack and Granola: activity in /pulse and suggestions from /action-items) and that skills skip what's missing. Stop if Todoist isn't connected.
- Say up front that this is an opinionated stack. It works best with Todoist, Linear, Slack, Granola, Google Calendar and Obsidian, and only Todoist is required. Each missing tool makes the pulse thinner, and other tools (Jira, Notion, Teams) need their installed skills edited. Recommend connecting any they use before going on.
- `python3 --version` (3.9+) and `node --version` work, and `node_modules` exists (else `pnpm install`).

### 2. Interview

Collect the placeholder values (see `system/skills/PLACEHOLDERS.md`), looking up what you can instead of asking:

- `name` (first name), `timezone` (IANA; suggest `readlink /etc/localtime | sed 's#.*/zoneinfo/##'`).
- `slack_user_id`: from the Slack MCP's own profile lookup if connected, else skip.
- `linear_workspace`: from any Linear URL the Linear MCP returns, else skip.
- `internal_domain`: the domain of their work email (used to tell internal meetings from external ones).
- `meeting_ignore_list`: recurring meetings that never need prep (standups, focus blocks). Offer to look at the next week's calendar and suggest some.

Then the plans. First ask how much time they have, recommending the full plan if they can spare 30 minutes:

- **Quick start (about 5 minutes):** only the year's theme and 1–3 quarter goal titles, each with an optional sentence on why. Skip the theme paragraph, the year's goals, milestones, projects and Not Right Now, and don't push back on what's missing; still push back on more than 3 quarter goals. This is a valid plan: the parser accepts a `Theme:` line and `### Goal` headings alone, the Pulse shows each goal, and the Theme widget shows the theme with a hint to add the paragraph. Add `<!-- Quick start: run /setup plan to finish -->` under the quarter heading so the next run knows.
- **Full plan:** follow `system/method.md`:

- **Year:** the theme (a short phrase), a paragraph or two on what living it feels like, and 3–5 goals, each with one `Success:` line. Push back on goals that are tasks, and on more than 5.
- **Quarter:** at most 3 goals, ideally tied to the year's goals. For each: a sentence on why, 1–3 checkbox milestones, and projects with an owner (`TBD` is allowed) and a `Success:` line, plus optional Linear project, Slack channels and docs. Ask which goals are personal (no score, no stall alerts). Collect a Not Right Now list. Push back on vague Success lines ("improve X") and on goals with no project.

Show the drafted `plan/year.md` and `plan/quarter.md` and get a yes before writing. After a quick start, tell them the pulse gets sharper as they add projects and success lines, and that `/setup plan` picks up where they left off. Match the formats in `system/docs/FORMATS.md` exactly; `system/docs/` has annotated examples. The quarter heading is `## Qn (Mon D – Mon D, YYYY)` with an en dash.

### 3. Write

- `plan/year.md`, `plan/quarter.md`.
- Run `python3 system/skills/pulse/scripts/quarter_json.py --source plan/quarter.md --year plan/year.md --tz <timezone> --out /tmp/talos-setup-check.json` and fix the docs until it prints a path (strict: unknown lines fail). Delete the temp file.
- Todoist, with the Todoist MCP. Reuse anything that already exists with the same name:
  - Project **Quarterly Focus** with one section per quarter goal, titled exactly like the goal (personal goals included). Record its id as `todoist_quarterly_focus_project_id`. `/pulse` reads each goal's tasks from its section, so no `**Todoist**:` line is needed in `quarter.md`. When they rename or add a goal later, the section has to change to match.
  - Project **Agent** with a section **Review**. Record `todoist_agent_project_id` and `todoist_review_section_id`.
  - Labels `suggested`, `approved`, `done`, `dismissed`.
- `plan/setup.json`: every placeholder value except `template_sha`, as a flat JSON object. Use `none` for anything skipped (no Slack, no Linear, no ignore list), never an empty string.

### 4. Install

Render each template and stamp it:

1. `SHA=$(git log -1 --format=%H -- system/)`.
2. For each of `system/skills/{pulse,daily-brief,meeting-prep,action-items,weekly-studio}/` (every file inside, including `types/` and `scripts/`, but not `__pycache__/`), write the same path under `.claude/skills/<name>/`, replacing every `{{placeholder}}` with its value from `plan/setup.json` and `{{template_sha}}` with `$SHA`. A placeholder for an integration they skipped is `none` in `plan/setup.json`, as `system/skills/PLACEHOLDERS.md` says; the skills skip that part.
3. Stamp each `.py` file under `scripts/`: add `# template_sha: <SHA>` as its second line (after the shebang, or first if there is none). Markdown files carry it in their frontmatter.
4. Check nothing is left: `grep -rn '{{' .claude/skills/{pulse,daily-brief,meeting-prep,action-items,weekly-studio}` prints nothing.

Tell them to restart Claude Code (or open a new session) so the new skills load.

### 5. First run

- `python3 .claude/skills/pulse/scripts/quarter_json.py --tz <timezone>` → `~/.config/talos/quarterly-focus.json`.
- Run `/pulse` (follow `.claude/skills/pulse/SKILL.md`). It writes `pulse.json` and `feed.json`.
- Run `/meeting-prep` for today if Calendar is connected.
- Check all of them: `node scripts/validate-data.mjs quarterly-focus`, `... pulse`, `... feed`, and `... meeting-prep` if it ran. Each prints `ok`.

### 6. Finish

- **Scheduled brief.** Desktop scheduled tasks are set up in the Claude Desktop app, not by this skill. Give these steps: Claude Desktop → Code → Scheduled → New task; folder: this repo; prompt: `/daily-brief`; schedule: weekdays at 7:30 in their timezone; permission mode that allows the Todoist, Calendar, Slack, Linear and Granola tools and running `python3`/`node` in the repo. Then suggest they run it once with "Run now".
- **Widgets.** In Talos press Ctrl+Alt+Space and add: Pulse (goals and activity), Theme (the year's theme), Agenda (calendar with meeting prep), and Todoist (pick the Agent project to review suggestions in its Suggested section).
- **HabitHerd (optional).** It feeds the Rings widget (Apple Health activity) and the HabitHerd widget (habits), and the Focus widget can log sessions to it. Never ask for their HabitHerd email or password, and never print the key.
  1. `.claude/skills/setup/scripts/connect-habitherd.sh check`. Exit 0 means it's already connected: skip the rest.
  2. Otherwise ask "Connect HabitHerd?" On no, skip it.
  3. `.claude/skills/setup/scripts/connect-habitherd.sh start`. It opens the browser and prints a user code and a state file. Tell them right away to check that the page shows that code. If they're signed in, they approve. If they're signed out, they log in first. With no account, they sign up on that page, then approve.
  4. `.claude/skills/setup/scripts/connect-habitherd.sh finish <state file>` (allow up to 10 minutes). It waits for the approval and saves `HABITHERD_API_KEY` to `~/.config/talos/.env`, replacing any older Talos key. Then it checks that the key works. A denied or expired code exits 1. Offer to start again.
  5. Say: "HabitHerd connected. The Rings widget needs Apple Health sync turned on in the HabitHerd iOS app." Running setup again replaces the key, so they always have exactly one, listed in HabitHerd under Settings → API keys.
- **Obsidian (optional).** If `~/Library/Application Support/obsidian/obsidian.json` exists, they use Obsidian. Talos finds their vaults from that file with no setup: the Obsidian note widget edits a vault note as a sticky, `[[` searches their notes from any note widget, and wikilinks open in Obsidian. A vault only counts once Obsidian has opened it. If the file is missing, skip this.
- **Rhythm.** Point them to `system/method.md`: glance at the Pulse daily, pick 1–3 priorities on Mondays, refresh `plan/quarter.md` monthly, and roll the quarter over at its end (add a new `## Q` section at the top, then run the parser).

## Plan (`/setup plan`)

Finish or revisit the plans without touching skills, Todoist projects or `plan/setup.json`.

1. Read `plan/year.md` and `plan/quarter.md`. List what's missing against the full plan (theme paragraph, year goals with `Success:` lines, each quarter goal's why, milestones, projects with owners and `Success:` lines, personal goals, Not Right Now), and ask which to fill now. They can stop after any of them.
2. Interview only for those parts, with the full plan's pushback. Keep everything already written unless they ask to change it.
3. Show the changes, get a yes, write them, and remove the quick-start comment once every quarter goal has a project. Run the parser check from Install step 3.
4. A renamed or new quarter goal needs a matching section in the Todoist **Quarterly Focus** project: add or rename it with the Todoist MCP.
5. Run `python3 .claude/skills/pulse/scripts/quarter_json.py --tz <timezone>` so the widgets update, and suggest running `/pulse`.

## Update (`/setup update`)

For after `git pull` changes `system/`. It never touches `plan/year.md`, `plan/quarter.md` or `plan/history.jsonl`.

1. Read `plan/setup.json`. If a template now uses a placeholder it lacks (compare with `system/skills/PLACEHOLDERS.md`), ask for that value and add it.
2. For each skill in `{pulse,daily-brief,meeting-prep,action-items,weekly-studio}` under `.claude/skills/<name>/`, scripts included (rendering any newly added skill directory fresh from `system/skills/<name>/`):
   - Read its stamped `template_sha` (frontmatter, or a `# template_sha:` line near the top of a script).
   - `git diff <template_sha>..HEAD -- system/<template path>`. Empty: skip it.
   - Otherwise apply that diff to the installed copy yourself, substituting placeholders in the added lines with values from `plan/setup.json`. Keep the person's local edits; where the template change and a local edit touch the same lines, show both and ask.
   - A file new in the template is rendered fresh; a file deleted from the template is deleted from the copy after asking.
   - Re-stamp with the new `SHA=$(git log -1 --format=%H -- system/)`.
3. Summarize what changed in each skill, then run `python3 .claude/skills/pulse/scripts/quarter_json.py --tz <timezone>` and `python3 -m unittest discover -s .claude/skills/pulse/scripts` to check the parser still accepts their quarter.
