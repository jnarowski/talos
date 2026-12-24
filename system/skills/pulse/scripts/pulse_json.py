#!/usr/bin/python3
"""Builds ~/.config/talos/pulse.json from the per-project facts /pulse gathered.

The model judges each project (status, one-liner, evidence) and lists the attention candidates.
Everything that's arithmetic or ordering happens here, so it's the same on every run: quarter
elapsed, goal status, deterministic milestone counts (from success criteria), deterministic
Linear issue progress (AI-estimated "steps" percentages are retired), weekly effort counts across
the quarter, counts, personal goals' nulls, attention order and overflow, task order, the
evidence window, and each project's trend against last week. Personal goals are the ones
quarterly-focus.json marks `"personal": true`. `steer` is always null here (the field is kept
for the contract). The result is checked against the contract (scripts/validate-data.mjs,
contracts/pulse.schema.json) before it replaces pulse.json. Each run also adds the day to
plan/history.jsonl (see pulse_history.py); its newest day at least 7 days old is "last week" for
the trend. Then scripts/build-feed.mjs rebuilds feed.json.

Usage: python3 .claude/skills/pulse/scripts/pulse_json.py --facts <facts.json> --tz <IANA zone>
         [--history <history.jsonl>] [--focus <path>] [--out <path>] [--feed <path>]
Prints the path written, or one line per problem and exits 1 (pulse.json is left untouched).

Facts file shape:
{
  "date": "YYYY-MM-DD",
  "sourceIssues": ["..."],
  "attention": [{"kind": "checkpoint|waiting|stalled|overdue|slow|success|owner",
                 "goalId": "..." | null, "projectId": "..." | null, "text": "...", "url": "..." | null}],
  "goals": {"<goalId>": {"verdict": "two sentences" (work goals only),
                         "todoist": [{"date", "text", "url"}],
                         "tasks": [{"text", "due", "overdue", "url"}]}},
  "projects": {"<projectId>": {"status", "stallReason", "summary", "linear", "lastUpdate",
                               "owner", "url", "evidence"}}
}
"""
import argparse
import json
import os
import subprocess
import sys
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import pulse_history

CONFIG = Path.home() / ".config/talos"
REPO = Path(__file__).resolve().parents[4]  # the Talos repo, from system/skills/pulse/scripts/ or .claude/skills/pulse/scripts/
VALIDATOR = REPO / "scripts/validate-data.mjs"
FEED_BUILDER = REPO / "scripts/build-feed.mjs"
OTHER_GOAL = "other-projects"  # tracked, not prioritized: status and evidence, no score, verdict or attention
NOTE_ATTENTION = 5
WINDOW_DAYS = 14  # evidence window, ending on the pulse date
TREND_DAYS = 7  # "last week" is the newest day in history.jsonl at least this old
HEALTH_RANK = {"stalled": 1, "slow": 2, "moving": 3}  # quiet and paused say nothing about direction
STATUS_RANK = {"stalled": 4, "slow": 3, "moving": 2, "quiet": 1, "paused": 1}
KIND_ORDER = ["checkpoint", "waiting", "stalled", "overdue", "slow", "success", "owner"]
REQUIRED_PROJECT_FIELDS = ["status", "stallReason", "summary", "linear", "lastUpdate", "owner", "url", "evidence"]


def monday_of(d):
    """Monday (YYYY-MM-DD) of the week containing date `d`."""
    return (d - timedelta(days=d.weekday())).isoformat()


def effort_by_week(goal_id, quarter, today, items, history_records=None):
    """Deterministic weekly effort counts across the quarter (Monday buckets, oldest first)."""
    q_start = date.fromisoformat(quarter["start_date"])
    q_end = min(today, date.fromisoformat(quarter["end_date"]))
    if q_end < q_start:
        return []
    start_str, end_str = q_start.isoformat(), q_end.isoformat()
    seen = set()
    buckets = {}
    all_items = list(items)
    if history_records:
        all_items.extend(r for r in history_records if r.get("kind") == "evidence" and r.get("goalId") == goal_id)
    for item in all_items:
        d = item.get("date")
        if not d or d < start_str or d > end_str:
            continue
        source = item.get("source") or "note"
        if source == "jp":
            continue
        key = item.get("id") or pulse_history.evidence_id({**item, "source": source})
        if key in seen:
            continue
        seen.add(key)
        wk = monday_of(date.fromisoformat(d))
        entry = buckets.setdefault(wk, {"count": 0, "bySource": {}})
        entry["count"] += 1
        entry["bySource"][source] = entry["bySource"].get(source, 0) + 1
    if not buckets:
        return []
    out = []
    cur = date.fromisoformat(monday_of(q_start))
    last = date.fromisoformat(monday_of(q_end))
    while cur <= last:
        wk = cur.isoformat()
        b = buckets.get(wk)
        out.append({"week": wk, "count": b["count"], "bySource": b["bySource"]} if b else {"week": wk, "count": 0})
        cur += timedelta(days=7)
    return out


