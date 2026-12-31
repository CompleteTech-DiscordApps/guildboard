"""Tests for independent T12 matrix run comparison."""

import unittest

from scripts.verification import t12_regression_matrix as regression
from scripts.verification import t12_run_comparison as comparison


class RunComparisonTest(unittest.TestCase):
    def setUp(self):
        self.report = {"rows": [
            {"id": "shared", "environment": "hosted-a",
             "gates": ["GB-T13.G1"], "casesByGate": {"GB-T13.G1": ["launch", "auth"]}},
            {"id": "shared", "environment": "hosted-b",
             "gates": ["GB-T13.G1"], "casesByGate": {"GB-T13.G1": ["launch"]}},
        ]}
        self.first_candidate = "a" * 40
        self.second_candidate = "b" * 40
        self.first_run = "run-first"
        self.second_run = "run-second"

    def obs(self, row, env, case, outcome, *, run=1):
        candidate, run_id = ((self.first_candidate, self.first_run) if run == 1
                             else (self.second_candidate, self.second_run))
        return {"candidateSha": candidate, "runId": run_id, "row": row,
                "environment": env, "gate": "GB-T13.G1", "case": case,
                "outcome": outcome}

    def compare(self, first, second):
        return comparison.compare_runs(
            self.report, first, second,
            first_candidate_sha=self.first_candidate, first_run_id=self.first_run,
            second_candidate_sha=self.second_candidate, second_run_id=self.second_run)

    def test_audited_matrix_missing_cases_are_accounted_without_credit_transfer(self):
        audited = regression.audit(regression.ROOT, regression.load(regression.ROOT, regression.MATRIX))
        result = comparison.compare_runs(
            audited, [], [], first_candidate_sha=self.first_candidate, first_run_id=self.first_run,
            second_candidate_sha=self.second_candidate, second_run_id=self.second_run)
        total = sum(len(row["casesByGate"][gate]) for row in audited["rows"]
                    for gate in row["gates"])
        self.assertEqual(result["totalCases"], total)
        self.assertEqual(result["runs"]["first"]["totals"],
                         {"missing": total, "failed": 0, "passed": 0})
        self.assertEqual(result["runs"]["second"]["totals"],
                         {"missing": total, "failed": 0, "passed": 0})

    def test_shared_case_is_joined_by_environment_and_reports_stable_totals(self):
        first = [self.obs("shared", "hosted-a", "launch", "pass"),
                 self.obs("shared", "hosted-b", "launch", "fail")]
        second = [self.obs("shared", "hosted-a", "launch", "pass", run=2),
                  self.obs("shared", "hosted-b", "launch", "pass", run=2)]
        result = self.compare(first, second)
        self.assertEqual(result["totalCases"], 3)
        self.assertEqual(result["runs"]["first"]["totals"],
                         {"missing": 1, "failed": 1, "passed": 1})
        self.assertEqual(result["runs"]["second"]["totals"],
                         {"missing": 1, "failed": 0, "passed": 2})
        self.assertEqual(result["changes"]["fixedFailures"]["count"], 1)
        self.assertEqual(result["changes"]["fixedFailures"]["keys"][0]["environment"], "hosted-b")
        self.assertEqual(result["transitions"][5]["from"], "failed")
        self.assertEqual(result["transitions"][5]["to"], "passed")

    def test_reversing_runs_transposes_transitions_without_changing_case_total(self):
        first = [self.obs("shared", "hosted-a", "launch", "fail")]
        second = [self.obs("shared", "hosted-a", "launch", "pass", run=2)]
        forward = self.compare(first, second)
        reverse = comparison.compare_runs(
            self.report, second, first,
            first_candidate_sha=self.second_candidate, first_run_id=self.second_run,
            second_candidate_sha=self.first_candidate, second_run_id=self.first_run)
        self.assertEqual(forward["totalCases"], reverse["totalCases"])
        self.assertEqual(forward["transitions"][5]["count"], reverse["transitions"][7]["count"])
        self.assertEqual(forward["changes"]["fixedFailures"]["count"], 1)
        self.assertEqual(reverse["changes"]["newFailures"]["count"], 1)

    def test_partial_rerun_separates_lost_coverage_new_failure_and_new_observation(self):
        first = [self.obs("shared", "hosted-a", "launch", "pass"),
                 self.obs("shared", "hosted-a", "auth", "fail"),
                 self.obs("shared", "hosted-b", "launch", "pass")]
        second = [self.obs("shared", "hosted-a", "auth", "fail", run=2)]
        result = self.compare(first, second)
        self.assertEqual(result["changes"]["lostCoverage"]["count"], 2)
        self.assertEqual(result["changes"]["newFailures"]["count"], 0)
        self.assertEqual(result["changes"]["newlyObserved"]["count"], 0)
        self.assertEqual(result["transitions"][6]["count"], 2)  # passed -> missing

        newly_seen = self.compare([], [self.obs("shared", "hosted-b", "launch", "fail", run=2)])
        self.assertEqual(newly_seen["changes"]["newlyObserved"]["count"], 1)
        self.assertEqual(newly_seen["changes"]["newFailures"]["count"], 1)

    def test_repeated_observations_and_mismatched_run_identity_are_rejected(self):
        item = self.obs("shared", "hosted-a", "launch", "pass")
        with self.assertRaisesRegex(ValueError, "duplicate observation key"):
            self.compare([item, item], [])
        wrong_candidate = dict(item, candidateSha="c" * 40)
        with self.assertRaisesRegex(ValueError, "observation run mismatch"):
            self.compare([wrong_candidate], [])
        wrong_run = dict(item, runId="other")
        with self.assertRaisesRegex(ValueError, "observation run mismatch"):
            self.compare([wrong_run], [])
        second_item = self.obs("shared", "hosted-a", "launch", "pass", run=2)
        with self.assertRaisesRegex(ValueError, "observation run mismatch"):
            self.compare([], [dict(second_item, candidateSha=self.first_candidate)])
        with self.assertRaisesRegex(ValueError, "observation run mismatch"):
            self.compare([], [dict(second_item, runId=self.first_run)])
        with self.assertRaisesRegex(ValueError, "run IDs must be distinct"):
            comparison.compare_runs(self.report, [], [],
                                    first_candidate_sha=self.first_candidate, first_run_id="same",
                                    second_candidate_sha=self.second_candidate, second_run_id="same")


if __name__ == "__main__":
    unittest.main()
