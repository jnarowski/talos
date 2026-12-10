"""Writes the demo's fictional feed.json and meeting-prep.json for Alex (system/docs), dated 2027-02-18.

quarterly-focus.json comes from the real parser:
  python3 system/skills/pulse/scripts/quarter_json.py --source system/docs/quarter.md \
    --year system/docs/year.md --out demo/fixtures/quarterly-focus.json
Usage: python3 demo/fixtures/generate.py, then node scripts/validate-data.mjs <feed|meeting-prep> <file>.
"""
import hashlib, json, sys
from pathlib import Path

OUT = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).parent
L = "https://linear.app/acme/project/"
n = 0


def act(date, type_, project, text, title=None, who=None, health=None, theme=False, url=None):
    global n
    n += 1
    return {
        "id": hashlib.sha1(f"{n}{text}".encode()).hexdigest()[:12],
        "date": date, "type": type_, "projectId": project, "title": title, "who": who,
        "health": health, "theme": theme, "text": text,
        "url": url or f"https://example.com/item/{n}",
    }


def lin(name, slug, health, last, target, state="In Progress"):
    return {"name": name, "url": L + slug, "health": health, "lastUpdate": last, "targetDate": target, "state": state}


search = {
    "goalId": "make-search-fast", "title": "Make search fast", "personal": False, "progress": 45,
    "summary": "The new index serves 7 of 10 large tenants and p95 is down to 240 ms. Load tests still have no owner, so the regression guard is the open risk.",
    "projects": [
        {"projectId": "indexing-pipeline", "label": "Indexing pipeline", "url": L + "indexing-pipeline-abc123", "health": "onTrack", "lastUpdate": "2027-02-17", "progress": 75,
         "linear": [lin("Indexing pipeline", "indexing-pipeline-abc123", "onTrack", "2027-02-17", "2027-03-15")]},
        {"projectId": "ranking-v2", "label": "Ranking v2", "url": L + "ranking-v2-def456", "health": "atRisk", "lastUpdate": "2027-02-12", "progress": 50,
         "linear": [lin("Ranking v2", "ranking-v2-def456", "atRisk", "2027-02-12", "2027-03-28")]},
        {"projectId": "search-load-tests", "label": "Search load tests", "url": None, "health": "none", "lastUpdate": None, "progress": 10, "linear": []},
    ],
    "activity": [
        act("2027-02-17", "linear", "indexing-pipeline", "Seven of ten large tenants now read from the new index. p95 dropped from 410 ms to 240 ms. Backfill for the last three starts Monday.", title="Indexing pipeline", who="Priya", health="onTrack"),
        act("2027-02-16", "meeting", "ranking-v2", "Agreed to ship the first ranking change behind a flag next week, and to hold the second until the click-through dashboard exists.", title="Search sync", who="Alex"),
        act("2027-02-15", "slack", "indexing-pipeline", "Backfill for tenant 8 hit a mapping error. Priya has a fix in review.", title="#search-indexing", who="Priya"),
        act("2027-02-12", "linear", "ranking-v2", "Experiment flag is in. The dashboard slipped a week because the events table needs a new column.", title="Ranking v2", who="Alex", health="atRisk"),
        act("2027-02-10", "meeting", "search-load-tests", "Nobody picked up load tests at planning. Sam offered to help if it's scoped to one nightly job.", title="Eng planning", who="Sam"),
        act("2027-02-04", "linear", "indexing-pipeline", "Four tenants migrated with no customer-visible errors.", title="Indexing pipeline", who="Priya", health="onTrack"),
    ],
}

