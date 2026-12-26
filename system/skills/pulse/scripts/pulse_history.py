"""The pulse's history: one append-only JSONL file, plan/history.jsonl, plus 7 days of local backups.

Each line is one record:
  {"kind": "run", "date", "sourceIssues"}                                       one per day (the scheduled-task watchdog)
  {"kind": "goal", "date", "goalId", "status", "progress"}                     one per goal per day
  {"kind": "project", "date", "goalId", "projectId", "status", "progress",
   "health", "summary", "issues": {slug: done}}                                  one per project per day
  {"kind": "evidence", "id", "date", "goalId", "projectId", "source", "title",
   "who", "health", "theme", "text", "url"}                                      once, the first day it's seen

`pulse_json.py` is the only writer. Rerunning a day replaces that day's run, goal and project lines; evidence
is deduped by id. Before each write the current file is copied to ~/.config/talos/history-backups/ (kept 7 days),
and a write that would lose evidence lines is refused.

Read it with the query command rather than opening the file:
  python3 .claude/skills/pulse/scripts/pulse_history.py [--history PATH] [--tz ZONE] query [--kind evidence] [--project ID] [--goal ID] [--since D] [--until D] [--theme]
Add old daily pulse.json snapshots (YYYY-MM-DD.json), oldest first:
  python3 .claude/skills/pulse/scripts/pulse_history.py [--history PATH] [--tz ZONE] migrate <dir>
"""
import argparse
import hashlib
import json
import os
import re
import shutil
import sys
from datetime import date, datetime, timedelta
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from zoneinfo import ZoneInfo

HISTORY = Path(__file__).resolve().parents[4] / "plan/history.jsonl"  # repo root, from system/skills/pulse/scripts/ or .claude/skills/pulse/scripts/
BACKUPS = Path.home() / ".config/talos/history-backups"
BACKUP_DAYS = 7


SLACK = re.compile(r"/archives/(\w+)/p(\d+)")
THREAD = re.compile(r"[?&]thread_ts=([\d.]+)")


def source_key(e):
    """Where an item came from. A Slack item is its conversation: channel plus thread (a reply resolves to the thread's
    first message), whatever the link's query string or the day it was dated. An Obsidian link keeps its canonical
    vault and file query parameters so distinct notes on the same date stay distinct. Any other link drops its query
    string and keeps the date, since a Linear project page can carry different events on different days."""
    url = e.get("url")
    if not url:
        return f"{e['source']}\n{e['date']}\n{e['text']}"
    if (m := SLACK.search(url)):
        thread = THREAD.search(url)
        return f"slack\n{m.group(1)}\n{thread.group(1) if thread else m.group(2)[:-6] + '.' + m.group(2)[-6:]}"
    if url.lower().startswith("obsidian://"):
        qs = parse_qs(urlsplit(url).query, keep_blank_values=False)
        vault = (qs.get("vault") or [""])[0]
        file_ = (qs.get("file") or qs.get("path") or [""])[0]
        if vault or file_:
            return f"{e['source']}\nobsidian\n{vault}\n{file_}\n{e['date']}"
    return f"{e['source']}\n{url.split('?')[0]}\n{e['date']}"


def evidence_id(e):
    """Keyed on where it came from, not its wording, so a reworded item from a later run keeps its id.
    scripts/build-feed.mjs computes the same id for the feed's read state."""
    return hashlib.sha1(source_key(e).encode()).hexdigest()[:12]


def dedup_id(item):
    """Legacy Obsidian IDs dropped the note path. Compare by the current URL identity without rewriting history."""
    if item.get("id") and not (item.get("url") or "").lower().startswith("obsidian://"):
        return item["id"]
    return evidence_id(item)


def read(path=HISTORY):
    """Records one at a time, so callers never hold the whole file."""
    if not path.exists():
        return
    with path.open() as f:
        for line in f:
            if line.strip():
                yield json.loads(line)


def records(pulse):
    """The run, goal, project and evidence lines for one day's pulse."""
    day = pulse["date"]
    yield {"kind": "run", "date": day, "sourceIssues": pulse.get("sourceIssues", [])}
    for g in pulse["goals"]:
        yield {"kind": "goal", "date": day, "goalId": g["goalId"], "status": g["status"], "progress": g["progress"]}
        for t in g.get("todoist") or []:
            item = {"date": t["date"], "source": "todoist", "text": t["text"], "url": t.get("url")}
            yield {
                "kind": "evidence", "id": evidence_id(item), "date": t["date"], "goalId": g["goalId"], "projectId": None,
                "source": "todoist", "title": t.get("title"), "who": None, "health": None,
                "theme": False, "text": t["text"], "url": t.get("url"),
            }
        for p in g["projects"]:
            yield {
                "kind": "project", "date": day, "goalId": g["goalId"], "projectId": p["projectId"],
                "status": p["status"], "progress": p["progress"], "health": (p.get("lastUpdate") or {}).get("health"),
                "summary": p["summary"],
                "issues": {l["slug"]: l["issues"]["done"] for l in p.get("linear") or [] if l.get("issues")},
            }
            for e in p.get("evidence") or []:
                if e["source"] == "jp":
                    continue  # a steer isn't evidence
                yield {"kind": "evidence", "id": evidence_id(e), "date": e["date"], "goalId": g["goalId"], "projectId": p["projectId"],
                       "source": e["source"], "title": e.get("title"), "who": e.get("who"), "health": e.get("health"),
                       "theme": bool(e.get("theme")), "text": e["text"], "url": e.get("url")}


