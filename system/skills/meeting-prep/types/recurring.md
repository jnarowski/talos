---
name: meeting-prep-type-recurring
description: Recurring meeting type for /meeting-prep
template_sha: {{template_sha}}
---

# Recurring

**Match:** the event has a `recurringEventId` or `recurrence`, and no type above it in the classification order matched.

**Question:** what do I need to remember from last time, and what moved since?

## Sources

Process the event description for context first, then run these lookups from `SKILL.md` Step 3:

- Carryover
- Commitments
- Linear project
- Related conversations, 2 at most
- Linked docs

## Brief block

Sections in this order: Last time, Know, Ask, Open. No Goal or Who.

```markdown
#### 10:00–10:30 AM · [Title](htmlLink)
*Recurring · organizer: Jane Doe · with Jane Doe, Sam Lee · Linear: [Search rewrite](url)*

**Last time** ([Oct 28](granola-url))
- Late: Send pricing draft to Sam, due 11/1, no evidence found (you)
- Open: Pick an owner for the migration (Jane)
- Open: Review the search RFC (Todoist)

**Know**
- Since Oct 28: Search rewrite went at risk, target slipped to 12/15 ([update](url))
- The fact most likely to change what you say in the room

**Ask**
- A question that makes the room do the thinking

**Open:** [RFC](url) · [Oct 22 notes](granola-url)
```

## Standalone prep

Context (Last time, Since last time), Related conversations, Pre-reads. Add the Agenda when the user is the organizer.
