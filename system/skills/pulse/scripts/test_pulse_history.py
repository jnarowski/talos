"""Run: python3 -m unittest discover -s system/skills/pulse/scripts"""
import json
import tempfile
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import pulse_history as ph

NOW = datetime(2026, 12, 1, 7, 40, tzinfo=ZoneInfo("UTC"))


def pulse(day, evidence, status="moving", progress=25, done=10):
    project = {"projectId": "mz", "status": status, "progress": progress, "summary": "s", "lastUpdate": {"health": "onTrack"},
               "linear": [{"slug": "bugs", "issues": {"done": done}}], "evidence": evidence}
    return {"date": day, "goals": [{"goalId": "quality", "status": status, "progress": progress, "projects": [project]}]}


def ev(day, text, theme=False):
    return {"date": day, "source": "linear", "title": "Bugs", "who": "Sam", "health": "onTrack", "theme": theme, "text": text, "url": None}


class HistoryTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.path = Path(self.dir.name) / "history.jsonl"
        self.backups = Path(self.dir.name) / "backups"

    def tearDown(self):
        self.dir.cleanup()

    def write(self, p, now=NOW):
        return ph.write(p, self.path, self.backups, now)

    def test_evidence_is_stored_once_across_days(self):
        self.assertEqual(self.write(pulse("2026-11-30", [ev("2026-11-29", "a")])), (1, None))
        self.assertEqual(self.write(pulse("2026-12-01", [ev("2026-11-29", "a"), ev("2026-12-01", "b")])), (1, None))
        kinds = [r["kind"] for r in ph.read(self.path)]
        self.assertEqual(kinds.count("evidence"), 2)
        self.assertEqual((kinds.count("project"), kinds.count("run")), (2, 2))  # one per day

    def test_a_reworded_item_with_the_same_link_is_not_stored_again(self):
        first = {**ev("2026-11-30", "Fixes released."), "url": "https://linear.app/x/update-1"}
        self.write(pulse("2026-11-30", [first]))
        self.assertEqual(self.write(pulse("2026-12-01", [{**first, "text": "The fixes were released."}])), (0, None))

    def test_a_slack_conversation_is_one_item_however_its_link_and_date_vary(self):
        root = {**ev("2026-11-19", "Alex asked."), "source": "slack", "url": "https://x.slack.com/archives/C1/p1795103369071299"}
        reply = {**root, "date": "2026-11-20", "text": "Alex asked; Sam agreed.",
                 "url": "https://x.slack.com/archives/C1/p1795196321398309?thread_ts=1795103369.071299&cid=C1"}
        self.assertEqual(ph.evidence_id(root), ph.evidence_id(reply))
        other = {**root, "url": "https://x.slack.com/archives/C1/p1795104998465969"}
        self.assertNotEqual(ph.evidence_id(root), ph.evidence_id(other))

    def test_rerun_replaces_the_days_status(self):
        self.write(pulse("2026-12-01", [], status="slow"))
        self.write(pulse("2026-12-01", [], status="moving"))
        projects = [r for r in ph.read(self.path) if r["kind"] == "project"]
        self.assertEqual([r["status"] for r in projects], ["moving"])

    def test_refuses_a_write_that_drops_evidence(self):
        self.write(pulse("2026-12-01", [ev("2026-12-01", "a")]))
        before = self.path.read_text()
        real = ph.read  # simulate a bug that loses evidence records while reading
        ph.read = lambda path=None: (r for r in real(path) if r["kind"] != "evidence")
        try:
            _, problem = self.write(pulse("2026-12-02", []))
        finally:
            ph.read = real
        self.assertIn("refusing", problem)
        self.assertEqual(self.path.read_text(), before)

    def test_backs_up_before_writing_and_keeps_seven_days(self):
        self.write(pulse("2026-11-30", [ev("2026-11-30", "a")]))
        old = self.backups / "history-2026-11-01T000000.jsonl"
        self.backups.mkdir(exist_ok=True)
        old.write_text("old")
        stamp = (NOW - timedelta(days=8)).timestamp()
        import os
        os.utime(old, (stamp, stamp))
        self.write(pulse("2026-12-01", []))
        names = [f.name for f in self.backups.iterdir()]
        self.assertNotIn(old.name, names)
        self.assertEqual(len(names), 1)

    def test_baseline_is_the_newest_day_a_week_old(self):
        for day in ("2026-11-20", "2026-11-24", "2026-11-26"):
            self.write(pulse(day, [], status="slow", progress=10, done=4))
        base = ph.baseline("2026-12-01", 7, self.path)
        self.assertEqual(base["date"], "2026-11-24")
        p = base["goals"][0]["projects"][0]
        self.assertEqual((p["status"], p["progress"], p["linear"][0]["issues"]["done"]), ("slow", 10, 4))
        self.assertIsNone(ph.baseline("2026-11-25", 7, self.path))

    def test_query_filters_without_reading_into_a_list(self):
        self.write(pulse("2026-12-01", [ev("2026-11-20", "old"), ev("2026-11-30", "theme", theme=True)]))
        hits = list(ph.query(self.path, kind="evidence", since="2026-11-25", theme=True))
        self.assertEqual([h["text"] for h in hits], ["theme"])

    def test_distinct_obsidian_notes_on_same_day_have_distinct_ids(self):
        n1 = {**ev("2026-11-30", "Note A"), "source": "vault", "url": "obsidian://open?vault=Notes&file=Daily%2F2026-11-30"}
        n2 = {**ev("2026-11-30", "Note B"), "source": "vault", "url": "obsidian://open?vault=Notes&file=Projects%2FAlpha"}
        n1_reordered = {**n1, "url": "obsidian://open?file=Daily%2F2026-11-30&vault=Notes&extra=1"}
        self.assertNotEqual(ph.evidence_id(n1), ph.evidence_id(n2))
        self.assertEqual(ph.evidence_id(n1), ph.evidence_id(n1_reordered))
        self.assertEqual(self.write(pulse("2026-12-01", [n1, n2])), (2, None))

    def test_persists_goal_todoist_and_dedupes_evidence_per_goal(self):
        shared = {**ev("2026-11-30", "Cross-goal sync"), "source": "granola", "url": "https://docs.example.com/sync"}
        p = {
            "date": "2026-12-01",
            "goals": [
                {
                    "goalId": "goal-a", "status": "moving", "progress": None,
                    "todoist": [{"date": "2026-11-29", "text": "Finished goal task", "url": "https://app.todoist.com/app/task/9"}],
                    "projects": [{"projectId": "pa", "status": "moving", "progress": None, "summary": "s", "lastUpdate": None, "linear": [], "evidence": [shared]}],
                },
                {
                    "goalId": "goal-b", "status": "moving", "progress": None,
                    "todoist": [],
                    "projects": [{"projectId": "pb", "status": "moving", "progress": None, "summary": "s", "lastUpdate": None, "linear": [], "evidence": [shared]}],
                },
            ],
        }
        self.assertEqual(self.write(p), (3, None))
        # Re-writing the same day does not duplicate.
        self.assertEqual(self.write(p), (0, None))
        ev_a = list(ph.query(self.path, kind="evidence", goal="goal-a"))
        ev_b = list(ph.query(self.path, kind="evidence", goal="goal-b"))
        self.assertEqual(len(ev_a), 2)
        self.assertEqual(len(ev_b), 1)
        self.assertTrue(any(r["source"] == "todoist" and r["projectId"] is None for r in ev_a))


if __name__ == "__main__":
    unittest.main()
