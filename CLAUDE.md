# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Talos: a macOS-only desktop widget dashboard: Tauri 2 (Rust) + React 19 + Vite + TypeScript. Widgets sit on the desktop behind app windows; a global hotkey (Ctrl+Alt+Space) raises them above everything for editing, Escape lowers them. Runs as a menu-bar accessory app (no Dock icon). Package manager is pnpm.

## Commands

- `pnpm check` — everything a change must pass: `tsc`, ESLint (no warnings allowed), Vitest, `cargo fmt --check`, `cargo clippy -D warnings`, `cargo test` and the Python tests (~12s). The pre-commit hook in `.githooks/` runs it (`pnpm install` wires it up); run it yourself before reporting a change as done. `check:web`, `check:rust` and `check:py` run one part.
- `pnpm app` — run the app in dev (`tauri dev` with `tauri.dev.conf.json`, so it installs as "Talos Dev" / `com.sourceborn.talos.dev` with separate app data from the release build)
- `pnpm build` — `tsc` typecheck + Vite build
- `pnpm test` — Vitest (happy-dom); single file: `pnpm vitest run src/layout/profiles.test.ts`; single test: add `-t "<name>"`
- `cd src-tauri && cargo test` — Rust unit tests (each module's `#[cfg(test)]` block)
- `pnpm release` — `tauri build` and replace `/Applications/Talos.app` (local stand-in for an updater)
- `pnpm copy-prod` — replace Talos Dev's state with a copy of the release app's (quit dev first; the old dev state is kept as `state.json.pre-copy-<timestamp>`)
- `pnpm demo` — the real widgets in a browser with every Tauri command mocked and fake data only (persona Alex, `demo/fixtures/`, date pinned to Feb 18 2027); `pnpm shots` (with `pnpm demo` running) screenshots them into `site/shots/` for the public explainer site in `site/` (static HTML; never put real data there)

Webview errors and `console.error` are forwarded to the Rust process via the `js_log` command (see `src/main.tsx`), so check the terminal running `pnpm app`, not devtools.

## Architecture

**Two transparent windows per display.** Rust (`src-tauri/src/lib.rs` `sync_canvases`) creates two full-screen borderless windows for each connected display: the desktop layer `canvas-<displayUUID>` (`index.html?display=<uuid>`) and the always-on-top layer `canvas-top-<displayUUID>` (`&layer=top`), which shows pinned widgets and every popover. Each window renders only the widgets placed on its display and layer. Display changes are debounced and resynced, then `displays-changed` is emitted.

**Click-through via hit rects.** Canvas windows ignore the mouse except over widgets. The frontend reports widget rectangles with `set_hit_rects`; a 16ms Rust loop toggles `set_ignore_cursor_events` based on cursor position. When "raised", windows float and accept all input. Window level / Spaces / occlusion glue is raw objc2/CoreGraphics in `macos.rs`.

**State: single JSON document, Rust-persisted, frontend-owned schema.**
- `store.rs`: atomic writes (tmp + fsync + rename), rolling backups, corruption recovery, and optimistic concurrency — `set_state(json, base_rev)` fails with `"conflict"` if stale. Every commit is broadcast to all windows as the `state` event.
- `src/store/useTalos.ts`: `update(fn)` is a transaction — applies `fn` to latest state, CAS-writes, and on conflict re-reads and re-applies. Write state changes as pure `TalosState -> TalosState` functions in `src/layout/` (see `updateWidget`/`updatePlacement` in `widgets.ts`): no side effects inside them (do those after `await update(...)`), and leave state unchanged when the widget or profile they target is gone, since a retry may run after another window deleted it.
- Only the main display's window (the "leader") seeds initial state and creates profiles, to avoid races between windows.
- Schema migrations live in `src/layout/migrations.ts`. Bump `CURRENT_VERSION` and add a new migration; never edit a shipped one. Rust never interprets the schema.

**Profiles.** `TalosState` = `widgets` (definitions, shared across profiles) + `profiles` keyed by the sorted set of connected display UUIDs (`profileKey`). Each profile holds its own layout (`Placement` = display uuid + grid-snapped box). New display combinations derive from the active profile and rescale (`src/layout/profiles.ts`). Grid constants are in `src/layout/grid.ts`.

**Widgets.** A widget type is a `WidgetModule` (`src/widgets/types.ts`): metadata, defaults, optional `fields` (auto-rendered by `SettingsForm`), and a component receiving `config/setConfig/setAttention/setTitle` (the callbacks are stable, so list them in effect deps). To add one, create a module and add it to `src/widgets/registry.ts`; `HealthchecksWidget` is the model (logic in a pure, tested `healthchecks.ts`, `useSource`, `setAttention`, Tailwind). Personal widgets go in gitignored `custom-widgets/<type>/index.tsx` and import only from `@talos/sdk` (`src/sdk/index.ts`; example in `examples/custom-widgets/`). Removing a type is safe; orphaned instances render a placeholder. `WidgetFrame` handles drag/resize, error boundary, attention tint, and freshness display.

The Pulse widget (type `feed`: `FeedWidget.tsx`, logic in `feed.ts`) reads only `feed.json`: one row per goal with progress and the newest unread item, and a popover per goal with the summary, activity grouped by date, and project health. Read state is `readIds` in its widget config; mark-read requests travel as the `feed-read` event so the popover window and the widget agree. `scripts/build-feed.mjs` builds `feed.json` from `pulse.json` and `quarterly-focus.json`; the `/pulse` skill's `scripts/pulse_json.py` (template in `system/skills/pulse/scripts/`) runs it after every run. The Theme widget (`ThemeWidget.tsx`) shows the year's theme from `quarterly-focus.json` and the year's theme moments from `feed.json`.

**Widget SDK (`src/sdk/`).** Use its helpers rather than raw calls: `openExternal(url)` for links, `usePopover` for popovers, `subscribe` for events, `Segmented` (`src/components/`) for view toggles. `useSource(fetcher, { intervalSec, key })` is the polling primitive: exponential backoff on errors (`schedule.ts`), pauses while the canvas is hidden, reports freshness to the frame through `FreshnessContext`. Visibility (`visibility.ts`) combines `document.visibilityState` with a native `canvas-visible` event that a 1s Rust occlusion loop emits, because WKWebView doesn't report occlusion reliably.

**Attention → menu bar.** Widgets call `setAttention("ok" | "warn" | "alert", msg)`; `WidgetFrame` sends `report_attention`. `attention.rs` aggregates across all windows with snooze/ack and decides when to send a notification (only on a transition into alert); `tray.rs` builds the menu bar icon/menu from it.

**Assistant (`src/ai/` + `assistant.rs`).** "Ask Claude" chats with Claude Code about one item; tasks are the first user (`TaskPopover`). `AssistantChat` takes a `threadId`, a `title` and `context` Claude starts with, and the item's own `actions` (the one that `finishes` it becomes the main button after a reply); it knows nothing about tasks, so another widget adds a chat by rendering it with its own thread prefix and showing `AssistantStatus` on its rows. The UI is the AI SDK's `useChat` with shadcn's chat components. `transport.ts` connects it to the Rust commands and `chunks.ts` maps Claude's stream-json to AI SDK chunks. Each message is one `claude -p` process (follow-ups add `--resume`) that writes to `<app data>/assistant/<thread>/`, so turns outlive the popover and Talos. No API key is involved: it uses the person's own `claude` login. Anything other people would receive is drafted, never sent: `RULES` and `BLOCKED_TOOLS` in `assistant.rs` enforce it, so add new sending tools there. Personal instructions come from the `CLAUDE.md` in the chat's folder. Chats start in the folder saved in `~/.config/talos/assistant.json` (default: this repo).

**File and web access goes through Rust commands.**
- `files.rs`: text file read/write limited to absolute `.md/.markdown/.txt` paths, with mtime-based conflict detection (`"conflict"` error). `read_config_file` reaches only the fixed-name data files local Claude skills write in `~/.config/talos/` (`CONFIG_FILES`), so `.json` never joins the path-based allowlist. Also `check_embeddable` (can a URL be iframed) and `open_external`.
- `proxy.rs`: `http_request` fetches for widgets and substitutes `env:NAME` from `~/.config/talos/.env`, only over https.
- `embed.rs` (embedded web pages), `calendar.rs` (EventKit), `focus.rs` (focus sessions).
- Sync `#[tauri::command]`s run on the main thread; make ones that do file or network IO `async`.
- New Rust commands must be registered in `generate_handler!` in `lib.rs`. Capabilities in `src-tauri/capabilities/default.json` apply to `canvas-*` windows.

**Data contracts.** Talos owns the contract for the config data files: `contracts/*.schema.json` defines `quarterly-focus.json`, `pulse.json`, `feed.json` and `meeting-prep.json`; `scripts/validate-data.mjs <quarterly-focus|pulse|feed|meeting-prep>` checks a file against its schema (the producers in `system/` run it before finishing); `src/widgets/contracts.test.ts` keeps the fixtures and types in step. Changing a schema means updating its producer in `system/` (and JP's own obsidian producers) and the synthetic fixtures.

## Styling

- **Tailwind v4 + shadcn/ui for all UI.** New and changed UI uses Tailwind classes and `@/components/ui` (add with `pnpm dlx shadcn@latest add <name>`, and edit the generated component when talos needs it), plus `cn` from `@/lib/utils`. Icons are `lucide-react`.
- **Polish bar:** widgets should look professional, not hand-built. Use a shadcn component when one fits (e.g. `chart` for graphs) before building UI from raw Tailwind `div`s. Look at a change before reporting it: render the widget in a throwaway Vite page (`harness/index.html` + `main.tsx` that mounts the widget inside `.widget.kind-panel`, plus a CSS file with `@import "../src/index.css"; @source "../src";` so Tailwind scans `src`), run `pnpm vite harness --config vite.config.ts`, screenshot it with headless Chrome at a few widget sizes, and delete `harness/` afterwards. Recharts bars come out empty in headless screenshots unless `isAnimationActive={false}`.
- **Colour tokens:** there is one set, in shadcn's names (`background`, `foreground`, `muted-foreground`, `accent`, `primary` = brass, `popover`, `border`, `warning`, …), defined on `:root` in `src/index.css`. Legacy `App.css` reads the same variables. There is one dark scheme, and `dark:` variants always apply.
- **Migrating `App.css`:** move one area per PR to Tailwind and shadcn, and delete the `App.css` rules it replaces in the same PR. Widget sizes, grid spacing, gaps and snapping stay pixel-identical. Small visual polish inside controls is fine. Tiptap note content stays CSS. Once `App.css` is gone, switch `src/index.css` to `@import "tailwindcss";` to turn preflight on.
- **No preflight until then.** `App.css` still hand-styles buttons, inputs and Tiptap content, and a global reset would break them. `App.css` is unlayered, so it wins over utilities where both style the same element.
- **Class-name collisions:** a hand-written class named like a utility (`grid`, `hidden`, `fixed`, …) picks up that utility's styles. `src/styles.test.ts` fails when one appears in `App.css` or `picker.css`, so give custom classes a prefix (`canvas-grid`, `cal-*`).
- **Popovers stay custom.** Don't swap `src/widgets/Popover.tsx` for shadcn's Radix Popover. Popovers render in the always-on-top window, not the widget's, and register click-through hit rects. They also stay above the Dock (the monitor's work area), which Radix can't see. Style the panel and its contents with Tailwind and the `popover` tokens instead.
- **Tests:** keep semantic class names that tests select on (`cn("agenda-refresh", …)`). Radix tabs activate on `mousedown` or the keyboard, not `click`, so tests dispatch `mousedown`.

## Shared planning system (`system/`)

`system/` holds the planning system everyone shares: `method.md`, example plans and the parser's formats in `docs/`, and skill templates in `skills/` (`pulse`, with its Python scripts in `skills/pulse/scripts/`, plus `daily-brief`, `meeting-prep` and `action-items`). `/setup` (`.claude/skills/setup/`, the only tracked skill) renders the templates into each person's gitignored `.claude/skills/<name>/`, replacing the `{{placeholders}}` listed in `system/skills/PLACEHOLDERS.md` and stamping each copy with `template_sha`; `/setup update` applies later template changes to those copies. Personal plans live in gitignored `plan/`.

- Improve the shared system by editing `system/`, never an installed copy under `.claude/skills/` (that is one person's own). Keep templates generic: no names, ids, workspaces or time zones, only placeholders.
- Templates must not depend on Obsidian; Todoist is the only required integration, and every skill skips Calendar, Linear, Slack and Granola when they aren't connected or their setting is `none`.
- Python tests: `python3 -m unittest discover -s system/skills/pulse/scripts`.
- `scripts/build-feed.mjs` and `scripts/validate-data.mjs` are Talos's side of the data contract and stay shared.
- The maintainer's own skills live in a separate repo, outside `system/`; the two can drift.
