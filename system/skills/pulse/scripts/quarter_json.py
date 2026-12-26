#!/usr/bin/env python3
"""Writes the current quarter from plan/quarter.md, and the year's theme from plan/year.md, to
~/.config/talos/quarterly-focus.json.

Usage: python3 .claude/skills/pulse/scripts/quarter_json.py [--source plan/quarter.md] [--year plan/year.md] [--out PATH] [--tz ZONE]

year.md: the first `Theme: <title>` line is the theme. The paragraphs under `## What it feels like`
(up to the next `##` heading) are its summary. Everything else in year.md is ignored.

quarter.md: the newest quarter (first `## Qn (Mon D – Mon D, YYYY)` heading) counts as current. Each `###`
heading is a goal; ` (personal)` after the title marks a personal goal (no score, no stall alerts).
`### Not Right Now` lists parked ideas. Progress lives in pulse.json, not here. A goal's target date is
its optional `**Target**: YYYY-MM-DD` line, otherwise the last day of the quarter. Links can be plain
markdown `[Name](https://...)` or wikilinks `[[note|Name]]`. See system/docs/FORMATS.md.

The output follows the contract in contracts/quarterly-focus.schema.json. The parser is strict:
anything in a `**Projects**:` block it doesn't recognize is a problem. Problems print one per line
and exit 1, and the last good JSON stays in place.

This file is a template in system/skills/pulse/scripts/; /setup installs a copy to .claude/skills/pulse/scripts/ for you to adapt.
"""
import argparse
import json
import os
import re
import subprocess
import sys
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

REPO = Path(__file__).resolve().parents[4]  # the Talos repo, from system/skills/pulse/scripts/ or .claude/skills/pulse/scripts/
SOURCE = REPO / "plan/quarter.md"
YEAR = REPO / "plan/year.md"
OUTPUT = Path.home() / ".config/talos/quarterly-focus.json"
VALIDATOR = REPO / "scripts/validate-data.mjs"
VERSION = 1

QUARTER = re.compile(r"^## (Q\d) \((\w+ \d+) – (\w+ \d+), (\d{4})\)$", re.M)
THEME = re.compile(r"^Theme:\s*(.+?)\s*$", re.M)
PERSONAL = re.compile(r"\s*\(personal\)\s*$", re.I)
WIKILINK = re.compile(r"\[\[([^\]|]+)(?:\|([^\]]+))?\]\]")
WEBLINK = re.compile(r"\[([^\]]+)\]\((https?://[^)]+)\)")
CHECKBOX = re.compile(r"^- \[( |x)\] (.+)$")
LABEL = re.compile(r"^\*\*(\w+)\*\*:\s*(.*)$")
PROJECT = re.compile(r"^- (?!\[[ x]\] )(.+?)(?:\s+·\s+Owner:\s*(.+))?$")
REF = re.compile(r"^\s+- (\w+):\s*(.*)$")
REF_KINDS = ("Success", "Linear", "Slack", "Docs")
LINEAR_ID = re.compile(r"linear\.app/[\w-]+/project/([\w-]+)")
SLACK_CHANNEL = re.compile(r"#([\w-]+)")
SLITE_ID = re.compile(r"slite\.com/(?:app/docs|api/s)/([\w-]+)")


def slug(text):
    """A stable kebab id: "Ship the Beta" -> "ship-the-beta"."""
    return re.sub(r"[^a-z0-9]+", "-", re.sub(r"['’]", "", text.lower())).strip("-")


def new_project(name, owner):
    """`- Label · Owner: Sam` (or `- [[note|Label]] · Owner: Sam`), with indented `- Success:`, `- Linear:`, `- Slack:` and `- Docs:` lines under it."""
    link = WIKILINK.fullmatch(name.strip())
    owner = owner.strip() if owner else None
    label = (link.group(2) or link.group(1)) if link else name.strip()
    return {
        "id": slug(label),
        "label": label,
        "target": link.group(1) if link else None,
        "owner": None if owner in (None, "", "TBD") else owner,
        "linear": [],
        "linear_links": [],
        "slack": [],
        "docs": [],
        "slite": [],
        "success": None,
    }


