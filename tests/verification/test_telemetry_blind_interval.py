"""Offline content checks for the synthetic telemetry blind-interval tabletop."""
from pathlib import Path
import re
import unittest


RUNBOOK = Path(__file__).resolve().parents[2] / "docs/runbooks/telemetry-blind-interval.md"


class TelemetryBlindIntervalTabletopTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = RUNBOOK.read_text(encoding="utf-8")

    def test_timeline_exposes_missing_intervals_and_keeps_sources_separate(self):
        for expected in (
            "12:05–12:10",
            "12:10–12:15",
            "12:07 missing",
            "12:09 missing",
            "independent probe",
            "not a service failure",
            "observed service failure",
        ):
            with self.subTest(expected=expected):
                self.assertIn(expected, self.text)

    def test_probe_streak_threshold_is_met_at_1209_and_continues_through_1212(self):
        timeline = self.text.split("## Worked synthetic timeline", 1)[1]
        first_window = timeline.split("| 12:05–12:10 |", 1)[1].splitlines()[0]
        later_window = timeline.split("| 12:10–12:15 |", 1)[1].splitlines()[0]
        classification = self.text.split("**Expected classification:**", 1)[1].split("## Blank responder worksheet", 1)[0]

        self.assertIn("three consecutive failed/missing minutes", first_window)
        self.assertIn("met at 12:09", first_window)
        self.assertIn("12:07 missing, 12:08 failed and 12:09 missing", first_window)
        self.assertIn("unbroken from 12:07 through 12:12 (six minutes)", later_window)
        self.assertIn("first fails at 12:08", classification)
        self.assertIn("meets the candidate service-alert input at 12:09", classification)

    def test_handoff_order_requires_custody_before_complete_reporting(self):
        timeline = self.text.split("## Worked synthetic timeline", 1)[1]
        custody = timeline.index("authenticated receipt; handoff callback returns false")
        incomplete = timeline.index("Mark the window incomplete")
        restart = timeline.index("Process restarts during handoff")
        self.assertLess(custody, incomplete)
        self.assertLess(incomplete, restart)
        self.assertIn("Resume reporting only after custody and coverage are reconciled", self.text)
        self.assertIn("never as zero", self.text)

    def test_duplicate_window_does_not_add_coverage_or_probe_observations(self):
        self.assertIn("Count each scheduled minute and each expected telemetry window once", self.text)
        self.assertIn("Count the exact window once", self.text)
        self.assertIn("changes no coverage streak or probe count", self.text)

    def test_candidate_recovery_needs_fresh_complete_evidence(self):
        self.assertIn("Two consecutive incomplete five-minute coverage windows", self.text)
        self.assertIn("Three consecutive failed or missing scheduled probe minutes", self.text)
        self.assertIn("fresh successful scheduled", self.text)
        self.assertIn("fresh complete coverage windows", self.text)
        self.assertIn("Keep any active incident open", self.text)

    def test_worksheet_is_blank_and_redacted(self):
        self.assertIn("Blank responder worksheet", self.text)
        self.assertIn("Do not enter credentials, payloads, real names", self.text)
        rows = re.findall(r"^\| [^|]+ \|\s*\|$", self.text, re.MULTILINE)
        self.assertGreaterEqual(len(rows), 10)


if __name__ == "__main__":
    unittest.main()
