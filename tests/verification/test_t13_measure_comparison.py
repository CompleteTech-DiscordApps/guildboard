"""Synthetic examples for the maintenance aggregate comparison calculator."""

import json
from pathlib import Path
import subprocess
import sys
import unittest


ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts/verification/t13_measure_comparison.py"
sys.path.insert(0, str(SCRIPT.parent))
import t13_measure_comparison as calculator


def window(ref, start, end, failures=2, denominator=10):
    result = {
        "ref": ref,
        "measure": "launch failure rate",
        "unit": "attempt",
        "surface": "activity-launch",
        "cohort": "approved-example-cohort",
        "coverage": "all eligible launches",
        "retry_accounting": "each retry is a separate eligible attempt",
        "start": start,
        "end": end,
        "status": "observed",
        "failures": failures,
        "denominator": denominator,
    }
    return result


def pair():
    return {
        "baseline": window("example/baseline", "2026-01-01", "2026-01-07"),
        "comparison": window("example/comparison", "2026-01-08", "2026-01-14", 3, 20),
    }


class MeasureComparisonTests(unittest.TestCase):
    def test_rates_are_exact_and_population_sizes_may_differ(self):
        result = calculator.compare(pair())
        self.assertEqual(result, {
            "outcome": "comparable",
            "baseline_rate": "1/5",
            "comparison_rate": "3/20",
            "difference": "-1/20",
        })

    def test_measured_zero_failures_is_a_rate_not_missing(self):
        sample = pair()
        sample["comparison"]["failures"] = 0
        result = calculator.compare(sample)
        self.assertEqual(result["outcome"], "comparable")
        self.assertEqual(result["comparison_rate"], "0")
        self.assertEqual(result["difference"], "-1/5")

    def test_missing_suppressed_and_zero_denominator_are_distinct(self):
        for status, expected in (("missing", "missing_observation"), ("suppressed", "suppressed")):
            sample = pair()
            sample["comparison"] = {k: v for k, v in sample["comparison"].items()
                                    if k not in {"failures", "denominator"}}
            sample["comparison"]["status"] = status
            self.assertEqual(calculator.compare(sample), {"outcome": expected})
        sample = pair()
        sample["comparison"]["denominator"] = 0
        sample["comparison"]["failures"] = 0
        self.assertEqual(calculator.compare(sample), {"outcome": "zero_denominator"})

    def test_mismatched_definition_or_retry_accounting_is_not_comparable(self):
        for field, value in (("measure", "reconnect failure rate"),
                             ("retry_accounting", "retries are grouped by incident")):
            sample = pair()
            sample["comparison"][field] = value
            self.assertEqual(calculator.compare(sample), {"outcome": "incomparable"})

    def test_surface_cohort_and_coverage_must_match(self):
        for field, value in (("surface", "web"), ("cohort", "other-approved-cohort"),
                             ("coverage", "sampled launches")):
            sample = pair()
            sample["comparison"][field] = value
            self.assertEqual(calculator.compare(sample), {"outcome": "incomparable"})

    def test_overlapping_windows_and_duplicate_references_are_rejected(self):
        sample = pair()
        sample["comparison"]["start"] = "2026-01-07"
        self.assertEqual(calculator.compare(sample), {"outcome": "incomparable"})
        sample = pair()
        sample["comparison"]["ref"] = sample["baseline"]["ref"]
        self.assertEqual(calculator.compare(sample), {"outcome": "incomparable"})

    def test_unknown_fields_invalid_counts_and_invalid_dates_are_rejected_safely(self):
        invalids = []
        sample = pair()
        sample["comparison"]["private_note"] = "sensitive rejected data"
        invalids.append(sample)
        sample = pair()
        sample["comparison"]["failures"] = 21
        invalids.append(sample)
        sample = pair()
        sample["baseline"]["start"] = "not-a-date"
        invalids.append(sample)
        for item in invalids:
            with self.assertRaises(ValueError) as caught:
                calculator.compare(item)
            self.assertNotIn("sensitive rejected data", str(caught.exception))

    def test_cli_rejects_extra_fields_without_echoing_rejected_values(self):
        sample = pair()
        sample["comparison"]["private_note"] = "sensitive rejected data"
        process = subprocess.run(
            [sys.executable, "-I", str(SCRIPT)], input=json.dumps(sample), text=True,
            capture_output=True, cwd=ROOT, check=False,
        )
        self.assertNotEqual(process.returncode, 0)
        self.assertNotIn("sensitive rejected data", process.stdout + process.stderr)


if __name__ == "__main__":
    unittest.main()
