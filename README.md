# Talos

**Website: [usetalos.dev](https://www.usetalos.dev)**

A desktop widget dashboard for macOS. Widgets (notes, Todoist, calendar, web pages, status checks, markdown files…) live on the desktop behind your windows. Press **Ctrl+Alt+Space** to raise them above everything to use or edit them; **Escape** sends them back. Talos runs from the menu bar (no Dock icon), supports multiple displays, and remembers a separate layout for each combination of connected displays.

Built with Tauri 2 (Rust) + React 19 + Vite + TypeScript. **macOS only.**

Talos also ships a planning system: a year theme and goals, a quarter plan, and Claude skills that check progress every morning and feed the Pulse, Theme and Agenda widgets. You can use Talos without it. [Set up the planning system](#set-up-the-planning-system) covers it, and [`system/method.md`](system/method.md) explains the method.

## Getting started

### Prerequisites

- macOS
- [Rust](https://rustup.rs) (stable) and Xcode Command Line Tools (`xcode-select --install`)
- Node.js 20+ and [pnpm](https://pnpm.io/installation)

### Run it

```sh
git clone https://github.com/jnarowski/talos.git
cd talos
pnpm install
pnpm app
```

The first build compiles the Rust side and takes a few minutes. `pnpm app` runs a dev build named **Talos Dev** (`com.sourceborn.talos.dev`). Its app data is kept separate from the release build, so experiments won't touch your real layout.

### Install a build for daily use

```sh
pnpm release
```

This builds `Talos.app`, replaces `/Applications/Talos.app` and launches it. There's no auto-updater: pull and run `pnpm release` again to update. Quit Talos Dev while the release app is running, because both use the same hotkey.

Builds are ad-hoc signed and not notarized. If you're given a prebuilt `Talos.app` rather than building it yourself, Gatekeeper will block it. Right-click → **Open** the first time, or run `xattr -d com.apple.quarantine /Applications/Talos.app`.

## Set up the planning system

The method runs from year to quarter to week to day. `plan/year.md` holds a theme and 3–5 goals. `plan/quarter.md` holds at most 3 goals for the quarter, each with projects, owners and Success lines. Each Monday you pick 1–3 priorities. Each morning `/daily-brief` checks where every goal stands. [`system/method.md`](system/method.md) has the details.

### An opinionated stack

The system is built around one set of tools and works best with all of them:

| Tool | Role |
| --- | --- |
| **Todoist** | Tasks, each goal's section, and suggested follow-ups to approve. Required. |
| **Linear** | Project status updates, the strongest evidence of progress. |
| **Slack** | What's happening in each project's channels, and commitments you made in messages. |
| **Granola** | What was decided and promised in meetings. |
| **Google Calendar** | Today's meetings, for meeting prep. |
| **Obsidian** | Where you read and edit notes. Talos finds your vaults automatically for its note widgets and wikilinks. |

Everything except Todoist is optional, and the skills skip whatever isn't connected. Each tool you drop makes the pulse thinner, though: with only Todoist, it can see your tasks but not how projects are actually going. Swapping in a different tool (Jira, Notion, Teams) means editing your installed skills.

### You need

- Talos running (see [Getting started](#getting-started)), plus Python 3.9+.
- [Claude Code](https://claude.com/claude-code), plus the Claude Desktop app for the scheduled morning run.
- A Todoist account, with `TODOIST_TOKEN` in `~/.config/talos/.env` and the Todoist MCP connected in Claude. Both are required.
- Optional MCPs. The skills skip any you don't connect.
  - **Google Calendar:** prep for today's meetings in the Agenda widget.
  - **Linear:** project health in the pulse.
  - **Slack:** activity in the pulse, and suggested tasks from your own messages.
  - **Granola:** meeting activity, and suggested tasks from yesterday's meetings.

### Steps

1. Open Claude Code in this repo and run `/setup`. It asks about your year and quarter, writes `plan/year.md` and `plan/quarter.md`, and creates the Todoist "Quarterly Focus" and "Agent" projects. It then installs your own copies of `/pulse`, `/daily-brief`, `/meeting-prep` and `/action-items` and runs them once, plus `talos-assistant`, your instructions for [Ask Claude](#ask-claude). Allow about 30 minutes, or pick the 5-minute quick start (just a theme and your quarter's goals) and run `/setup plan` later to fill in the rest.
2. Restart Claude Code so it loads the new skills.
3. In Claude Desktop, schedule `/daily-brief` for weekday mornings. `/setup` gives you the exact steps.
4. In Talos, press Ctrl+Alt+Space and add the **Pulse**, **Theme**, **Agenda** and **Todoist** widgets. Point the Todoist widget at the Agent project to review suggested tasks.

### Day to day

- **Every morning:** `/daily-brief` runs `/pulse`, which shows goal and project status in the Pulse widget. It then runs `/meeting-prep`, which adds prep to Agenda events, and `/action-items`, which suggests tasks from yesterday's meetings and Slack. It also writes `plan/brief.md`. You can run any part on its own.
- **Updating the plan:** edit `plan/quarter.md` whenever the plan changes. `/pulse` re-reads it on every run, or you can run `python3 .claude/skills/pulse/scripts/quarter_json.py --tz <your timezone>` to see the change straight away.
- **What's yours:** `plan/` and the installed skills under `.claude/skills/` are gitignored. Edit them freely. Since `plan/` isn't in git, back it up yourself: make it its own private repo, or symlink it to a folder you already back up. `plan/history.jsonl` can't be rebuilt.

### Staying current

Run `git pull`, then `/setup update`. Update applies the template changes in `system/` to your installed skills and keeps your own edits. It never touches your plan docs.

## Using it

- **Ctrl+Alt+Space**: raise widgets so you can interact with, move, resize and configure them. **Escape** lowers them again.
- While raised, the widget gallery is shown for adding widgets; each widget has its own settings. The menu bar's **Manage Widgets** does the same as the hotkey.
- The menu bar icon shows alerts from widgets (for example, overdue tasks), each with Show / Snooze 1 Hour / Acknowledge. **Launch at Login** is there too.

### Ask Claude

Click a task in the Agenda or Todoist widget and type what you want done, such as "add the decision to the planning minutes". [Claude Code](https://claude.com/claude-code) does it in the background, and you can reply, mark the task complete, or open the same conversation in a terminal. Closing the popover doesn't stop it: the task's row shows where it is, and a notification arrives when it's done.

- **What it needs:** Claude Code, installed and signed in. Talos runs your own `claude`, with its skills and connected tools. There's no API key to add.
- **What it may do:** edit your notes, files, tasks and issues without asking. Anything another person would receive (messages, email, invites, comments) is written as a draft for you to send. The tools that send are turned off, but Claude can still run shell commands, so treat this as a strong default rather than a sandbox.
- **Where it works:** this repo's folder, until you change it in the Agenda or Todoist widget's settings, from the menu bar (**Claude Folder…**) or from a new chat. It's one setting for all of Talos. Pick the folder where your notes live. Existing chats stay in the folder they started in.
- **Make it yours:** `/setup` installs a `talos-assistant` skill in this repo's `.claude/skills/`. Edit it to say where things live and how you like them done. If you change the folder, copy the skill to that folder's `.claude/skills/` or to `~/.claude/skills/`.
- **Where chats are kept:** on this Mac, in Talos's app data. Nothing is written to Todoist unless you ask.

### Integrations (optional)

Every widget works without these. Set up only the ones you use.

| Integration | Setup |
| --- | --- |
| **Todoist** (widget, `@` task chips in notes) | Add `TODOIST_TOKEN=...` to `~/.config/talos/.env` (Todoist → Settings → Integrations → Developer). |
| **Calendar** | Grant Calendar access when prompted. Reads accounts in System Settings → Internet Accounts (not ones that exist only in an app like Fantastical). Clicking a day opens Fantastical. |
| **Obsidian** (`[[` note search, wikilinks) | Nothing to do: vaults Obsidian knows about are found automatically. |
| **Status / custom API widgets** | Put tokens in `~/.config/talos/.env` and reference them as `env:NAME` in a URL or header. |

Every variable Talos reads from `~/.config/talos/.env`:

| Variable | Used by |
| --- | --- |
| `TODOIST_TOKEN` | Todoist widget, `@` task chips, suggested tasks |
| `LINEAR_API_KEY` | Linear project embeds and the Focus widget's projects |
| `SLACK_USER_TOKEN` | Focus widget: Slack status and Do Not Disturb during a focus session (user token with `users.profile:write`, `dnd:write`) |
| `HEALTHCHECKS_API_KEY` | Healthchecks widget |
| `HABITHERD_API_KEY` | Rings and HabitHerd widgets, and Focus session logging. `/setup` can connect it for you through a browser sign-in. |

`~/.config/talos/.env` is created on first launch with owner-only permissions. Only the Rust side reads it, and values are never exposed to widget pages. Changes are picked up without a restart.

## Contributing

### Commands

| Command | What it does |
| --- | --- |
| `pnpm app` | Run the dev build (Talos Dev) |
| `pnpm build` | Typecheck (`tsc`) + Vite build. There's no separate lint step |
| `pnpm test` | Frontend tests (Vitest + happy-dom) |
| `pnpm vitest run path/to/file.test.ts -t "name"` | Run a single test file or test |
| `cd src-tauri && cargo test` | Rust tests |
| `pnpm release` | Build and install to `/Applications` |

Run `pnpm build`, `pnpm test` and `cargo test` before opening a PR.

**Debugging:** webview errors and `console.error` are forwarded to the terminal running `pnpm app`, so look there rather than in devtools.

### How it fits together

- **One transparent window per display.** Rust creates a full-screen, click-through window for each display (`src-tauri/src/lib.rs`). Each window renders only the widgets placed on its display.
- **State is one JSON document**, persisted by Rust (`store.rs`: atomic writes, backups, optimistic concurrency) but defined by the frontend. Change state with pure `TalosState -> TalosState` functions passed to `update()` (`src/store/useTalos.ts`). Schema changes need a migration in `src/layout/migrations.ts`: bump `CURRENT_VERSION` and add a new migration, and never edit one that has already shipped.
- **Profiles:** a separate layout is stored for each set of connected displays (`src/layout/profiles.ts`).
- **Network, file and secret access go through Rust commands** (`proxy.rs`, `files.rs`). New commands must be registered in `generate_handler!` in `lib.rs`.

[`CLAUDE.md`](CLAUDE.md) has a more detailed architecture walkthrough.

### Adding a widget

1. Create a `WidgetModule` in `src/widgets/` (`ClockWidget.tsx` is the simplest example). It declares metadata, defaults, optional `fields` (rendered automatically as a settings form) and a component.
2. Add it to `src/widgets/registry.ts`.
3. For polling data, use `useSource(fetcher, { intervalSec })` from `src/sdk/`. It handles backoff, pauses when the desktop isn't visible, and shows data freshness. For external APIs, call through the Rust proxy via `src/sdk/http.ts` (e.g. `httpText`) with `env:NAME` secrets rather than calling `fetch` directly.
4. Call `setAttention("warn" | "alert", message)` to show an alert in the menu bar.

Removing a widget type is safe: existing instances show a placeholder.

### Personal widgets

To build a widget only you use, put it in `custom-widgets/<type>/index.tsx` with a `WidgetModule` as its default export. Import the widget API from `@talos/sdk` (`src/sdk/index.ts`). `custom-widgets/` is gitignored, so it can be a git repo of its own.

To start from a working example, run `cp -R examples/custom-widgets/hello custom-widgets/hello` and restart `pnpm app`. The example has a setting, data that refreshes on a timer, and an alert. Then raise the widgets and add **Hello** from the gallery.

- Talos finds these widgets at build time and compiles them in. A widget that doesn't compile breaks `pnpm build`. A widget that's invalid or reuses an existing type is skipped and logged.
- Personal widgets run with full access to Talos's Rust commands (`invoke`). Only run code you trust.
- To share one, move it to `src/widgets/`, add it to `registry.ts` and open a PR.
