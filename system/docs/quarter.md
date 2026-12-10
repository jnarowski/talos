<!--
Example quarter.md for the same made-up person as year.md. Your copy lives at plan/quarter.md.

How the parser reads it (python3 .claude/skills/pulse/scripts/quarter_json.py; full rules in system/docs/FORMATS.md):
  - "## Qn (Mon D – Mon D, YYYY)" starts a quarter: en dash, three-letter months.
    The FIRST such heading is the current quarter. Older quarters stay below it as history.
  - Each "###" inside the quarter is a goal. At most 3 goals. Its id is the kebab slug of the
    title, so renaming a goal resets its history. Name the matching Todoist section (in your
    Quarterly Focus project) exactly the same: /pulse reads that section automatically.
  - Add " (personal)" to a goal title for a personal goal: no score, no stall alerts.
  - Under a goal: a sentence or two of free text (the goal's summary), "- [ ]" success checkboxes,
    and the labels **Target**:, **Docs**:, **Todoist**: (other Todoist projects for this goal,
    optional) and **Projects**:.
  - **Projects**: is strict. Every line is either a project bullet
        - Name · Owner: Someone          (middle dot; "TBD" when nobody owns it yet)
    or an indented sub-bullet: Success:, Linear:, Slack: (backticked channels) or Docs:.
    Anything else fails the parse, and the last good JSON stays in place.
  - "### Not Right Now" lists what you've decided not to do this quarter.
Keep annotations like this one above the first "## Q" heading: inside a quarter, a comment
would become a goal's summary or break the Projects block.
-->

# Quarter

## Q1 (Jan 1 – Mar 31, 2027)

### Make search fast

Customers notice slow search more than anything else we ship. This quarter the new index goes live and ranking stops being a black box.

**Target**: 2027-03-31
**Docs**: [Search rewrite RFC](https://docs.example.com/search-rfc)

- [ ] p95 search latency under 200 ms for the ten largest customers
- [ ] Old index turned off

**Projects**:
- Indexing pipeline · Owner: Priya
  - Success: Every tenant served from the new index, with the old one turned off by Mar 15
  - Linear: [Indexing pipeline](https://linear.app/acme/project/indexing-pipeline-abc123)
  - Slack: `#search-indexing`
- Ranking v2 · Owner: Alex
  - Success: Ranking changes ship behind an experiment flag, with a dashboard that shows click-through per change
  - Linear: [Ranking v2](https://linear.app/acme/project/ranking-v2-def456)
  - Docs: [Ranking metrics](https://docs.example.com/ranking-metrics)
- Search load tests · Owner: TBD
  - Success: A nightly load test fails the build when p95 regresses by more than 10%

### Lead a project end to end

The first quarter of leading something bigger than my own tickets.


- [ ] Ranking v2 proposal approved by both teams
- [ ] Weekly written update, every week

**Projects**:
- Ranking v2 proposal · Owner: Alex
  - Success: Search and data teams sign off on scope, owners and dates by Jan 31
  - Slack: `#search-team`

### Get stronger (personal)

Running is the one thing that makes every other week better.


- [ ] Ran three times a week for 10 of 13 weeks
- [ ] Signed up for the fall half marathon

### Not Right Now

- [ ] Rewrite the admin dashboard
- [ ] Mobile search
- [ ] Conference talk
