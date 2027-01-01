"""Offline tests for the audited T12 issue impact lookup."""
import contextlib
import io
import unittest
from unittest.mock import patch

from scripts.verification import t12_issue_impact as impact
from scripts.verification import t12_regression_matrix as regression


class T12IssueImpactTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.report = regression.audit(regression.ROOT, regression.load(regression.ROOT, regression.MATRIX))

    def test_real_issue_query_keeps_direct_ownership_separate_from_requirement_references(self):
        result = impact.lookup(self.report, 300)
        self.assertEqual(result["issue"], 300)
        self.assertTrue(result["directRowOwnership"])
        self.assertGreaterEqual(len(result["requirementReferences"]), 2)
        self.assertTrue(all(reference["observations"] for reference in result["requirementReferences"]))
        self.assertTrue(all(
            observation["relationship"] == "requirement_reference"
            for reference in result["requirementReferences"]
            for observation in reference["observations"]
            if observation["row"] != result["directRowOwnership"][0]["row"]
        ))

    def test_requirement_reference_observations_keep_the_row_limitation(self):
        result = impact.lookup(self.report, 300)
        row_limitations = {
            (row["id"], row["environment"]): row["limitation"]
            for row in self.report["rows"]
        }
        observations = [
            observation
            for reference in result["requirementReferences"]
            for key in ("observations", "scopedObservations")
            for observation in reference[key]
        ]
        self.assertTrue(observations)
        for observation in observations:
            self.assertEqual(
                observation["limitation"],
                row_limitations[tuple(observation["row"])],
            )

    def test_multiple_gates_keep_their_own_case_sets(self):
        result = impact.lookup(self.report, 455)
        integrated = next(row for row in result["directRowOwnership"] if row["row"] == ["integrated", "hosted"])
        cases = {entry["gate"]: set(entry["cases"]) for entry in integrated["gates"]}
        self.assertEqual(set(cases), {"GB-T13.G1", "GB-T13.G3"})
        self.assertEqual(len(cases["GB-T13.G1"]), 12)
        self.assertEqual(len(cases["GB-T13.G3"]), 16)
        self.assertTrue(cases["GB-T13.G1"] < cases["GB-T13.G3"])

    def test_unknown_issue_returns_empty_lists(self):
        self.assertEqual(impact.lookup(self.report, 999999), {
            "issue": 999999, "directRowOwnership": [], "requirementReferences": [],
        })

    def test_malformed_issue_is_rejected_without_output(self):
        output, errors = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(output), contextlib.redirect_stderr(errors):
            status = impact.main(["41x"])
        self.assertEqual(status, 2)
        self.assertEqual(output.getvalue(), "")
        self.assertIn("Invalid issue number", errors.getvalue())

    def test_audit_failure_emits_no_partial_output(self):
        output, errors = io.StringIO(), io.StringIO()
        with patch.object(regression, "audit", side_effect=ValueError("synthetic audit failure")):
            with contextlib.redirect_stdout(output), contextlib.redirect_stderr(errors):
                status = impact.main(["417"])
        self.assertEqual(status, 1)
        self.assertEqual(output.getvalue(), "")
        self.assertIn("synthetic audit failure", errors.getvalue())


if __name__ == "__main__":
    unittest.main()
