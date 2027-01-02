"""Offline arithmetic and input qualification for T12 RSS readings."""

from pathlib import Path
import sys
import unittest


ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/verification"))
from t12_drain_memory import InputError, analyze, compare


def pair(baseline=1_000, drained=1_100, **changes):
    item = {
        "comparisonId": "sample-1",
        "baseline": {
            "runId": "run-1",
            "producerPid": 42,
            "incarnationId": "start-a",
            "rssBytes": baseline,
        },
        "drained": {
            "runId": "run-1",
            "producerPid": 42,
            "incarnationId": "start-a",
            "rssBytes": drained,
        },
        "drainEvidence": {
            "status": "drained",
            "outstandingWork": 0,
            "evidence": "synthetic-observation-1",
        },
    }
    item.update(changes)
    return item


class DrainMemoryTests(unittest.TestCase):
    def test_equal_readings_are_complete_and_at_ceiling(self):
        result = compare(pair(100, 100))
        self.assertEqual(result["rawGrowthBytes"], 0)
        self.assertEqual(result["unexplainedGrowthBytes"], 0)
        self.assertTrue(result["ceilingMet"])

    def test_decrease_is_preserved_as_negative_growth(self):
        result = compare(pair(100, 90))
        self.assertEqual(result["rawGrowthBytes"], -10)
        self.assertEqual(result["unexplainedGrowthBytes"], -10)
        self.assertTrue(result["ceilingMet"])

    def test_exact_ten_percent_ceiling_passes_with_integer_comparison(self):
        self.assertTrue(compare(pair(10, 11))["ceilingMet"])

    def test_one_byte_over_ceiling_fails(self):
        result = compare(pair(10, 12))
        self.assertFalse(result["ceilingMet"])
        self.assertEqual(result["unexplainedGrowthBytes"], 2)

    def test_large_counts_do_not_round(self):
        baseline = 10**80 + 9
        exact_growth = baseline // 10
        self.assertTrue(compare(pair(baseline, baseline + exact_growth))["ceilingMet"])
        self.assertFalse(compare(pair(baseline, baseline + exact_growth + 1))["ceilingMet"])

    def test_evidence_backed_explanation_is_separate_from_raw_growth(self):
        result = compare(pair(explanation={"bytes": 40, "evidence": "counter-7"}))
        self.assertEqual(result["rawGrowthBytes"], 100)
        self.assertEqual(result["explainedGrowthBytes"], 40)
        self.assertEqual(result["unexplainedGrowthBytes"], 60)
        self.assertTrue(result["ceilingMet"])

    def test_unsupported_explanation_keeps_raw_growth_incomplete(self):
        result = compare(pair(explanation={"bytes": 101, "evidence": "too-large"}))
        self.assertEqual(result["reason"], "unsupported_explanation")
        self.assertEqual(result["rawGrowthBytes"], 100)
        self.assertIsNone(result["ceilingMet"])

    def test_missing_reading_is_visible(self):
        item = pair()
        item["drained"] = None
        self.assertEqual(compare(item)["reason"], "missing_reading")

    def test_incomplete_drain_is_not_compared(self):
        item = pair()
        item["drainEvidence"] = {
            "status": "draining",
            "outstandingWork": 1,
            "evidence": "synthetic-observation-2",
        }
        result = compare(item)
        self.assertEqual(result["reason"], "drain_unproven")
        self.assertIsNone(result["rawGrowthBytes"])

    def test_missing_drain_evidence_does_not_count_as_proof(self):
        item = pair()
        item["drainEvidence"] = {"status": "drained", "outstandingWork": 0}
        self.assertEqual(compare(item)["reason"], "drain_unproven")

    def test_mismatched_process_incarnation_and_run_are_incomplete(self):
        for field, value in (("incarnationId", "start-b"), ("producerPid", 43), ("runId", "run-2")):
            item = pair()
            item["drained"][field] = value
            with self.subTest(field=field):
                self.assertEqual(compare(item)["reason"], "process_or_run_mismatch")

    def test_boolean_is_not_an_integer_reading_or_version(self):
        item = pair()
        item["baseline"]["rssBytes"] = True
        self.assertEqual(compare(item)["reason"], "invalid_reading")
        with self.assertRaises(InputError):
            analyze({"version": True, "comparisons": []})

    def test_document_keeps_independent_incomplete_comparisons(self):
        result = analyze({"version": 1, "comparisons": [pair(), {"comparisonId": "absent"}]})
        self.assertEqual([row["status"] for row in result["comparisons"]], ["complete", "incomplete"])

    def test_invalid_document_and_excessive_comparison_count_reject(self):
        for document in (
            {"version": 2, "comparisons": []},
            {"version": 1, "comparisons": {}},
            {"version": 1, "comparisons": [None] * 10_001},
        ):
            with self.subTest(document_type=type(document["comparisons"])), self.assertRaises(InputError):
                analyze(document)


if __name__ == "__main__":
    unittest.main()