def deterministic_progress(pf):
    """Keep only deterministic Linear issue progress; retire AI-estimated 'steps' percentages."""
    basis = pf.get("progressBasis")
    if basis == "linear":
        linear = pf.get("linear") or []
        counted = [l["issues"] for l in linear if l.get("issues") and l["issues"].get("total", 0) > 0]
        if counted:
            done = sum(i["done"] for i in counted)
            total = sum(i["total"] for i in counted)
            return round(100 * done / total), "linear", pf.get("progressReason")
        if isinstance(pf.get("progress"), int):
            return pf["progress"], "linear", pf.get("progressReason")
    return None, None, None


def quarter_elapsed(quarter, today):
    """Same formula as the Talos widget: whole days since the start over total days, inclusive, rounded."""
    start, end = date.fromisoformat(quarter["start_date"]), date.fromisoformat(quarter["end_date"])
    total = (end - start).days + 1
    return max(0, min(100, round(100 * (today - start).days / total)))


def goal_status(projects):
    statuses = [p["status"] for p in projects if p["status"]]
    if not statuses:
        return None
    worst = max(statuses, key=STATUS_RANK.get)
    return "quiet" if worst == "paused" else worst


def task_order(task):
    return (not task["overdue"], task["due"] is None, task["due"] or "")


def in_window(item, today):
    """Linear status updates count at any age; everything else only inside the window."""
    if item["source"] == "linear":
        return True
    return item["date"] >= (today - timedelta(days=WINDOW_DAYS - 1)).isoformat()


def issues_done(row):
    return {l["slug"]: l["issues"]["done"] for l in row.get("linear") or [] if l.get("issues")}


def trend(row, before, since):
    """Direction against last week's row: a status change, else a progress change, else issues closed."""
    old, new = HEALTH_RANK.get(before.get("status")), HEALTH_RANK.get(row["status"])
    if old and new and old != new:
        return {"direction": "up" if new > old else "down", "change": f"{before['status']} → {row['status']}", "since": since}
    if before.get("progress") is not None and row["progress"] is not None and before["progress"] != row["progress"]:
        up = row["progress"] > before["progress"]
        return {"direction": "up" if up else "down", "change": f"progress {before['progress']} → {row['progress']}", "since": since}
    then, now = issues_done(before), issues_done(row)
    closed = sum(now[s] - then[s] for s in now.keys() & then.keys())
    if closed > 0:
        return {"direction": "up", "change": f"+{closed} issues closed", "since": since}
    return {"direction": "same", "change": None, "since": since}


