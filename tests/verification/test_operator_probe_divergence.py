"""Synthetic arithmetic and classification checks for the T11 probe tabletop."""

from pathlib import Path
import unittest


ROOT = Path(__file__).resolve().parents[2]
RUNBOOK = ROOT / "docs/runbooks/operator-probe-divergence.md"


def longest_bad_probe_streak(minutes):
    """Failed and missing scheduled minutes count, including maintenance."""
    longest = current = 0
    for status, _maintenance in minutes:
        current = current + 1 if status in {"failed", "missing"} else 0
        longest = max(longest, current)
    return longest


def journey_window(good, bad, eligible_unknown, unknown_eligibility=0, denied=0):
    eligible = good + bad + eligible_unknown
    rate = None if eligible == 0 else bad / eligible
    return {
        "eligible": eligible,
        "rate": rate,
        "unknown_eligibility": unknown_eligibility,
        "exclusions": denied,
    }


def journey_alert(windows):
    return any(
        left["eligible"] >= 20 and right["eligible"] >= 20
        and left["rate"] is not None and right["rate"] is not None
        and left["rate"] > 0.05 and right["rate"] > 0.05
        for left, right in zip(windows, windows[1:])
    )


def coverage_alert(complete):
    return any(not a and not b for a, b in zip(complete, complete[1:]))


class OperatorProbeDivergenceTests(unittest.TestCase):
    def test_supplied_probe_streak_counts_maintenance_and_missing_minutes(self):
        timeline = [
            ("good", False), ("good", False),
            ("failed", True), ("failed", True), ("failed", True),
            ("good", False), ("good", False), ("good", False),
            ("good", False), ("good", False), ("good", False),
        ]
        self.assertEqual(longest_bad_probe_streak(timeline), 3)
        self.assertEqual(longest_bad_probe_streak(timeline[:4]), 2)
        self.assertEqual(longest_bad_probe_streak([("missing", True)] * 3), 3)

    def test_supplied_journey_denominators_and_eligible_unknown(self):
        w1 = journey_window(18, 2, 0)
        w2 = journey_window(17, 2, 1, unknown_eligibility=3, denied=2)
        self.assertEqual((w1["eligible"], w1["rate"]), (20, 0.10))
        self.assertEqual((w2["eligible"], w2["rate"]), (20, 0.10))
        self.assertEqual(w2["unknown_eligibility"], 3)
        self.assertEqual(w2["exclusions"], 2)
        self.assertTrue(journey_alert([w1, w2]))

    def test_strict_journey_threshold_and_minimum_volume_edges(self):
        exact_five_percent = journey_window(19, 1, 0)
        above_five_percent = journey_window(18, 2, 0)
        below_volume = journey_window(18, 2, 0)
        below_volume["eligible"] = 19
        self.assertFalse(journey_alert([exact_five_percent, exact_five_percent]))
        self.assertFalse(journey_alert([above_five_percent, below_volume]))
        self.assertTrue(journey_alert([above_five_percent, above_five_percent]))
        self.assertIsNone(journey_window(0, 0, 0)["rate"])

    def test_coverage_gap_is_separate_and_requires_two_incomplete_windows(self):
        self.assertFalse(coverage_alert([True, False]))
        self.assertTrue(coverage_alert([True, False, False]))
        self.assertFalse(coverage_alert([True, True, True]))

    def test_worked_decisions_and_independent_recovery_match_timeline(self):
        text = RUNBOOK.read_text()
        self.assertIn("Minutes 02–04 meet the", text)
        self.assertIn("Both consecutive windows exceed 5%", text)
        self.assertIn("Open a separate telemetry coverage follow-up after W4", text)
        self.assertIn("service investigation status remains independently governed", text.lower())
        for condition in ("Probe recovery", "journey recovery", "coverage recovery"):
            self.assertIn(condition, text)
        self.assertIn("W5", text)
        self.assertIn("W6", text)
        self.assertIn("does not enact a live clear", text)


if __name__ == "__main__":
    unittest.main()
