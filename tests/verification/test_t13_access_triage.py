"""Local documentary checks for the provisional access triage exercise."""

from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[2]
DOC = ROOT / "docs/verification/t13-access-triage.md"
GUIDE = ROOT / "docs/board-user-guide.md"


class AccessTriageExerciseTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.document = DOC.read_text(encoding="utf-8")
        cls.guide = GUIDE.read_text(encoding="utf-8")

    def test_all_three_examples_trace_to_guide_anchors(self):
        expected = {
            "No board visibility": "permission-recovery",
            "Can view, cannot draw": "permission-recovery",
            "Save unresolved during membership change": "save-and-history",
        }
        for scenario, anchor in expected.items():
            with self.subTest(scenario=scenario):
                section = re.split(r"\n##+ ", self.document.split(f"### {scenario}", 1)[1], maxsplit=1)[0]
                self.assertIn(f"[guide: {anchor}](../board-user-guide.md#{anchor})", section)
                self.assertRegex(self.guide, rf'<a id="{re.escape(anchor)}"></a>')

    def test_each_example_identifies_report_checker_and_retry_stop(self):
        expected = (
            "No board visibility",
            "Can view, cannot draw",
            "Save unresolved during membership change",
        )
        for scenario in expected:
            with self.subTest(scenario=scenario):
                section = re.split(r"\n##+ ", self.document.split(f"### {scenario}", 1)[1], maxsplit=1)[0]
                for label in ("Participant can report", "Next fact and who can check", "Stop retrying"):
                    self.assertRegex(section, rf"\*\*{re.escape(label)}:\*\*")

    def test_synthetic_examples_escalate_without_leaking_or_guessing(self):
        examples = self.document.split("## Synthetic practice cards", 1)[1].split("\n## ", 1)[0]
        for token in (
            "unknown or inaccessible board",
            "current mode, restrictions and grant",
            "original action",
            "authorized read access",
            "do not reveal",
            "do not submit a fresh copy",
            "Organizer",
        ):
            with self.subTest(token=token):
                self.assertIn(token.casefold(), examples.casefold())

    def test_document_keeps_product_verification_pending(self):
        self.assertIn("Product verification: pending", self.document)
        self.assertIn("not observed product behavior", self.document)
        self.assertRegex(" ".join(self.document.split()), r"No specific UI is promised")
