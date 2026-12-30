"""Focused tests for GB-T12.S1 per-gate case accounting."""
import copy
import unittest

from scripts.verification import t12_case_accounting as accounting
from scripts.verification import t12_regression_matrix as regression


class CaseAccountingTest(unittest.TestCase):
    def setUp(self):
        self.report = regression.audit(regression.ROOT, regression.load(regression.ROOT, regression.MATRIX))
        self.candidate = "a" * 40
        self.run = "synthetic-run-1"

    def observation(self, row, environment, gate, case, outcome="pass", *, candidate=None, run=None):
        return {"candidateSha": candidate or self.candidate, "runId": run or self.run,
                "row": row, "environment": environment, "gate": gate, "case": case,
                "outcome": outcome}

    def test_shared_row_uses_gate_specific_case_subsets(self):
        report = {"rows": [{"id": "shared", "environment": "hosted",
                            "gates": ["GB-T13.G1", "GB-T13.G3"],
                            "casesByGate": {"GB-T13.G1": ["auth", "write"],
                                            "GB-T13.G3": ["auth"]}}]}
        observations = [self.observation("shared", "hosted", "GB-T13.G1", "auth"),
                        self.observation("shared", "hosted", "GB-T13.G1", "write", "fail"),
                        self.observation("shared", "hosted", "GB-T13.G3", "auth")]
        result = accounting.account_cases(report, observations, candidate_sha=self.candidate, run_id=self.run)
        self.assertEqual(result["failed"], [{"row": "shared", "environment": "hosted",
                                             "gate": "GB-T13.G1", "case": "write"}])
        self.assertEqual(result["pending"], [])
        self.assertEqual(len(result["fullyObserved"]), 2)

    def test_partial_observations_preserve_pending_cases_when_another_fails(self):
        report = {"rows": [{"id": "row", "environment": "offline", "gates": ["GB-T13.G3"],
                            "casesByGate": {"GB-T13.G3": ["one", "two", "three"]}}]}
        result = accounting.account_cases(report,
            [self.observation("row", "offline", "GB-T13.G3", "one", "fail"),
             self.observation("row", "offline", "GB-T13.G3", "two")],
            candidate_sha=self.candidate, run_id=self.run)
        self.assertEqual([item["case"] for item in result["failed"]], ["one"])
        self.assertEqual([item["case"] for item in result["fullyObserved"]], ["two"])
        self.assertEqual([item["case"] for item in result["pending"]], ["three"])

    def test_rejects_duplicate_unknown_mismatched_and_cross_environment_keys(self):
        base = self.observation("integrated", "hosted", "GB-T13.G1", "activity-startup")
        substitutions = [
            ([base, dict(base)], "duplicate observation key"),
            ([self.observation("invented", "hosted", "GB-T13.G1", "activity-startup")],
             "unknown observation key"),
            ([self.observation("integrated", "offline", "GB-T13.G1", "activity-startup")],
             "unknown observation key or cross-environment substitution"),
            ([self.observation("integrated", "hosted", "GB-T13.G2", "activity-startup")],
             "unknown observation key or cross-environment substitution"),
            ([self.observation("integrated", "hosted", "GB-T13.G1", "activity-startup", candidate="b" * 40)],
             "observation run mismatch"),
            ([self.observation("integrated", "hosted", "GB-T13.G1", "activity-startup", run="other")],
             "observation run mismatch"),
        ]
        for observations, message in substitutions:
            with self.subTest(message=message, observations=observations), self.assertRaisesRegex(ValueError, message):
                accounting.account_cases(self.report, observations, candidate_sha=self.candidate, run_id=self.run)

    def test_checked_in_matrix_controls_known_row_gate_environment_and_case(self):
        expected = {(row["id"], row["environment"], gate, case)
                    for row in self.report["rows"] for gate in row["gates"]
                    for case in row["casesByGate"][gate]}
        result = accounting.account_cases(self.report, [], candidate_sha=self.candidate, run_id=self.run)
        self.assertEqual({(row["row"], row["environment"], row["gate"], row["case"])
                          for row in result["pending"]}, expected)
        bad = copy.deepcopy(self.report)
        bad["rows"][0]["casesByGate"][bad["rows"][0]["gates"][0]].append("invented")
        self.assertIn("invented", {item["case"] for item in accounting.account_cases(
            bad, [], candidate_sha=self.candidate, run_id=self.run)["pending"]})


if __name__ == "__main__":
    unittest.main()
