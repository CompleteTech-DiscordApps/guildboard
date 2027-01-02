"""Focused offline tests for the T11/T12 workload-definition crosswalk."""

import unittest

from scripts.verification import t11_t12_profile_crosswalk as crosswalk


class ProfileCrosswalkTest(unittest.TestCase):
    def test_checked_in_candidates_keep_sources_and_report_unmatched_inputs(self):
        report = crosswalk.crosswalk()
        self.assertEqual(report["stable_id"], "GB-T11.02.02.T1")
        self.assertEqual(set(report["sources"]), {"t11", "t12", "matrix", "t12_matrix", "fixture"})
        self.assertTrue(report["unmatched_inputs"])
        self.assertIsNone(report["capacity_verdict"])
        self.assertFalse(report["shared_threshold_selected"])
        self.assertTrue(all(row["source"] for row in report["candidates"]))

    def test_not_specified_endpoint_is_reported_as_unmatched(self):
        report = crosswalk.crosswalk()
        unmatched = {(row["candidate"], row["field"]) for row in report["unmatched_inputs"]}
        self.assertIn(("t12-durable-ack", "endpoint"), unmatched)

    def test_peer_visibility_uses_matrix_send_boundary_and_clock_conditions(self):
        peer = next(row for row in crosswalk.CANDIDATES if row["id"] == "t12-peer-visibility")
        self.assertEqual(peer["source"], "docs/research/t12-validation-matrix.json")
        self.assertEqual(
            peer["endpoint"],
            "source send -> accepted peer projection; instrumented shared clock uncertainty; "
            "report clock error separately; do not subtract proxy/network time",
        )

    def test_matching_unresolved_inputs_remain_missing_in_comparison(self):
        candidate = crosswalk.CANDIDATES[4]
        result = crosswalk.compare(candidate, {**candidate, "id": "other"})
        self.assertEqual(result["status"], "unmatched")
        self.assertEqual(result["missing_fields"], ["endpoint", "cohort"])

    def test_changed_units_are_unmatched(self):
        left = {"id": "left", "metric": "latency", "endpoint": "a -> b", "unit": "ms",
                "window": "5m", "cohort": "all", "minimum_samples": 10}
        right = {**left, "id": "right", "unit": "s"}
        result = crosswalk.compare(left, right)
        self.assertEqual(result["status"], "unmatched")
        self.assertIn("unit", [item["field"] for item in result["differences"]])

    def test_missing_cohort_is_not_comparable(self):
        left = {"id": "left", "metric": "latency", "endpoint": "a -> b", "unit": "ms",
                "window": "5m", "cohort": "all", "minimum_samples": 10}
        right = {**left, "id": "right", "cohort": None}
        result = crosswalk.compare(left, right)
        self.assertEqual(result["status"], "unmatched")
        self.assertEqual(result["missing_fields"], ["cohort"])

    def test_similar_names_with_different_endpoints_do_not_match(self):
        left = {"id": "availability", "metric": "receipt", "endpoint": "ingress -> durable receipt available",
                "unit": "ms", "window": "5m", "cohort": "collaborative", "minimum_samples": 20}
        right = {**left, "id": "sender", "metric": "receipt", "endpoint": "submit -> receipt received by sender"}
        result = crosswalk.compare(left, right)
        self.assertEqual(result["status"], "unmatched")
        self.assertIn("endpoint", [item["field"] for item in result["differences"]])

    def test_exactly_comparable_synthetic_pair_matches_definitions_only(self):
        left = {"id": "synthetic-a", "metric": "peer observation", "endpoint": "submit -> peer observed",
                "unit": "ms", "window": "steady 5m", "cohort": "collaborative", "minimum_samples": 100}
        right = {**left, "id": "synthetic-b"}
        result = crosswalk.compare(left, right)
        self.assertEqual(result["status"], "comparable")
        self.assertEqual(result["differences"], [])
        self.assertFalse(result["thresholds_compared"])
        self.assertIsNone(result["capacity_verdict"])


if __name__ == "__main__":
    unittest.main()