lead = {
    "goalId": "lead-a-project-end-to-end", "title": "Lead a project end to end", "personal": False, "progress": 50,
    "summary": "The Ranking v2 proposal is approved by both teams. Weekly updates went out 6 of 7 weeks; last week's was skipped.",
    "projects": [
        {"projectId": "ranking-v2-proposal", "label": "Ranking v2 proposal", "url": None, "health": "none", "lastUpdate": None, "progress": 75, "linear": []},
    ],
    "activity": [
        act("2027-02-14", "slack", "ranking-v2-proposal", "Data team signed off on owners and dates. Both teams have now approved the scope.", title="#search-team", who="Jordan", theme=True),
        act("2027-02-09", "meeting", "ranking-v2-proposal", "Walked the data team through the proposal. One open question: who owns the events schema.", title="Ranking v2 review", who="Alex"),
        act("2027-01-30", "slack", "ranking-v2-proposal", "Search team approved the proposal with one change to the rollout order.", title="#search-team", who="Mei"),
    ],
}

stronger = {
    "goalId": "get-stronger", "title": "Get stronger", "personal": True, "progress": None,
    "summary": "Three runs a week for 5 of the last 7 weeks. The half marathon sign-up is still open.",
    "projects": [],
    "activity": [
        act("2027-02-16", "journal", None, "Ran before work instead of after. The whole day felt quieter.", theme=True),
        act("2027-02-11", "note", None, "Missed two runs during the launch crunch. Moving long runs to Saturday morning."),
    ],
}

feed = {
    "version": 1, "date": "2027-02-18", "generatedAt": "2027-02-18T14:31:02Z", "theme": "One Thing Well",
    "themeMoments": [a for g in (search, lead, stronger) for a in g["activity"] if a["theme"]] + [
        act("2027-02-08", "meeting", None, "Said no to joining the billing rewrite. It was a good idea; it wasn't this quarter's.", title="1:1 with Sam", who="Alex", theme=True),
    ],
    "goals": [search, lead, stronger],
}

prep = {
    "date": "2027-02-18",
    "meetings": [
        {"seriesId": "series-1on1-priya", "title": "1:1 with Priya", "start": "2027-02-18T10:00:00-07:00", "tier": "one-on-one",
         "summary": "Indexing is ahead of plan. Make sure the last three backfills have what they need.",
         "sections": [
             {"heading": "Last time", "items": ["Priya wanted a second reviewer for the backfill scripts. You said you'd ask Sam. **DONE**"]},
             {"heading": "Know", "items": ["7 of 10 large tenants on the new index; p95 240 ms.", "Tenant 8 backfill hit a mapping error on Feb 15. Fix is in review."]},
             {"heading": "Ask", "items": ["Is Mar 15 still realistic for turning the old index off?", "Would she own load tests, or should it go to Sam?"]},
         ],
         "links": [{"label": "Indexing pipeline", "url": L + "indexing-pipeline-abc123"}]},
        {"seriesId": "series-search-sync", "title": "Search sync", "start": "2027-02-18T13:00:00-07:00", "tier": "recurring",
         "summary": "First ranking change goes behind the flag this week.",
         "sections": [
             {"heading": "Know", "items": ["Raise: Ranking v2 · at risk since Feb 12, dashboard slipped a week.", "Search load tests has no owner, 6 weeks in."]},
             {"heading": "Ask", "items": ["Who adds the events column, and by when?"]},
         ],
         "links": [{"label": "Ranking v2", "url": L + "ranking-v2-def456"}]},
        {"title": "Intro: Northwind Analytics", "start": "2027-02-18T15:30:00-07:00", "tier": "external",
         "summary": "A vendor pitching hosted relevance tuning. Decide whether it's worth a pilot this quarter or a Not Right Now.",
         "sections": [
             {"heading": "Know", "items": ["Series A, about 40 people, sells mostly to e-commerce.", "Ranking v2 already covers click-through measurement."]},
             {"heading": "Ask", "items": ["What would a two-week pilot need from us?"]},
         ],
         "links": []},
    ],
}

(OUT / "feed.json").write_text(json.dumps(feed, indent=2) + "\n")
(OUT / "meeting-prep.json").write_text(json.dumps(prep, indent=2) + "\n")
