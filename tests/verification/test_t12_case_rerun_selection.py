"""Focused synthetic tests for deterministic T12 case rerun selection."""

import unittest

from scripts.verification import t12_case_rerun_selection as reruns


class CaseRerunSelectionTest(unittest.TestCase):
    def setUp(self):
        self.report = {"rows": [
            {"id": "shared", "environment": "hosted-b",
             "gates": ["GB-T13.G1"],
             "casesByGate": {"GB-T13.G1": ["launch", "auth"]},
             "source": {"contract": "synthetic-b"}},
            {"id": "shared", "environment": "hosted-a",
             "gates": ["GB-T13.G1", "GB-T13.G3"],
             "casesByGate": {"GB-T13.G1": ["launch"], "GB-T13.G3": ["launch"]},
             "source": {"contract": "synthetic-a"}},
        ]}
        self.candidate = "a" * 40
        self.run = "synthetic-run-1"

    def obs(self, row, environment, gate, case, outcome, *, candidate=None, run=None):
        return {"candidateSha": candidate or self.candidate,
                "runId": run or self.run, "row": row,
                "environment": environment, "gate": gate,
                "case": case, "outcome": outcome}

    def select(self, observations):
        return reruns.select_case_reruns(self.report, observations,
                                         candidate_sha=self.candidate, run_id=self.run)

    def test_duplicate_case_names_across_gates_keep_full_identity_and_row(self):
        result = self.select([self.obs("shared", "hosted-a", "GB-T13.G1", "launch", "fail"),
                              self.obs("shared", "hosted-a", "GB-T13.G3", "launch", "pass")])
        self.assertEqual(result["counts"], {"failed": 1, "missing": 2, "selected": 3})
        self.assertEqual(result["failed"][0]["gate"], "GB-T13.G1")
        self.assertEqual(result["failed"][0]["case"], "launch")
        self.assertEqual(result["failed"][0]["matrixRow"], self.report["rows"][1])
        self.assertEqual(result["sourceAccounting"]["fullyObserved"], [
            {"row": "shared", "environment": "hosted-a", "gate": "GB-T13.G3", "case": "launch"}])

    def test_unrelated_candidate_or_run_observation_is_rejected(self):
        for observation in (
            self.obs("shared", "hosted-a", "GB-T13.G1", "launch", "fail", candidate="b" * 40),
            self.obs("shared", "hosted-a", "GB-T13.G1", "launch", "fail", run="other-run"),
        ):
            with self.subTest(observation=observation), self.assertRaisesRegex(
                    ValueError, "observation run mismatch"):
                self.select([observation])

    def test_conflicting_duplicate_observations_are_rejected(self):
        failed = self.obs("shared", "hosted-a", "GB-T13.G1", "launch", "fail")
        passed = dict(failed, outcome="pass")
        with self.assertRaisesRegex(ValueError, "duplicate observation key"):
            self.select([failed, passed])

    def test_partial_run_separates_failed_and_missing_and_groups_counts(self):
        result = self.select([
            self.obs("shared", "hosted-b", "GB-T13.G1", "launch", "pass"),
            self.obs("shared", "hosted-b", "GB-T13.G1", "auth", "fail"),
        ])
        self.assertEqual([item["case"] for item in result["failed"]], ["auth"])
        self.assertEqual([item["case"] for item in result["missing"]], ["launch", "launch"])
        self.assertEqual([item["environment"] for item in result["environments"]],
                         ["hosted-a", "hosted-b"])
        self.assertEqual(result["environments"][0]["counts"],
                         {"failed": 0, "missing": 2, "selected": 2})
        self.assertEqual(result["environments"][1]["counts"],
                         {"failed": 1, "missing": 0, "selected": 1})
        self.assertEqual(result["counts"]["selected"],
                         len(result["sourceAccounting"]["failed"])
                         + len(result["sourceAccounting"]["pending"]))
        self.assertEqual(result["sourceAccounting"]["rerunSelectionCounts"],
                         {"failed": 1, "missing": 2, "selected": 3})

    def test_fully_observed_run_has_no_reruns(self):
        observations = [self.obs(row["id"], row["environment"], gate, case, "pass")
                        for row in self.report["rows"]
                        for gate in row["gates"]
                        for case in row["casesByGate"][gate]]
        result = self.select(observations)
        self.assertEqual(result["failed"], [])
        self.assertEqual(result["missing"], [])
        self.assertEqual(result["environments"], [])
        self.assertEqual(result["counts"], {"failed": 0, "missing": 0, "selected": 0})

    def test_reordered_observations_produce_identical_output(self):
        observations = [self.obs("shared", "hosted-a", "GB-T13.G1", "launch", "fail"),
                        self.obs("shared", "hosted-b", "GB-T13.G1", "launch", "pass")]
        self.assertEqual(self.select(observations), self.select(list(reversed(observations))))

    def test_passes_are_not_carried_into_a_different_run(self):
        passing = self.obs("shared", "hosted-a", "GB-T13.G1", "launch", "pass")
        first = self.select([passing])
        next_run = reruns.select_case_reruns(
            self.report, [], candidate_sha=self.candidate, run_id="synthetic-run-2")
        self.assertEqual(first["sourceAccounting"]["fullyObserved"], [
            {"row": "shared", "environment": "hosted-a", "gate": "GB-T13.G1", "case": "launch"}])
        self.assertEqual(len(next_run["missing"]), 4)
        self.assertEqual(next_run["runId"], "synthetic-run-2")


if __name__ == "__main__":
    unittest.main()
