"""Run: python3 -m unittest discover -s system/skills/pulse/scripts"""
import json
import tempfile
import unittest
from pathlib import Path
from datetime import datetime
from zoneinfo import ZoneInfo

import pulse_json as pj


def project(pid):
    return {"id": pid, "label": pid}


FOCUS = {
    "quarter": {"start_date": "2026-10-01", "end_date": "2026-12-31"},
    "goals": [
        {"id": "quality", "success": [{"done": True}, {"done": False}], "projects": [project("a"), project("b")]},
        {"id": "health", "personal": True, "success": [], "projects": [project("me")]},
    ],
}


def facts_for(status_a="moving", status_b="slow", progress=(None, None), basis=(None, None), linear=(None, None)):
    def pf(status, prog, b, lin):
        return {"status": status, "stallReason": None, "summary": "s", "steer": None, "linear": lin or [], "lastUpdate": None,
                "progress": prog, "progressBasis": b, "progressReason": None, "owner": None, "url": None, "evidence": []}
    return {
        "date": "2026-11-20",
        "sourceIssues": [],
        "attention": [
            {"kind": "owner", "goalId": None, "projectId": "a", "text": "owner gap", "url": None},
            {"kind": "checkpoint", "goalId": None, "projectId": "b", "text": "missed", "url": None},
            {"kind": "overdue", "goalId": "quality", "projectId": None, "text": "task", "url": None},
            {"kind": "stalled", "goalId": None, "projectId": "me", "text": "personal never shows", "url": None},
        ],
        "goals": {"quality": {"verdict": "Slow. B is behind.", "todoist": [], "tasks": [
            {"text": "undated", "due": None, "overdue": False, "url": None},
            {"text": "later", "due": "2026-12-01", "overdue": False, "url": None},
            {"text": "late", "due": "2026-11-19", "overdue": True, "url": None},
            {"text": "soon", "due": "2026-11-22", "overdue": False, "url": None},
        ]}},
        "projects": {
            "a": pf(status_a, progress[0], basis[0], linear[0]),
            "b": pf(status_b, progress[1], basis[1], linear[1]),
            "me": pf("moving", 50, "steps", []),
        },
    }


NOW = datetime(2026, 11, 20, 6, 40, tzinfo=ZoneInfo("UTC"))


