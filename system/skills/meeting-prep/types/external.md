---
name: meeting-prep-type-external
description: External meeting type for /meeting-prep
template_sha: {{template_sha}}
---

# External

**Match:** not recurring, and at least one attendee is external (see the domain rule in `SKILL.md` Step 2). This covers vendor demos, partner calls, customer calls, and advisors. Recurring calls with an external company stay Recurring, since by then the history matters more than the intro.

**Question:** who is this company, why should I care, and what do we want from them?

## Sources

Process the event description for context first, then run these lookups from `SKILL.md` Step 3:

- Company
- Carryover, from the attendee search. Skip it if this is first contact.
- Commitments, when carryover found something
- Related conversations, focused on who brought them in and why
- Attendees
- Why the meeting exists
- Linear project, only when the event description or the history names one
- Linked docs, merged with pre-reads from the invite and thread

## Brief block

Sections in this order: Goal, Company, Who, Last time, Know, Ask, Open. **Who** lists their people first, 4 at most.

```markdown
#### 10:00–11:00 AM · [Acme | Intro](htmlLink)
*External · organizer: Lindsey Park · with Lindsey Park (Acme), Sam Lee*

**Goal:** decide whether Acme earns a real pilot.
**Company:** [Acme](https://acme.example) builds hosted search for product catalogs. Evaluating: Sam brought them in Nov 3 as a buy option for ranking.
**Who:** Lindsey Park [(search)](url), AE at Acme · Sam Lee, who brought them in

**Know**
- This is the demo you committed to on Oct 5

**Ask**
- What did a customer ship on Acme without a search team, and who maintains it?

**Open:** [Nov 3 notes](granola-url)
```

- **Company** is one line per company: what they do, then the relationship stage and why it matters now. Link their homepage.
- When nothing ties them to current work, say so in Company. It's a fair reason to keep the meeting short.

## Standalone prep

Every section, including the outcome draft, with a `Company:` line at the top of Context. Add the Agenda when the user is the organizer.