def backup(path, backups, now):
    """Copy the file aside, then drop backups older than BACKUP_DAYS."""
    if not path.exists():
        return
    backups.mkdir(parents=True, exist_ok=True)
    shutil.copy2(path, backups / f"history-{now:%Y-%m-%dT%H%M%S}.jsonl")
    cutoff = now - timedelta(days=BACKUP_DAYS)
    for f in backups.glob("history-*.jsonl"):
        if datetime.fromtimestamp(f.stat().st_mtime, now.tzinfo) < cutoff:
            f.unlink()


def write(pulse, path=HISTORY, backups=BACKUPS, now=None, tz="UTC"):
    """Add one day's pulse. Returns (new evidence lines, problem or None); on a problem nothing is written."""
    now = now or datetime.now(ZoneInfo(tz))
    day = pulse["date"]
    # Counted from the raw lines, independently of read(), so a bug that loses records can't hide from the guard.
    old_evidence = 0
    if path.exists():
        with path.open() as f:
            old_evidence = sum('"kind": "evidence"' in line for line in f)
    kept, seen = [], set()
    for r in read(path):
        if r["kind"] == "evidence":
            seen.add((r.get("goalId"), dedup_id(r)))
        elif r["date"] == day:
            continue  # a rerun replaces the day's status lines
        kept.append(r)
    added = []
    for r in records(pulse):
        if r["kind"] == "evidence":
            key = (r.get("goalId"), r["id"])
            if key in seen:
                continue
            seen.add(key)
        added.append(r)
    lines = kept + added
    if sum(r["kind"] == "evidence" for r in lines) < old_evidence:
        return 0, f"history.jsonl: refusing a write that would drop evidence ({old_evidence} lines before)"
    lines.sort(key=lambda r: (r["date"], ["run", "goal", "project", "evidence"].index(r["kind"])))
    backup(path, backups, now)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in lines))
    os.replace(tmp, path)
    return sum(r["kind"] == "evidence" for r in added), None


def baseline(today, days, path=HISTORY):
    """The newest day at least `days` before `today`, shaped like a pulse (goals with projects) for the trend, or None."""
    cutoff = (date.fromisoformat(today) - timedelta(days=days)).isoformat()
    best = max((r["date"] for r in read(path) if r["kind"] == "goal" and r["date"] <= cutoff), default=None)
    if not best:
        return None
    goals = {}
    for r in read(path):
        if r["date"] != best:
            continue
        if r["kind"] == "goal":
            goals.setdefault(r["goalId"], {"projects": []}).update(goalId=r["goalId"], status=r["status"])
        elif r["kind"] == "project":
            linear = [{"slug": s, "issues": {"done": n}} for s, n in r["issues"].items()]
            goals.setdefault(r["goalId"], {"goalId": r["goalId"], "projects": []})["projects"].append(
                {"projectId": r["projectId"], "status": r["status"], "progress": r["progress"], "linear": linear})
    return {"date": best, "goals": list(goals.values())}


def query(path=HISTORY, kind=None, project=None, goal=None, since=None, until=None, theme=False):
    for r in read(path):
        if (kind and r["kind"] != kind) or (project and r.get("projectId") != project) or (goal and r.get("goalId") != goal):
            continue
        if (since and r["date"] < since) or (until and r["date"] > until) or (theme and not r.get("theme")):
            continue
        yield r


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--history", default=str(HISTORY))
    ap.add_argument("--tz", default="UTC", help="IANA time zone for backup timestamps")
    sub = ap.add_subparsers(dest="cmd", required=True)
    q = sub.add_parser("query", help="print matching lines")
    q.add_argument("--kind", choices=["run", "goal", "project", "evidence"])
    q.add_argument("--project")
    q.add_argument("--goal")
    q.add_argument("--since")
    q.add_argument("--until")
    q.add_argument("--theme", action="store_true", help="evidence marked as a theme moment")
    m = sub.add_parser("migrate", help="add old daily pulse.json snapshots, oldest first")
    m.add_argument("snapshots")
    args = ap.parse_args()
    if args.cmd == "query":
        for r in query(Path(args.history), kind=args.kind, project=args.project, goal=args.goal, since=args.since, until=args.until, theme=args.theme):
            print(json.dumps(r, ensure_ascii=False))
    else:
        for f in sorted(Path(args.snapshots).expanduser().glob("????-??-??.json")):
            added, problem = write(json.loads(f.read_text()), Path(args.history), tz=args.tz)
            print(problem or f"{f.stem}: +{added} evidence")
            if problem:
                sys.exit(1)


if __name__ == "__main__":
    main()