def build(focus, facts, now, baseline=None, history_records=None):
    problems = []
    today = date.fromisoformat(facts["date"])
    since = baseline["date"] if baseline else None
    before_goals = {g["goalId"]: g for g in (baseline or {}).get("goals", [])}
    before_projects = {p["projectId"]: p for g in before_goals.values() for p in g.get("projects", [])}
    project_goal = {p["id"]: g["id"] for g in focus["goals"] for p in g["projects"]}
    known_goals = {g["id"] for g in focus["goals"]}

    for pid in facts.get("projects", {}):
        if pid not in project_goal:
            problems.append(f"facts: project {pid} is not in quarterly-focus.json")
    for gid in facts.get("goals", {}):
        if gid not in known_goals:
            problems.append(f"facts: goal {gid} is not in quarterly-focus.json")

    goals = []
    for g in focus["goals"]:
        personal = bool(g.get("personal"))
        other = g["id"] == OTHER_GOAL
        gfacts = facts.get("goals", {}).get(g["id"], {})
        projects = []
        goal_effort_items = [
            {"date": t["date"], "source": "todoist", "text": t["text"], "url": t.get("url")}
            for t in gfacts.get("todoist", [])
        ]
        for p in g["projects"]:
            pf = facts.get("projects", {}).get(p["id"])
            if pf is None:
                problems.append(f"facts: no entry for project {p['id']} ({p['label']})")
                continue
            missing = [k for k in REQUIRED_PROJECT_FIELDS if k not in pf]
            if missing:
                problems.append(f"facts: project {p['id']} is missing {', '.join(missing)}")
                continue
            prog, basis, reason = deterministic_progress(pf)
            row = {
                "projectId": p["id"],
                **{k: pf[k] for k in REQUIRED_PROJECT_FIELDS},
                "progress": prog,
                "progressBasis": basis,
                "progressReason": reason,
            }
            row["steer"] = None
            evidence = [e for e in pf["evidence"] if e["source"] != "jp"]
            goal_effort_items.extend(evidence)
            row["evidence"] = sorted((e for e in evidence if in_window(e, today)), key=lambda e: e["date"], reverse=True)
            if personal:
                row.update(status=None, stallReason=None, lastUpdate=None, progress=None, progressBasis=None, progressReason=None)
            if other:
                row.update(progress=None, progressBasis=None, progressReason=None)
            before = before_projects.get(p["id"])
            row["trend"] = trend(row, before, since) if before and not personal else None
            projects.append(row)

        verdict = None if personal or other else gfacts.get("verdict")
        if not (personal or other) and not verdict:
            problems.append(f"facts: goal {g['id']} has no verdict")
        last = before_goals.get(g["id"])

        scored = [p["progress"] for p in projects if p["progress"] is not None]
        counts = {k: sum(p["status"] == k for p in projects) for k in ("moving", "slow", "stalled", "quiet")}
        counts["quiet"] += sum(p["status"] == "paused" for p in projects)
        milestones = None if personal or other else {"done": sum(s["done"] for s in g["success"]), "total": len(g["success"])}
        effort = gfacts.get("effortByWeek")
        if effort is None:
            effort = effort_by_week(g["id"], focus["quarter"], today, goal_effort_items, history_records)
        goal_obj = {
            "goalId": g["id"],
            "personal": personal,
            "verdict": verdict,
            "lastWeek": {"date": since, "status": last.get("status")} if last and not personal else None,
            "status": None if personal else goal_status(projects),
            "progress": None if personal or other or not scored else round(sum(scored) / len(scored)),
            "successMet": milestones,
            "milestones": milestones,
            "counts": None if personal else counts,
            "todoist": gfacts.get("todoist", []),
            "tasks": sorted(gfacts.get("tasks", []), key=task_order)[:3],
            "projects": projects,
        }
        if effort:
            goal_obj["effortByWeek"] = effort
        goals.append(goal_obj)

    quiet_goals = {g["id"] for g in focus["goals"] if g.get("personal")} | {OTHER_GOAL}
    attention = []
    for a in facts.get("attention", []):
        if a.get("kind") not in KIND_ORDER:
            problems.append(f"facts: attention kind {a.get('kind')!r} is not one of {', '.join(KIND_ORDER)}")
            continue
        gid = a.get("goalId") or project_goal.get(a.get("projectId"))
        if gid in quiet_goals:
            continue  # personal goals and other projects never ask for attention
        attention.append({"kind": a["kind"], "goalId": gid, "projectId": a.get("projectId"), "text": a["text"], "url": a.get("url")})
    attention.sort(key=lambda a: KIND_ORDER.index(a["kind"]))

    pulse = {
        "version": 1,
        "date": facts["date"],
        "generatedAt": now.isoformat(timespec="seconds"),
        "note": "plan/pulse.md",
        "quarterElapsed": quarter_elapsed(focus["quarter"], today),
        "sourceIssues": facts.get("sourceIssues", []),
        "attention": attention,
        "attentionOverflow": max(0, len(attention) - NOTE_ATTENTION),
        "goals": goals,
    }
    return pulse, problems


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--facts", required=True)
    ap.add_argument("--tz", required=True, help="IANA time zone for generatedAt, e.g. America/New_York")
    ap.add_argument("--focus", default=str(CONFIG / "quarterly-focus.json"))
    ap.add_argument("--out", default=str(CONFIG / "pulse.json"))
    ap.add_argument("--history", default=str(pulse_history.HISTORY), help="history.jsonl; empty to skip writing it")
    ap.add_argument("--feed", default=str(CONFIG / "feed.json"), help="Rebuild the Talos feed here from the new pulse; empty to skip")
    args = ap.parse_args()

    focus = json.loads(Path(args.focus).read_text())
    facts = json.loads(Path(args.facts).read_text())
    history = Path(args.history) if args.history else None
    now = datetime.now(ZoneInfo(args.tz))
    history_records = list(pulse_history.read(history)) if history else None
    pulse, problems = build(
        focus,
        facts,
        now,
        pulse_history.baseline(facts["date"], TREND_DAYS, history) if history else None,
        history_records=history_records,
    )
    if problems:
        print("\n".join(problems))
        sys.exit(1)

    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_name(out.name + ".tmp")
    tmp.write_text(json.dumps(pulse, indent=2, ensure_ascii=False) + "\n")
    if VALIDATOR.exists():
        check = subprocess.run(["node", str(VALIDATOR), "pulse", "--file", str(tmp), "--focus", args.focus], capture_output=True, text=True)
        if check.returncode != 0:
            tmp.unlink()
            print((check.stdout + check.stderr).strip())
            sys.exit(1)
    os.replace(tmp, out)
    if history:
        added, problem = pulse_history.write(pulse, history, now=now)
        print(problem or f"{history}: +{added} evidence")
    print(out)
    # The feed is a view of the pulse. A failed rebuild leaves the old feed and doesn't fail the pulse.
    if args.feed and FEED_BUILDER.exists():
        cmd = ["node", str(FEED_BUILDER), "--pulse", str(out), "--focus", args.focus, "--out", args.feed] + (["--history", str(history)] if history else [])
        feed = subprocess.run(cmd, capture_output=True, text=True)
        print((feed.stdout + feed.stderr).strip() if feed.returncode == 0 else f"feed.json not rebuilt: {(feed.stdout + feed.stderr).strip()}")


if __name__ == "__main__":
    main()
