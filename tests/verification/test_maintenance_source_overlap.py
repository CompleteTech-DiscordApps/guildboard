"""Offline checks for the synthetic maintenance source overlap exercise."""

from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[2]
DOCUMENT = ROOT / "docs/verification/maintenance-source-overlap.md"


class MaintenanceSourceOverlapExercise(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = DOCUMENT.read_text(encoding="utf-8")

    def test_worked_bounds_and_corrected_trail_are_concrete(self):
        for expected in (
            "18 to 30 events",
            "4 + 7 = 11",
            "18 to 28 events",
            "superseded calculation",
            "0 <= I <= 12",
            "0 <= I <= 10",
        ):
            with self.subTest(expected=expected):
                self.assertIn(expected, self.text)

    def test_scenario_covers_retry_denominators_and_missing_intervals(self):
        for phrase in (
            "retry attempts",
            "different units and denominator definitions",
            "interval coverage is missing",
            "priority comparison unresolved",
            "mandatory hosting, release, security or recovery work",
        ):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase, self.text)

    def test_privacy_and_non_acceptance_limits_are_explicit(self):
        for phrase in (
            "synthetic exercise",
            "Do not collect or add person,",
            "approved public disclosure threshold",
            "No actual intake execution or acceptance is claimed",
        ):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase, self.text)

    def test_local_guide_references_resolve(self):
        targets = re.findall(r"\]\((\.\./[^)#]+)(?:#[^)]+)?\)", self.text)
        self.assertTrue(targets)
        for target in targets:
            path = (DOCUMENT.parent / target).resolve()
            with self.subTest(target=target):
                self.assertTrue(path.is_file(), f"missing local reference: {target}")


if __name__ == "__main__":
    unittest.main()
