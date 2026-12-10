# Template placeholders

`/setup` renders every file under `system/skills/` into `.claude/skills/`, replacing these. Each installed copy keeps the `template_sha` it was rendered from, so `/setup update` can apply later template changes.

| Placeholder | Meaning | How setup finds it |
| --- | --- | --- |
| `{{template_sha}}` | Git commit of `system/` the copy was rendered from | `git log -1 --format=%H -- system/` |
| `{{name}}` | The user's first name, used in descriptions and to spot them in notes | Asked |
| `{{timezone}}` | IANA time zone, e.g. `America/New_York` | Read from the system (`readlink /etc/localtime`), confirmed with the user |
| `{{slack_user_id}}` | The user's Slack member id (`U…`), for finding their own messages and mentions | Slack MCP: search their own profile. Asked if Slack isn't connected; `none` skips Slack parts |
| `{{linear_workspace}}` | Linear workspace slug (the part after `linear.app/`) | Linear MCP: read from any project URL. `none` if Linear isn't used |
| `{{internal_domain}}` | Work email domain, without `@` (`acme.com`); decides internal vs external attendees | Asked, defaulting to the domain of the user's calendar email |
| `{{todoist_quarterly_focus_project_id}}` | Todoist project "Quarterly Focus", one section per quarter goal | Created by setup (Todoist MCP), or looked up by name |
| `{{todoist_agent_project_id}}` | Todoist project "Agent", where suggestions wait | Created by setup, or looked up by name |
| `{{todoist_review_section_id}}` | The "Review" section of the Agent project | Created by setup, or looked up by name |
| `{{meeting_ignore_list}}` | Recurring meeting titles to leave out of the brief and action items, as a comma-separated list of quoted titles (or `none`) | Asked; setup can offer the day's recurring meetings from the calendar |
