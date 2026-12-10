---
name: meeting-prep-type-one-off
description: One-off meeting type for /meeting-prep (the fallback)
template_sha: {{template_sha}}
---

# One-off

**Match:** anything that isn't Skip and that no other type matched. This is the fallback, so it sits last in the classification order.

**Question:** who is this, why are we meeting, and what's the history?

Spend the most effort here, since these meetings have the least history to lean on.

## Sources

Process the event description for context first, then run these lookups from `SKILL.md` Step 3:

- Carryover, from the attendee search. Skip it if the attendees have no shared meeting.
- Commitments, when carryover found something
- Linear project
- Related conversations
- Attendees
- Why the meeting exists
- Linked docs, merged with pre-reads from the invite and thread

## Brief block

Sections in this order: Goal, Who, Last time, Know, Ask, Open. **Who** covers the people who matter most to the outcome, 4 at most.

```markdown
#### 10:00–10:30 AM · [Title](htmlLink)
*One-off · organizer: Jane Doe · with Jane Doe, Sam Lee · Linear: [Search rewrite](url)*

**Goal:** the one decision or answer to leave with.
**Who:** Jane Doe [(search)](url), VP Eng at Acme · Sam Lee [(search)](url), PM on search

**Know**
- The fact most likely to change what you say in the room
- Why the meeting exists, if it isn't obvious

**Ask**
- A question that makes the room do the thinking

**Open:** [RFC](url) · [Oct 22 notes](granola-url)
```

## Standalone prep

Every section, including the outcome draft. Add the Agenda when the user is the organizer.
