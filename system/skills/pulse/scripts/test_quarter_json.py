"""Run: python3 -m unittest discover -s system/skills/pulse/scripts"""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import quarter_json as q

YEAR = """# 2027

Theme: Build in the Open

## What it feels like

**Shipping** small things _often_.

Talking to users every week.

## Goals

### Ship the beta
Success: 200 weekly active users.
"""

VALID = """# Quarters

## Q1 (Jan 1 – Mar 31, 2027)

### Ship the beta
Get the beta in front of real users.

**Docs**: [Beta plan](https://example.com/beta) [[beta-notes|Notes]]

- [x] Pricing page live
- [ ] 50 design partners

**Projects**:

- Onboarding flow · Owner: Sam, Alex
    - Success: New users finish setup alone.
    - Linear: [Onboarding](https://linear.app/acme/project/onboarding-abc123)
    - Slack: `#onboarding`
    - Docs: [Spec](https://example.com/spec), [[specs/billing|Billing notes]]
- [[projects/billing/overview|Billing]] · Owner: TBD

**Todoist**: [Beta tasks](https://todoist.com/app/project/abc)

### Health (personal)

- [ ] Run three times a week

### Not Right Now

- [ ] Mobile app

## Q4 (Oct 1 – Dec 31, 2026)

### Old goal
"""


def with_projects(block):
    """The valid fixture with the first goal's Projects block replaced."""
    start = VALID.index("**Projects**:")
    end = VALID.index("**Todoist**:")
    return VALID[:start] + "**Projects**:\n\n" + block + "\n\n" + VALID[end:]


class ParseTest(unittest.TestCase):
    def test_valid_quarter(self):
        data, problems = q.parse(VALID, YEAR)
        self.assertEqual(problems, [])
        self.assertEqual(data["quarter"], {"name": "Q1 2027", "start_date": "2027-01-01", "end_date": "2027-03-31"})
        self.assertEqual([g["id"] for g in data["goals"]], ["ship-the-beta", "health"])
        beta, health = data["goals"]
        self.assertFalse(beta["personal"])
        self.assertTrue(health["personal"])
        self.assertEqual(health["title"], "Health")
        self.assertEqual(beta["docs"], [{"label": "Beta plan", "target": "https://example.com/beta"}, {"label": "Notes", "target": "beta-notes"}])
        onboarding, billing = beta["projects"]
        self.assertEqual(onboarding["id"], "onboarding-flow")
        self.assertEqual(onboarding["owner"], "Sam, Alex")
        self.assertEqual(onboarding["linear"], ["onboarding-abc123"])
        self.assertEqual(onboarding["slack"], ["onboarding"])
        self.assertEqual([d["label"] for d in onboarding["docs"]], ["Spec", "Billing notes"])
        self.assertEqual(billing["owner"], None)
        self.assertEqual(billing["target"], "projects/billing/overview")
        self.assertEqual(beta["success"], [{"text": "Pricing page live", "done": True}, {"text": "50 design partners", "done": False}])
        self.assertEqual(data["not_right_now"], ["Mobile app"])

    def test_theme_comes_from_year_md(self):
        data, _ = q.parse(VALID, YEAR)
        self.assertEqual(data["theme"], {"title": "Build in the Open", "note": "year.md", "summary": "Shipping small things often.\n\nTalking to users every week."})
        self.assertEqual(data["yearGoals"], [{"id": "ship-the-beta", "title": "Ship the beta", "success": "200 weekly active users.", "done": False}])

    def test_theme_without_feels_like_section(self):
        self.assertEqual(q.parse_year("Theme: Calm\n"), ("Calm", None))
        self.assertEqual(q.parse_year_goals("Theme: Calm\n"), [])

    def test_year_without_theme(self):
        with self.assertRaises(ValueError):
            q.parse(VALID, "# 2027\n")

    def assertProblem(self, text, fragment):
        _, problems = q.parse(text, YEAR)
        self.assertTrue(any(fragment in p for p in problems), problems)

    def test_unknown_sub_bullet(self):
        self.assertProblem(with_projects("- Onboarding · Owner: Sam\n    - Foo: bar"), "unknown sub-bullet `- Foo:`")

    def test_project_without_owner(self):
        self.assertProblem(with_projects("- Onboarding"), "has no `· Owner: Name`")

    def test_linear_link_that_is_not_a_project(self):
        self.assertProblem(with_projects("- Onboarding · Owner: S\n    - Linear: [x](https://linear.app/acme/issue/ABC-1)"), "needs [Name](https://linear.app")

    def test_sub_bullet_before_any_project(self):
        self.assertProblem(with_projects("    - Success: something"), "comes before any project")

    def test_duplicate_ids(self):
        self.assertProblem(with_projects("- Onboarding · Owner: A\n- onboarding · Owner: B"), "duplicate id `onboarding`")


class CliTest(unittest.TestCase):
    """End to end through the contract validator (needs node and the repo's node_modules)."""

    def test_writes_valid_json_and_keeps_the_last_good_file_on_errors(self):
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            (d / "quarter.md").write_text(VALID)
            (d / "year.md").write_text(YEAR)
            out = d / "quarterly-focus.json"
            cmd = [sys.executable, str(Path(q.__file__)), "--source", str(d / "quarter.md"), "--year", str(d / "year.md"), "--out", str(out), "--tz", "UTC"]
            ok = subprocess.run(cmd, capture_output=True, text=True)
            self.assertEqual(ok.returncode, 0, ok.stderr)
            self.assertEqual(json.loads(out.read_text())["goals"][1]["personal"], True)
            good = out.read_text()
            (d / "quarter.md").write_text(with_projects("- No owner"))
            bad = subprocess.run(cmd, capture_output=True, text=True)
            self.assertEqual(bad.returncode, 1)
            self.assertEqual(out.read_text(), good)


if __name__ == "__main__":
    unittest.main()
