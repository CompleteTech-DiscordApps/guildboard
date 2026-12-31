"""Local contract checks for the synthetic interrupted-installation exercise."""

from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[2]
DOC = ROOT / "docs/verification/t13-install-reconciliation.md"


class InstallReconciliationExerciseTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.document = DOC.read_text(encoding="utf-8")

    def test_decision_examples_match_independent_expected_table(self):
        expected = {
            "CANCELLED": "STOP; INSTALL NOT CONFIRMED",
            "WRONG-GUILD": "STOP; INTENDED GUILD NOT ESTABLISHED",
            "MISSING-GRANT": "STOP; REQUIRED INSTALL GRANT UNCONFIRMED",
            "VISIBLE-NO-AUTHORITY": "STOP; VISIBILITY DOES NOT AUTHORIZE",
            "READBACK-UNAVAILABLE": "UNKNOWN; DO NOT REPEAT",
            "ALL-READBACKS-CONFIRMED": "PROCEED ONLY WITH AUTHORIZED OWNER",
        }
        rows = {}
        for line in self.document.splitlines():
            if line.startswith("| ") and " | " in line:
                cells = [cell.strip() for cell in line.strip("| ").split("|")]
                if len(cells) >= 3 and cells[0] in expected:
                    rows[cells[0]] = cells[1]
        self.assertEqual(rows, expected)

    def test_each_case_distinguishes_four_independent_facts(self):
        for case in ("CANCELLED", "WRONG-GUILD", "MISSING-GRANT", "VISIBLE-NO-AUTHORITY", "READBACK-UNAVAILABLE"):
            with self.subTest(case=case):
                section = self.document.split(f"### {case}", 1)[1].split("\n### ", 1)[0]
                for label in ("Intended application and guild", "Observed installation state", "Command registration", "Current runtime permission"):
                    self.assertIn(f"**{label}:**", section)

    def test_activity_launch_and_bot_install_are_separate_paths(self):
        launch = self.document.split("## Activity launch and bot installation", 1)[1].split("\n## ", 1)[0]
        launch = " ".join(launch.split())
        self.assertIn("`DISCORD_LAUNCH_ACTIVITY`", launch)
        self.assertIn("does not install the bot", launch)
        self.assertIn("guild installation", launch)

    def test_owner_evidence_precedes_any_repeated_step(self):
        evidence = " ".join(self.document.split("## Evidence before repeating a step", 1)[1].split("\n## ", 1)[0].split())
        for phrase in ("authorized application owner", "intended guild", "installation readback", "command registration readback", "effective runtime authorization", "Do not repeat"):
            self.assertIn(phrase.casefold(), evidence.casefold())

    def test_document_limits_claims_to_synthetic_observations(self):
        self.assertIn("Evidence level: synthetic", self.document)
        self.assertIn("not proven in Discord", self.document)
        self.assertRegex(self.document, r"(?i)no account access|no live account")
        self.assertNotRegex(self.document, r"(?i)permissions\s*=\s*[1-9]|permission bits?\s+\d+")


if __name__ == "__main__":
    unittest.main()