class BuildTest(unittest.TestCase):
    def test_rollups(self):
        lin_a = [{"slug": "lin-a", "issues": {"done": 2, "total": 10}}]
        lin_b = [{"slug": "lin-b", "issues": {"done": 4, "total": 10}}]
        pulse, problems = pj.build(FOCUS, facts_for(basis=("linear", "linear"), linear=(lin_a, lin_b)), NOW)
        self.assertEqual(problems, [])
        self.assertEqual(pulse["quarterElapsed"], 54)
        quality, me = pulse["goals"]
        self.assertEqual((quality["status"], quality["progress"]), ("slow", 30))
        self.assertEqual(quality["successMet"], {"done": 1, "total": 2})
        self.assertEqual(quality["milestones"], {"done": 1, "total": 2})
        self.assertEqual(quality["counts"], {"moving": 1, "slow": 1, "stalled": 0, "quiet": 0})

    def test_retires_ai_estimated_steps_percentages(self):
        pulse, problems = pj.build(FOCUS, facts_for(progress=(25, 50), basis=("steps", "steps")), NOW)
        self.assertEqual(problems, [])
        quality = pulse["goals"][0]
        self.assertIsNone(quality["progress"])
        self.assertEqual(quality["milestones"], {"done": 1, "total": 2})
        for p in quality["projects"]:
            self.assertIsNone(p["progress"])
            self.assertIsNone(p["progressBasis"])

    def test_linear_basis_without_verified_issue_counts_is_rejected(self):
        # Raw AI-provided percentage (89%) with empty Linear projects or zero-total issues must NOT pass through.
        zero_issues = [{"slug": "lin-b", "issues": {"done": 0, "total": 0}}]
        pulse, problems = pj.build(FOCUS, facts_for(progress=(89, 75), basis=("linear", "linear"), linear=([], zero_issues)), NOW)
        self.assertEqual(problems, [])
        quality = pulse["goals"][0]
        self.assertIsNone(quality["progress"])
        for p in quality["projects"]:
            self.assertIsNone(p["progress"])
            self.assertIsNone(p["progressBasis"])

    def test_replaying_legacy_obsidian_evidence_preserves_weekly_counts_and_history(self):
        import pulse_history as ph

        note = {"date": "2026-11-19", "source": "vault", "text": "Review", "url": "obsidian://open?vault=Notes&file=Projects%2FPlan"}
        # Legacy ID from vault + obsidian://open + date, without the query.
        legacy = {**note, "kind": "evidence", "goalId": "quality", "projectId": "a", "id": "c1c372ecb748"}
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "history.jsonl"
            path.write_text(json.dumps(legacy) + "\n")
            history = list(ph.read(path))
            facts = facts_for()
            before, problems = pj.build(FOCUS, facts, NOW, history_records=history)
            self.assertEqual(problems, [])
            weeks = before["goals"][0]["effortByWeek"]
            self.assertEqual(weeks[-1], {"week": "2026-11-16", "count": 1, "bySource": {"vault": 1}})
            facts["projects"]["a"]["evidence"] = [{**note, "url": "obsidian://open?file=Projects%2FPlan&vault=Notes"}]
            replay, problems = pj.build(FOCUS, facts, NOW, history_records=history)
            self.assertEqual(problems, [])
            self.assertEqual(replay["goals"][0]["effortByWeek"], weeks)
            self.assertEqual(ph.write(replay, path, Path(d) / "backups", NOW), (0, None))
            self.assertEqual(list(ph.query(path, kind="evidence")), [legacy])

    def test_effort_by_week_counts_distinct_obsidian_mentions_and_persists_across_runs(self):
        import pulse_history as ph

        focus = {
            "quarter": {"start_date": "2026-10-01", "end_date": "2026-12-31"},
            "goals": [
                {"id": "goal-a", "success": [{"done": False}], "projects": [project("pa")]},
                {"id": "goal-b", "success": [{"done": False}], "projects": [project("pb")]},
            ],
        }
        shared_meeting = {"date": "2026-10-08", "source": "granola", "text": "Aligned both goals", "url": "https://docs.example.com/m1"}
        obs_1 = {"date": "2026-10-09", "source": "vault", "text": "Mentioned in daily note", "url": "obsidian://open?vault=Notes&file=Daily%2F2026-10-09"}
        obs_2 = {"date": "2026-10-09", "source": "vault", "text": "Mentioned in design doc", "url": "obsidian://open?vault=Notes&file=Projects%2FDesign"}

        def pf(ev):
            return {"status": "moving", "stallReason": None, "summary": "s", "linear": [], "lastUpdate": None, "owner": None, "url": None, "evidence": ev}

        run1_facts = {
            "date": "2026-10-10",
            "sourceIssues": [],
            "attention": [],
            "goals": {
                "goal-a": {"verdict": "Moving.", "todoist": [{"date": "2026-10-07", "text": "Closed goal task", "url": "https://app.todoist.com/app/task/1"}], "tasks": []},
                "goal-b": {"verdict": "Moving.", "todoist": [], "tasks": []},
            },
            "projects": {"pa": pf([shared_meeting, obs_1, obs_2]), "pb": pf([shared_meeting])},
        }
        run2_facts = {
            "date": "2026-11-05",  # 26 days later: all Oct 7-9 items have left the 14-day rolling window
            "sourceIssues": [],
            "attention": [],
            "goals": {
                "goal-a": {"verdict": "Quiet.", "todoist": [], "tasks": []},
                "goal-b": {"verdict": "Quiet.", "todoist": [], "tasks": []},
            },
            "projects": {"pa": pf([]), "pb": pf([])},
        }

        with tempfile.TemporaryDirectory() as d:
            history_path = Path(d) / "history.jsonl"
            backups_dir = Path(d) / "backups"
            p1, probs1 = pj.build(focus, run1_facts, datetime(2026, 10, 10, 8, 0, tzinfo=ZoneInfo("UTC")))
            self.assertEqual(probs1, [])
            added, err = ph.write(p1, history_path, backups_dir, now=datetime(2026, 10, 10, 8, 0, tzinfo=ZoneInfo("UTC")))
            self.assertIsNone(err)
            # goal-a: 1 todoist + 1 meeting + 2 distinct obsidian notes = 4; goal-b: 1 shared meeting = 1 -> 5 total
            self.assertEqual(added, 5)

            history_records = list(ph.read(history_path))
            p2, probs2 = pj.build(focus, run2_facts, datetime(2026, 11, 5, 8, 0, tzinfo=ZoneInfo("UTC")), history_records=history_records)
            self.assertEqual(probs2, [])
            effort_a = {w["week"]: w["count"] for w in p2["goals"][0]["effortByWeek"]}
            effort_b = {w["week"]: w["count"] for w in p2["goals"][1]["effortByWeek"]}
            # All 4 goal-a actions (including goal-level Todoist + both distinct Obsidian notes) survive past rolling window.
            self.assertEqual(effort_a["2026-10-05"], 4)
            # Shared meeting survives for goal-b too.
            self.assertEqual(effort_b["2026-10-05"], 1)

    def test_personal_goal_is_unscored(self):
        pulse, _ = pj.build(FOCUS, facts_for(), NOW)
        me = pulse["goals"][1]
        self.assertTrue(me["personal"])
        self.assertEqual((me["status"], me["progress"], me["successMet"], me["counts"]), (None, None, None, None))
        self.assertEqual((me["projects"][0]["status"], me["projects"][0]["progress"]), (None, None))

    def test_other_projects_keep_status_but_no_score_verdict_or_attention(self):
        focus = {**FOCUS, "goals": FOCUS["goals"] + [{"id": "other-projects", "success": [], "projects": [project("pi")]}]}
        facts = facts_for()
        facts["projects"]["pi"] = {**facts["projects"]["a"], "status": "moving", "progress": 60}
        facts["attention"].append({"kind": "stalled", "goalId": None, "projectId": "pi", "text": "never shows", "url": None})
        pulse, problems = pj.build(focus, facts, NOW)
        self.assertEqual(problems, [])  # no verdict needed
        other = pulse["goals"][2]
        self.assertEqual((other["verdict"], other["progress"], other["successMet"]), (None, None, None))
        self.assertEqual((other["projects"][0]["status"], other["projects"][0]["progress"]), ("moving", None))
        self.assertNotIn("never shows", [a["text"] for a in pulse["attention"]])

    def test_attention_order_goal_ids_and_overflow(self):
        pulse, _ = pj.build(FOCUS, facts_for(), NOW)
        self.assertEqual([a["kind"] for a in pulse["attention"]], ["checkpoint", "overdue", "owner"])
        self.assertTrue(all(a["goalId"] == "quality" for a in pulse["attention"]))
        self.assertEqual(pulse["attentionOverflow"], 0)

    def test_tasks_overdue_first_then_soonest_then_undated(self):
        pulse, _ = pj.build(FOCUS, facts_for(), NOW)
        self.assertEqual([t["text"] for t in pulse["goals"][0]["tasks"]], ["late", "soon", "later"])

    def test_paused_counts_as_quiet_and_never_wins(self):
        pulse, _ = pj.build(FOCUS, facts_for("paused", "paused"), NOW)
        self.assertEqual(pulse["goals"][0]["status"], "quiet")
        self.assertEqual(pulse["goals"][0]["counts"]["quiet"], 2)

    def test_missing_and_unknown_projects_are_problems(self):
        facts = facts_for()
        del facts["projects"]["b"]
        facts["projects"]["zzz"] = facts["projects"]["a"]
        _, problems = pj.build(FOCUS, facts, NOW)
        self.assertTrue(any("no entry for project b" in p for p in problems))
        self.assertTrue(any("project zzz is not in" in p for p in problems))


