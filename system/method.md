# How the system works

A small planning system that runs on two markdown files, Todoist, and a few Claude skills. Talos puts the result on your desktop. It answers one question each week: **am I spending my time on what actually matters?**

## The chain

```
year.md          (year: theme and 3–5 goals)
  ↓
quarter.md       (quarter: at most 3 goals, each with projects and success lines)
  ↓
Monday planning  (week: pick 1–3 priorities)
  ↓
Daily brief      (day: pulse, meeting prep, suggested action items)
```

Each level traces back to the one above it. A quarter goal serves a year goal. A weekly priority moves a quarter project. If something on your plate traces to nothing, it's a candidate for Not Right Now.

## The docs

Both live in `plan/` in your Talos clone. They're yours, plain markdown, and gitignored. Annotated examples are in `system/docs/`.

| Doc | Scale | Updated | Holds |
| --- | --- | --- | --- |
| `plan/year.md` | Year | Yearly | The theme, what living it feels like, and 3–5 goals each with a Success line |
| `plan/quarter.md` | Quarter | Quarterly, refreshed monthly | The current quarter's goals, their projects (owner, success line, links), and Not Right Now |

Only Claude and the scripts write the other files: `plan/pulse.md`, `plan/brief.md`, `plan/history.jsonl` and the JSON in `~/.config/talos/`. Never edit those by hand.

## The skills

| Skill | What it does |
| --- | --- |
| `/daily-brief` | The morning run: `/pulse`, then `/meeting-prep` for today's meetings, then `/action-items` for yesterday's. Writes `plan/brief.md` |
| `/pulse` | Where each quarter project actually stands: status, a one-line read, progress, and what needs you. Facts only, never advice |
| `/meeting-prep` | Prep for one meeting, or every meeting when the brief calls it. Also pushes an approved agenda into the invite |
| `/talos-assistant` | Your instructions for "Ask Claude" chats in Talos, which load it for you. Edit it to say where your notes live and how you like things done |
| `/action-items` | Your commitments from the previous business day's meetings and your own Slack messages, added to Todoist as suggestions |
| `/setup` | First-time onboarding, and `/setup update` to pull in template changes |

Each part runs on its own too. Ask for "pulse" or "prep me for my 2pm" whenever you want.

## Who does what, and when

| Who | What | When |
| --- | --- | --- |
| **Scheduled task** | `/daily-brief` | Every day, 7:30am |
| **You** | Glance at the Pulse widget or the brief | Each morning, a minute |
| **You** | Decide on each suggestion: Add, Already done, Dismiss (Talos or Todoist › Agent › Review) | When they show up |
| **You** | Put goal tasks in the matching section of Todoist's Quarterly Focus project | As tasks come up |
| **You** | Monday planning: review the week, star 1–3 priorities | Monday morning, ~10 min |
| **You, with Claude** | Change projects, owners or success lines in `quarter.md` | As projects come and go |
| **You, with Claude** | Quarterly rollover (below) | First week of each quarter, ~10 min |

Nothing else needs you. If you skip a day, nothing breaks.

## The rhythm

| When | What | How |
| --- | --- | --- |
| Daily | Day planned | 60-second Calendar and Todoist review; confirm one big thing |
| Daily | Brief and pulse | Automated at 7:30am; glance at the widget |
| Monday | Week planned | Calendar and Todoist, star 1–3 priorities. A habit, not a skill |
| Monthly | Quarter refreshed | First Monday of the month: reread `quarter.md`, fix what drifted |
| Quarterly | New quarter | Rollover (below), and reread `year.md` |
| Yearly | New year | New `year.md`: theme, what it feels like, goals |

## Rules

- **Success lines are milestones, not tasks.** They say what done looks like this quarter ("every team runs the new review process"), not the next step.
- **If it fits in one sitting, it belongs in Todoist**, not in `quarter.md`.
- **Not every task needs a goal.** Most Todoist tasks never appear in `quarter.md`, and that's fine.
- **At most 3 quarter goals.** More than that and none of them get attention.
- **Every project has an owner and a Success line.** "TBD" is an honest owner; a missing success line shows up in the pulse until you write one.
- **Not Right Now is a decision, not a backlog.** Things you've chosen not to do this quarter go there, so you stop re-deciding them.
- **Personal goals are marked `(personal)`.** They get a plain read of where they stand: no score, no stall alerts, no guilt pile.

## Tool roles

| Tool | Role |
| --- | --- |
| `plan/*.md` | The "why" and "where things stand": goals, projects, success lines |
| **Todoist** | The "what's next": tasks with dates, plus suggestions waiting for your yes |
| **Linear** (optional) | Engineering work. Projects are linked from `quarter.md`; issues never are |
| **Granola** (optional) | Meetings: what was decided and promised |
| **Slack** (optional) | Supporting evidence, and your own commitments |
| **Google Calendar** (optional) | Today's meetings for the brief and meeting prep |
| **Talos** | The display. Reads `~/.config/talos/*.json`, never writes your plan |

The pulse weighs sources in this order: Linear status updates, then meetings, then Todoist, then Slack. Slack never sets a status on its own.

## Quarterly rollover

Ask Claude: "set up Q<n> in quarter.md." Then check these off together:

1. **New quarter section at the top** of `quarter.md`, like `## Q1 (Jan 1 – Mar 31, 2027)`. The first quarter heading is the current one.
2. **Goals and projects.** At most 3 goals. Each project gets an owner and a `Success:` line. Carry over unfinished projects; drop or move the rest to Not Right Now.
3. **Todoist sections.** Rename the Quarterly Focus sections to match the new goal titles **exactly**. The pulse finds a goal's tasks by its title.
4. **Run `/pulse` once** and look at the widget. Problems show up as clear messages, not a broken widget.

## If something looks wrong

| Symptom | What to do |
| --- | --- |
| The widget says the pulse is N days old | Ask Claude to run `/daily-brief`, then check the scheduled task |
| A `quarter.md` edit failed | The parser prints the line it didn't understand; fix that line |
| A project's status reads wrong two days running | Tell Claude; the rule in your `/pulse` copy needs adjusting |
| Suggestions keep coming back after you dismiss them | Check the description's `From` line is intact; it's how duplicates are spotted |

## The guiding question

Every Monday, before starring priorities: **am I spending my time on what actually matters?** The pulse is the mirror. The week's 1–3 priorities are the commitment. `year.md` is the compass.
