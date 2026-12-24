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


def facts_for(status_a="moving", status_b="slow", progress=(None, None), basis=(None, None)):
    def pf(status, prog, b):
        return {"status": status, "stallReason": None, "summary": "s", "steer": None, "linear": [], "lastUpdate": None,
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
        "projects": {"a": pf(status_a, progress[0], basis[0]), "b": pf(status_b, progress[1], basis[1]), "me": pf("moving", 50, "steps")},
    }


NOW = datetime(2026, 11, 20, 6, 40, tzinfo=ZoneInfo("UTC"))


class BuildTest(unittest.TestCase):
    def test_rollups(self):
        pulse, problems = pj.build(FOCUS, facts_for(progress=(20, 40), basis=("linear", "linear")), NOW)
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

    def test_effort_by_week_counts_deduped_quarter_activity(self):
        facts = facts_for()
        facts["projects"]["a"]["evidence"] = [
            {"date": "2026-11-18", "source": "todoist", "text": "shipped", "url": "https://app.todoist.com/app/task/1"},
            {"date": "2026-11-19", "source": "vault", "text": "note", "url": "obsidian://open?vault=v&file=n"},
        ]
        history = [
            {"kind": "evidence", "id": "hist-1", "date": "2026-10-08", "goalId": "quality", "projectId": "a", "source": "linear", "text": "kickoff", "url": None},
            {"kind": "evidence", "id": "old-1", "date": "2026-09-20", "goalId": "quality", "projectId": "a", "source": "linear", "text": "before quarter", "url": None},
        ]
        pulse, problems = pj.build(FOCUS, facts, NOW, history_records=history)
        self.assertEqual(problems, [])
        effort = pulse["goals"][0]["effortByWeek"]
        self.assertEqual(effort[0]["week"], "2026-09-28")
        self.assertEqual(effort[-1]["week"], "2026-11-16")
        by_week = {w["week"]: w["count"] for w in effort}
        self.assertEqual(by_week["2026-10-05"], 1)
        self.assertEqual(by_week["2026-11-16"], 2)
        self.assertEqual(by_week["2026-10-12"], 0)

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
        trends, _ = self.trends(facts_for("slow", "slow", (50, 25), ("linear", "linear")), last_week())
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