def last_week(status_a="slow", progress_a=20, done_a=10, status_b="slow", progress_b=40):
    """A pulse snapshot from a week before facts_for()'s date."""
    def row(pid, status, prog, done):
        linear = [] if done is None else [{"slug": "lin-a", "issues": {"done": done, "total": 50}}]
        return {"projectId": pid, "status": status, "progress": prog, "linear": linear}
    return {"date": "2026-11-13", "goals": [
        {"goalId": "quality", "status": "slow", "projects": [row("a", status_a, progress_a, done_a), row("b", status_b, progress_b, None)]},
        {"goalId": "health", "status": None, "projects": [row("me", None, None, None)]},
    ]}


def with_issues(facts, done):
    facts["projects"]["a"]["linear"] = [{"slug": "lin-a", "issues": {"done": done, "total": 55}}]
    return facts


class TrendTest(unittest.TestCase):
    def trends(self, facts, baseline):
        pulse, problems = pj.build(FOCUS, facts, NOW, baseline)
        self.assertEqual(problems, [])
        return {p["projectId"]: p["trend"] for g in pulse["goals"] for p in g["projects"]}, pulse

    def test_status_change_wins(self):
        trends, _ = self.trends(with_issues(facts_for("moving", "stalled"), 30), last_week())
        self.assertEqual(trends["a"], {"direction": "up", "change": "slow → moving", "since": "2026-11-13"})
        self.assertEqual(trends["b"], {"direction": "down", "change": "slow → stalled", "since": "2026-11-13"})

    def test_progress_change_when_status_holds(self):
        lin_a = [{"slug": "lin-a", "issues": {"done": 5, "total": 10}}]
        lin_b = [{"slug": "lin-b", "issues": {"done": 1, "total": 4}}]
        trends, _ = self.trends(facts_for("slow", "slow", basis=("linear", "linear"), linear=(lin_a, lin_b)), last_week())
        self.assertEqual(trends["a"]["direction"], "up")
        self.assertEqual(trends["a"]["change"], "progress 20 → 50")
        self.assertEqual(trends["b"]["change"], "progress 40 → 25")

    def test_issues_closed_when_status_and_progress_hold(self):
        trends, _ = self.trends(with_issues(facts_for("slow", "slow"), 31), last_week())
        self.assertEqual(trends["a"], {"direction": "up", "change": "+21 issues closed", "since": "2026-11-13"})
        self.assertEqual(trends["b"], {"direction": "same", "change": None, "since": "2026-11-13"})

    def test_quiet_and_paused_compare_on_numbers_only(self):
        trends, _ = self.trends(facts_for("quiet", "slow"), last_week(status_a="moving"))
        self.assertEqual(trends["a"]["direction"], "same")

    def test_no_baseline_and_personal_goal_have_no_trend(self):
        trends, pulse = self.trends(facts_for(), None)
        self.assertEqual(set(trends.values()), {None})
        self.assertIsNone(pulse["goals"][0]["lastWeek"])
        trends, _ = self.trends(facts_for(), last_week())
        self.assertIsNone(trends["me"])

    def test_goal_last_week(self):
        _, pulse = self.trends(facts_for(), last_week())
        quality, me = pulse["goals"]
        self.assertEqual(quality["lastWeek"], {"date": "2026-11-13", "status": "slow"})
        self.assertIsNone(me["lastWeek"])