def add_refs(project, kind, value, problem):
    """Adds one sub-bullet's refs to the project, reporting anything it can't read."""
    where = f"{project['label']}: {kind}"
    if kind == "Success":
        if not value.strip():
            problem(f"{where} is empty")
        project["success"] = value.strip() or None
    elif kind == "Docs":
        links = WEBLINK.findall(value)
        notes = WIKILINK.findall(value)
        if not links and not notes:
            problem(f"{where} has no [Name](url) or [[note]] links")
        project["docs"] += [{"label": l, "url": u} for l, u in links]
        project["docs"] += [{"label": l or t, "target": t} for t, l in notes]
        project["slite"] += SLITE_ID.findall(value)
    elif kind == "Linear":
        links = WEBLINK.findall(value)
        slugs = [LINEAR_ID.search(u) for _, u in links]
        if not links or not all(slugs):
            problem(f"{where} needs [Name](https://linear.app/<workspace>/project/<slug>) links")
        project["linear_links"] += [{"label": l, "url": u} for l, u in links]
        project["linear"] += [s.group(1) for s in slugs if s]
    elif kind == "Slack":
        channels = SLACK_CHANNEL.findall(value)
        if not channels:
            problem(f"{where} has no `#channel`")
        project["slack"] += channels


def iso_date(month_day, year):
    return datetime.strptime(f"{month_day} {year}", "%b %d %Y").date().isoformat()


def links(value):
    """Docs from both link styles: a web link's target is its URL, a wikilink's is the note."""
    return [{"label": l, "target": u} for l, u in WEBLINK.findall(value)] + [{"label": l or t, "target": t} for t, l in WIKILINK.findall(value)]


def parse_goal(heading, body, quarter_end, problem):
    personal = bool(PERSONAL.search(heading))
    heading = PERSONAL.sub("", heading).strip()
    link = WIKILINK.search(heading)
    title = (link.group(2) or link.group(1)) if link else heading
    goal = {
        "id": slug(title),
        "title": title,
        "personal": personal,
        "vto_project": link.group(1).split("#")[-1] if link else None,
        "summary": "",
        "target_date": quarter_end,
        "projects": [],
        "docs": [],
        "todoist": [],
        "success": [],
    }
    summary, in_projects = [], False
    for raw in body.splitlines():
        line = raw.strip()
        label = LABEL.match(line)
        box = CHECKBOX.match(line)
        if label:
            in_projects = label.group(1) == "Projects"
        if in_projects and not label:
            if not line:
                continue
            if (ref := REF.match(raw)) and raw[0].isspace():
                if ref.group(1) not in REF_KINDS:
                    problem(f"{title}: unknown sub-bullet `- {ref.group(1)}:` (use {', '.join(REF_KINDS)})")
                elif not goal["projects"]:
                    problem(f"{title}: `- {ref.group(1)}:` comes before any project")
                else:
                    add_refs(goal["projects"][-1], ref.group(1), ref.group(2), problem)
            elif (project := PROJECT.match(raw)) and project.group(2):
                goal["projects"].append(new_project(project.group(1), project.group(2)))
            elif project:
                problem(f"{title}: project `{project.group(1)}` has no `· Owner: Name` (use TBD when unknown)")
            else:
                problem(f"{title}: can't read `{line}` in Projects")
            continue
        if box:
            goal["success"].append({"text": box.group(2), "done": box.group(1) == "x"})
        elif label and label.group(1) == "Docs":
            goal["docs"] = links(label.group(2))
        elif label and label.group(1) == "Todoist":
            goal["todoist"] = [{"label": l, "url": u} for l, u in WEBLINK.findall(label.group(2))]
        elif label and label.group(1) == "Target":
            goal["target_date"] = label.group(2)
        elif line and not label:
            summary.append(line)
    goal["summary"] = " ".join(summary)
    return goal


def parse_year(text):
    """(theme title, summary or None) from year.md."""
    theme = THEME.search(text)
    if not theme:
        raise ValueError("year.md has no `Theme: <title>` line")
    m = re.search(r"^## What it feels like\s*$", text, re.M | re.I)
    if not m:
        return theme.group(1), None
    rest = text[m.end():]
    intro = rest[: n.start()] if (n := re.search(r"^#{1,2} ", rest, re.M)) else rest
    paragraphs = [p.strip() for p in intro.split("\n\n") if p.strip() and not p.lstrip().startswith("#")]
    summary = "\n\n".join(re.sub(r"(\*\*|__|(?<!\w)_|_(?!\w))", "", p) for p in paragraphs)
    return theme.group(1), summary or None


