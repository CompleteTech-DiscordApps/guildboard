"""Deterministic fixture tests for experimental GB-T12 baseline review."""

import unittest
from datetime import datetime, timedelta, timezone

from scripts.verification.t12_baseline_review import (
    PROPOSED_WORKLOAD,
    review_baselines,
)


UTC = timezone.utc
BASE = datetime(2026, 12, 30, 12, 0, tzinfo=UTC)


def stamp(seconds):
    return (BASE + timedelta(seconds=seconds)).isoformat().replace("+00:00", "Z")


def run(run_id, *, warmup=60, steady=900, commands=10_000, workload=None,
        calibration=None, outcomes=("success", "loss")):
    rows = []
    for index, outcome in enumerate(outcomes):
        offered = warmup + min(index, max(0, steady - 1))
        rows.append({
            "offered_at": stamp(offered),
            "started_at": stamp(offered + 0.1),
            "completed_at": stamp(offered + 0.2),
            "outcome": outcome,
            "metrics_ms": {"ack": 12 + index},
        })
    return {
        "run_id": run_id,
        "run_started_at": stamp(0),
        "warmup_ended_at": stamp(warmup),
        "run_ended_at": stamp(warmup + steady),
        "workload": PROPOSED_WORKLOAD.copy() if workload is None else workload,
        "measured_new_commands": commands,
        "calibration": calibration or {
            "method": "synthetic-clock-offset",
            "reference": "fixture-reference-1",
            "error_ms": 0.25,
        },
        "observations": rows,
    }


class BaselineReviewTests(unittest.TestCase):
    def test_exact_minimums_are_eligible_and_counts_are_retained(self):
        report = review_baselines({"runs": [run(f"r{i}") for i in range(3)]})
        self.assertEqual(report["evidence_level"], "experimental")
        self.assertEqual(report["repetition_issues"], [])
        for item in report["runs"]:
            self.assertTrue(item["eligible_repetition"])
            self.assertEqual(item["warmup_seconds"], 60)
            self.assertEqual(item["steady_seconds"], 900)
            self.assertEqual(item["measured_new_commands"], 10_000)
            self.assertEqual(item["statistics"]["offered"], 2)
            self.assertEqual(item["statistics"]["outcomes"]["loss"], 1)

    def test_one_short_repetition_is_not_hidden_by_two_large_runs(self):
        runs = [run("short", steady=899, commands=9_999),
                run("long-a", steady=3_600, commands=40_000),
                run("long-b", steady=3_600, commands=40_000)]
        result = review_baselines({"runs": runs})
        first = result["runs"][0]
        self.assertEqual(first["issues"], [
            "insufficient_steady_time", "insufficient_measured_new_commands"
        ])
        self.assertFalse(first["eligible_repetition"])
        self.assertTrue(all(item["eligible_repetition"] for item in result["runs"][1:]))
        self.assertEqual([item["steady_seconds"] for item in result["runs"]],
                         [899, 3_600, 3_600])

    def test_duplicate_run_ids_and_mixed_profiles_are_reported_per_run(self):
        mixed = PROPOSED_WORKLOAD.copy()
        mixed["viewers"] = 8
        result = review_baselines({"runs": [
            run("same"), run("same"), run("other", workload=mixed)
        ]})
        self.assertIn("duplicate_run_id", result["runs"][1]["issues"])
        self.assertIn("incomparable_workload", result["runs"][2]["issues"])
        self.assertEqual(result["runs"][2]["workload"]["viewers"], 8)

    def test_short_warmup_and_missing_calibration_are_not_qualified(self):
        broken = run("broken", warmup=59, calibration={"method": "", "error_ms": None})
        item = review_baselines({"runs": [broken]})["runs"][0]
        self.assertIn("short_warmup", item["issues"])
        self.assertIn("missing_calibration", item["issues"])

    def test_insufficient_repetitions_remain_visible(self):
        result = review_baselines({"runs": [run("only-one")]})
        self.assertEqual(result["repetition_issues"], ["insufficient_independent_repetitions"])
        self.assertTrue(result["runs"][0]["eligible_repetition"])
        self.assertEqual(result["operational_slo_decisions"], "pending")
        self.assertEqual(result["actual_environment_verification"], "pending")


if __name__ == "__main__":
    unittest.main()