class VerdictTest(unittest.TestCase):
    def test_work_goal_needs_a_verdict(self):
        facts = facts_for()
        del facts["goals"]["quality"]["verdict"]
        _, problems = pj.build(FOCUS, facts, NOW)
        self.assertTrue(any("goal quality has no verdict" in p for p in problems))

    def test_verdict_passes_through_and_personal_is_null(self):
        pulse, _ = pj.build(FOCUS, facts_for(), NOW)
        self.assertEqual(pulse["goals"][0]["verdict"], "Slow. B is behind.")
        self.assertIsNone(pulse["goals"][1]["verdict"])


class EvidenceTest(unittest.TestCase):
    def test_window_and_order(self):
        facts = facts_for()
        facts["projects"]["a"]["evidence"] = [
            {"date": "2026-03-24", "source": "todoist", "text": "old task", "url": None},
            {"date": "2026-11-06", "source": "granola", "text": "day 15 back", "url": None},
            {"date": "2026-11-07", "source": "granola", "text": "day 14 back", "url": None},
            {"date": "2026-10-29", "source": "linear", "text": "linear update, any age", "url": None},
            {"date": "2026-11-18", "source": "jp", "text": "model-written steer evidence is ignored", "url": None},
            {"date": "2026-11-19", "source": "slack", "text": "newest", "url": None},
        ]
        pulse, _ = pj.build(FOCUS, facts, NOW)
        row = pulse["goals"][0]["projects"][0]
        self.assertEqual([e["text"] for e in row["evidence"]], ["newest", "day 14 back", "linear update, any age"])
        self.assertIsNone(row["steer"])


class PersonalFlagTest(unittest.TestCase):
    def test_personal_comes_from_the_focus_flag_not_the_id(self):
        focus = {**FOCUS, "goals": [FOCUS["goals"][0], {**FOCUS["goals"][1], "personal": False}]}
        facts = facts_for()
        facts["goals"]["health"] = {"verdict": "Fine."}
        pulse, problems = pj.build(focus, facts, NOW)
        self.assertEqual(problems, [])
        self.assertFalse(pulse["goals"][1]["personal"])
        self.assertIn("personal never shows", [a["text"] for a in pulse["attention"]])


if __name__ == "__main__":
    unittest.main()