def parse_year_goals(text):
    """Parse optional yearly goals from year.md's `## Goals` section."""
    m = re.search(r"^## Goals\s*$", text, re.M | re.I)
    if not m:
        return []
    rest = text[m.end():]
    section = rest[: n.start()] if (n := re.search(r"^#{1,2} ", rest, re.M)) else rest
    goals = []
    blocks = re.split(r"^### (.+)$", section, flags=re.M)
    for heading, body in zip(blocks[1::2], blocks[2::2]):
        title = heading.strip()
        if not title:
            continue
        success = None
        done = False
        for raw in body.splitlines():
            line = raw.strip()
            if (sm := re.match(r"^(?:\*\*)?Success(?:\*\*)?:\s*(.+)$", line, re.I)):
                success = sm.group(1).strip()
            elif (bm := CHECKBOX.match(line)):
                done = bm.group(1) == "x"
                if not success:
                    success = bm.group(2).strip()
        goals.append({"id": slug(title), "title": title, "success": success, "done": done})
    if goals:
        return goals
    # Also support plain checkbox lists under `## Goals` when no `###` headings are used.
    for raw in section.splitlines():
        if (bm := CHECKBOX.match(raw.strip())):
            title = bm.group(2).strip()
            goals.append({"id": slug(title), "title": title, "success": None, "done": bm.group(1) == "x"})
    return goals


def parse(text, year_text, tz="UTC", source=SOURCE):
    """Returns (data, problems)."""
    problems = []
    quarter = QUARTER.search(text)
    if not quarter:
        raise ValueError("quarter.md has no `## Qn (Mon D – Mon D, YYYY)` heading")
    theme_title, theme_summary = parse_year(year_text)
    year_goals = parse_year_goals(year_text)
    name, start, end, year = quarter.groups()
    quarter_end = iso_date(end, year)

    rest = text[quarter.end():]
    section = rest[: m.start()] if (m := re.search(r"^#{1,2} ", rest, re.M)) else rest
    blocks = re.split(r"^### (.+)$", section, flags=re.M)

    goals, not_right_now = [], []
    for heading, body in zip(blocks[1::2], blocks[2::2]):
        if heading.strip() == "Not Right Now":
            not_right_now = [b.group(2) for b in map(CHECKBOX.match, body.splitlines()) if b]
        else:  # "Other Projects" parses like a goal; the pulse tracks it lightly (no score, verdict or attention)
            goals.append(parse_goal(heading.strip(), body, quarter_end, problems.append))

    seen = set()
    for item in goals + [p for g in goals for p in g["projects"]]:
        if item["id"] in seen:
            problems.append(f"duplicate id `{item['id']}`: rename a goal or project so names are unique")
        seen.add(item["id"])

    out = {
        "version": VERSION,
        "generated_at": datetime.now(ZoneInfo(tz)).isoformat(timespec="seconds"),
        "source": str(source),
        "theme": {"title": theme_title, "note": "year.md", "summary": theme_summary},
        "quarter": {
            "name": f"{name} {year}",
            "start_date": iso_date(start, year),
            "end_date": quarter_end,
        },
        "goals": goals,
        "not_right_now": not_right_now,
    }
    if year_goals:
        out["yearGoals"] = year_goals
    return out, problems


def fail(problems, output):
    for p in problems:
        print(f"quarter.md: {p}", file=sys.stderr)
    print(f"Not written; {output} keeps the last good version.", file=sys.stderr)
    sys.exit(1)


def main():
    ap = argparse.ArgumentParser(description="plan/quarter.md + plan/year.md -> quarterly-focus.json")
    ap.add_argument("--source", default=str(SOURCE), help="quarter.md")
    ap.add_argument("--year", default=str(YEAR), help="year.md")
    ap.add_argument("--out", default=str(OUTPUT))
    ap.add_argument("--tz", default="UTC", help="IANA time zone for generated_at")
    args = ap.parse_args()
    source, output = Path(args.source), Path(args.out)
    try:
        data, problems = parse(source.read_text(), Path(args.year).read_text(), args.tz, source)
    except (ValueError, OSError) as e:
        fail([str(e)], output)
    if problems:
        fail(problems, output)
    output.parent.mkdir(parents=True, exist_ok=True)
    tmp = output.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")
    if VALIDATOR.exists():
        check = subprocess.run(["node", str(VALIDATOR), "quarterly-focus", "--file", str(tmp)], capture_output=True, text=True)
        if check.returncode != 0:
            tmp.unlink()
            fail((check.stdout + check.stderr).strip().splitlines(), output)
    else:
        print(f"warning: {VALIDATOR} not found; wrote without contract validation", file=sys.stderr)
    os.replace(tmp, output)
    print(output)


if __name__ == "__main__":
    main()
