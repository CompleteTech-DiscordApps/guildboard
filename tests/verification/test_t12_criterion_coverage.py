"""Synthetic coverage checks for caller-supplied T12 criterion reviews."""

import unittest

from scripts.verification.t12_criterion_coverage import assess_coverage


class CriterionCoverageTests(unittest.TestCase):
    def test_reports_each_criterion_environment_pair_separately(self):
        result = assess_coverage(
            criteria=[{"id": "1.1.1", "level": "A", "manual_required": True}],
            environments=["desktop", "mobile"],
            dispositions=[
                {
                    "criterion_id": "1.1.1",
                    "environment": "desktop",
                    "status": "observed",
                    "reviewed": True,
                    "evidence": [
                        {"kind": "automated", "reference": "scan-1"},
                        {"kind": "manual", "reference": "review-1"},
                    ],
                }
            ],
        )
        self.assertEqual(result["missing_criteria"], [{"criterion_id": "1.1.1", "environment": "mobile"}])
        self.assertEqual(result["manual_evidence"], [{"criterion_id": "1.1.1", "environment": "desktop", "reference": "review-1"}])
        self.assertEqual(result["automated_evidence"], [{"criterion_id": "1.1.1", "environment": "desktop", "reference": "scan-1"}])
        self.assertEqual(result["missing_manual_evidence"], [{"criterion_id": "1.1.1", "environment": "mobile"}])

    def test_automated_scan_does_not_satisfy_required_manual_observation(self):
        result = assess_coverage(
            criteria=[{"id": "2.4.7", "level": "AA", "manual_required": True}],
            environments=["desktop"],
            dispositions=[{
                "criterion_id": "2.4.7", "environment": "desktop", "status": "observed",
                "reviewed": True, "evidence": [{"kind": "automated", "reference": "axe-run"}],
            }],
        )
        self.assertEqual(result["missing_criteria"], [])
        self.assertEqual(result["missing_manual_evidence"], [{"criterion_id": "2.4.7", "environment": "desktop"}])
        self.assertEqual(result["automated_evidence"][0]["reference"], "axe-run")
        self.assertEqual(result["manual_evidence"], [])

    def test_duplicate_and_conflicting_dispositions_are_reported(self):
        base = {"criterion_id": "1.4.3", "environment": "desktop", "reviewed": True, "evidence": []}
        result = assess_coverage(
            criteria=[{"id": "1.4.3", "level": "AA", "manual_required": False}],
            environments=["desktop"],
            dispositions=[
                {**base, "status": "observed"},
                {**base, "status": "observed"},
                {**base, "status": "excluded", "rationale_ref": {"criterion_id": "1.4.3", "reference": "r-1"}},
            ],
        )
        key = {"criterion_id": "1.4.3", "environment": "desktop"}
        self.assertEqual(result["duplicate_dispositions"], [{**key, "status": "observed", "count": 2}])
        self.assertEqual(result["conflicting_dispositions"], [{**key, "statuses": ["excluded", "observed"]}])

    def test_unreviewed_and_unreferenced_exclusions_are_separate(self):
        result = assess_coverage(
            criteria=[{"id": "1.2.1", "level": "A", "manual_required": True}],
            environments=["desktop", "mobile"],
            dispositions=[
                {"criterion_id": "1.2.1", "environment": "desktop", "status": "excluded", "reviewed": False,
                 "rationale_ref": {"criterion_id": "1.2.1", "reference": "r-1"}, "evidence": []},
                {"criterion_id": "1.2.1", "environment": "mobile", "status": "excluded", "reviewed": True,
                 "rationale_ref": {"criterion_id": "1.2.2", "reference": "wrong-criterion"}, "evidence": []},
            ],
        )
        self.assertEqual(result["unreviewed_exclusions"], [{"criterion_id": "1.2.1", "environment": "desktop"}])
        self.assertEqual(result["exclusions_missing_rationale"], [{"criterion_id": "1.2.1", "environment": "mobile"}])

    def test_unknown_criterion_is_reported_without_becoming_registry_coverage(self):
        result = assess_coverage(
            criteria=[{"id": "1.1.1", "level": "A", "manual_required": False}],
            environments=["desktop"],
            dispositions=[{"criterion_id": "9.9.9", "environment": "desktop", "status": "observed",
                           "reviewed": True, "evidence": []}],
        )
        self.assertEqual(result["unknown_criteria"], [{"criterion_id": "9.9.9", "environment": "desktop"}])
        self.assertEqual(result["missing_criteria"], [{"criterion_id": "1.1.1", "environment": "desktop"}])

    def test_empty_registry_returns_empty_coverage_without_a_verdict(self):
        result = assess_coverage(criteria=[], environments=["desktop"], dispositions=[])
        self.assertEqual(result, {
            "missing_criteria": [], "duplicate_criteria": [], "unknown_criteria": [],
            "unknown_environments": [], "duplicate_dispositions": [], "conflicting_dispositions": [],
            "unreviewed_exclusions": [], "exclusions_missing_rationale": [],
            "manual_evidence": [], "automated_evidence": [], "missing_manual_evidence": [],
        })

    def test_duplicate_registry_criteria_are_reported(self):
        result = assess_coverage(
            criteria=[{"id": "1.1.1", "level": "A", "manual_required": False}] * 2,
            environments=[], dispositions=[],
        )
        self.assertEqual(result["duplicate_criteria"], [{"criterion_id": "1.1.1", "count": 2}])

    def test_rejects_malformed_caller_data(self):
        with self.assertRaises(ValueError):
            assess_coverage(criteria=[{"id": "1.1.1", "level": "A", "manual_required": "yes"}],
                            environments=[], dispositions=[])
        with self.assertRaises(ValueError):
            assess_coverage(criteria=[], environments=["desktop", "desktop"], dispositions=[])


if __name__ == "__main__":
    unittest.main()
