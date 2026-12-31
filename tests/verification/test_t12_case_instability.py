"""Synthetic repeated-run evidence for GB-T12.04.02.T1."""

from copy import deepcopy
import unittest

from scripts.verification import t12_case_instability as instability
from scripts.verification import t12_regression_matrix as regression


SHA = "a" * 40
G1, G2 = "GB-T13.G1", "GB-T13.G2"
KEY = {"row": "start", "environment": "one", "gate": G1, "case": "launch"}
MATRIX = {"rows": [{"id": "start", "environment": "one", "gates": [G1],
                    "casesByGate": {G1: ["launch"]}}]}


def series(*outcomes):
    runs = []
    for sequence, outcome in enumerate(outcomes):
        identity = {"candidateSha": SHA, "runId": f"run-{sequence}"}
        items = [] if outcome is None else [{**identity, **KEY, "outcome": outcome}]
        runs.append({**identity, "sequence": sequence, "observations": items})
    return runs


def case(*outcomes):
    return instability.analyze_case_instability(MATRIX, series(*outcomes))["cases"][0]


class CaseInstabilityTest(unittest.TestCase):
    def test_alternating_failure_retains_both_changes_and_latest_failure(self):
        result = case("fail", "pass", "fail")
        self.assertEqual(result["counts"], {"passed": 1, "failed": 2, "missing": 0})
        self.assertEqual(result["pattern"], "intermittent")
        self.assertTrue(result["unresolvedFailure"])
        self.assertEqual(result["transitions"], [
            {"fromRunId": "run-0", "toRunId": "run-1", "from": "failed", "to": "passed",
             "missingBetween": 0},
            {"fromRunId": "run-1", "toRunId": "run-2", "from": "passed", "to": "failed",
             "missingBetween": 0},
        ])

    def test_persistent_regression_has_same_counts_but_different_history(self):
        result = case("pass", "fail", "fail")
        self.assertEqual(result["counts"], case("fail", "pass", "fail")["counts"])
        self.assertEqual(result["pattern"], "persistentRegression")
        self.assertTrue(result["unresolvedFailure"])
        self.assertEqual([(t["from"], t["to"]) for t in result["transitions"]],
                         [("passed", "failed"), ("failed", "failed")])

    def test_missing_observations_do_not_invent_a_change_or_clear_a_failure(self):
        result = case(None, "fail", None, "fail", None)
        self.assertEqual(result["counts"], {"passed": 0, "failed": 2, "missing": 3})
        self.assertEqual(result["statuses"], ["missing", "failed", "missing", "failed", "missing"])
        self.assertEqual(result["missingRunIds"], ["run-0", "run-2", "run-4"])
        self.assertEqual(result["transitions"], [
            {"fromRunId": "run-1", "toRunId": "run-3", "from": "failed", "to": "failed",
             "missingBetween": 1}])
        self.assertTrue(result["unresolvedFailure"])
        self.assertEqual(result["pattern"], "alwaysFailed")
        self.assertEqual(case("pass", "fail", None)["pattern"], "regression")
        self.assertTrue(case("pass", "fail", None)["unresolvedFailure"])

    def test_only_an_observed_pass_clears_the_failure_and_the_gap_remains(self):
        result = case("fail", None, "pass")
        self.assertEqual(result["pattern"], "recovery")
        self.assertFalse(result["unresolvedFailure"])
        self.assertEqual(result["missingRunIds"], ["run-1"])
        self.assertEqual(result["transitions"], [
            {"fromRunId": "run-0", "toRunId": "run-2", "from": "failed", "to": "passed",
             "missingBetween": 1}])

    def test_one_or_no_observations_cannot_establish_a_trend(self):
        for outcome, pattern in ((None, "unobserved"), ("pass", "singleObservation"),
                                 ("fail", "singleObservation")):
            with self.subTest(outcome=outcome):
                result = case(None, outcome, None)
                self.assertEqual(result["pattern"], pattern)
                self.assertEqual(result["transitions"], [])
                self.assertEqual(result["unresolvedFailure"], outcome == "fail")

    def test_reused_labels_are_independent_across_rows_gates_environments_and_cases(self):
        matrix = {"rows": [
            {"id": "start", "environment": "two", "gates": [G1], "casesByGate": {G1: ["launch"]}},
            {"id": "start", "environment": "one", "gates": [G2, G1],
             "casesByGate": {G2: ["launch"], G1: ["launch", "auth"]}},
            {"id": "other", "environment": "one", "gates": [G1], "casesByGate": {G1: ["launch"]}},
        ]}
        runs = series("pass", "fail", "pass")
        for run in runs:
            item = run["observations"][0]
            run["observations"].extend([dict(item, environment="two", outcome="fail"),
                                        dict(item, gate=G2, outcome="pass")])
        runs[0]["observations"].append(dict(runs[0]["observations"][0], row="other"))
        original = deepcopy((matrix, runs))
        report = instability.analyze_case_instability(matrix, runs)
        self.assertEqual((matrix, runs), original)
        self.assertEqual(report["candidateSha"], SHA)
        self.assertEqual(report["totalCases"], 5)
        self.assertEqual(report["runs"][1], {"runId": "run-1", "sequence": 1,
                                             "totals": {"passed": 1, "failed": 2, "missing": 2}})
        self.assertEqual([(c["row"], c["environment"], c["gate"], c["case"], c["pattern"])
                          for c in report["cases"]], [
            ("other", "one", G1, "launch", "singleObservation"),
            ("start", "one", G1, "auth", "unobserved"),
            ("start", "one", G1, "launch", "intermittent"),
            ("start", "one", G2, "launch", "alwaysPassed"),
            ("start", "two", G1, "launch", "alwaysFailed"),
        ])
        matrix["rows"].reverse()
        for run in runs:
            run["observations"].reverse()
        self.assertEqual(instability.analyze_case_instability(matrix, runs), report)

    def test_checked_in_audited_matrix_keeps_every_unobserved_key(self):
        matrix = regression.audit(regression.ROOT, regression.load(regression.ROOT, regression.MATRIX))
        report = instability.analyze_case_instability(matrix, series(None, None))
        expected = sorted((r["id"], r["environment"], g, c) for r in matrix["rows"]
                          for g in r["gates"] for c in r["casesByGate"][g])
        self.assertEqual([(c["row"], c["environment"], c["gate"], c["case"])
                          for c in report["cases"]], expected)
        for item in report["cases"]:
            self.assertEqual(item["missingRunIds"], ["run-0", "run-1"])

    def test_run_bounds_and_sequence_order_are_explicit(self):
        runs = series(*(["pass"] * instability.MAX_RUNS))
        report = instability.analyze_case_instability(MATRIX, runs)
        self.assertEqual([r["runId"] for r in report["runs"]], [r["runId"] for r in runs])
        oversized = series(*([None] * (instability.MAX_RUNS + 1)))
        for bad in ([], runs[:1], oversized, tuple(runs), list(reversed(runs))):
            with self.assertRaises(ValueError):
                instability.analyze_case_instability(MATRIX, bad)

    def test_reject_invalid_t12_identities_and_non_integer_sequences(self):
        for changes in ({"candidateSha": "short"}, {"runId": "two words"}, {"sequence": True}):
            runs = series(None, None)
            runs[1].update(changes)
            if "candidateSha" in changes:
                runs[0].update(changes)
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                instability.analyze_case_instability(MATRIX, runs)

    def test_oversized_case_set_rejected_even_when_no_observations_arrive(self):
        matrix = deepcopy(MATRIX)
        matrix["rows"][0]["casesByGate"][G1] = [
            str(i) for i in range(instability.MAX_OBSERVATIONS + 1)
        ]
        with self.assertRaisesRegex(ValueError, "oversized audited case set"):
            instability.analyze_case_instability(matrix, series(None, None))

    def test_reject_invalid_order_identity_and_mixed_candidates_even_for_empty_runs(self):
        for changes in ({"sequence": 1}, {"sequence": 0}, {"sequence": True}, {"sequence": 2.0},
                        {"sequence": "2"}, {"runId": "run-0"}, {"candidateSha": "b" * 40},
                        {"runId": ""}, {"timestamp": 10}, {"observations": None}):
            runs = series(None, None, None)
            runs[2].update(changes)
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                instability.analyze_case_instability(MATRIX, runs)
        runs = series(None, None)
        del runs[1]["sequence"]
        with self.assertRaises(ValueError):
            instability.analyze_case_instability(MATRIX, runs)

    def test_accounting_rejects_duplicate_or_misbound_observations_in_later_runs(self):
        for changes in ({}, {"candidateSha": "b" * 40}, {"runId": "run-0"}, {"gate": G2},
                        {"environment": "two"}, {"case": "unknown"}, {"outcome": "pending"}):
            runs = series("pass", "fail", "pass")
            items = runs[-1]["observations"]
            if changes:
                items[0].update(changes)
            else:
                items.append(items[0])
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                instability.analyze_case_instability(MATRIX, runs)


if __name__ == "__main__":
    unittest.main()
