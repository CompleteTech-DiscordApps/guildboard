"""Synthetic, descriptive case-order diagnostics for GB-T12."""

from copy import deepcopy
import unittest

from scripts.verification.t12_case_order_sensitivity import analyze_case_order_sensitivity


SHA = "a" * 40
G1, G2 = "GB-T13.G1", "GB-T13.G2"
MATRIX = {"rows": [
    {"id": "suite", "environment": "linux", "gates": [G1, G2],
     "casesByGate": {G1: ["alpha", "beta"], G2: ["alpha"]}},
    {"id": "suite", "environment": "mac", "gates": [G1],
     "casesByGate": {G1: ["alpha", "beta"]}},
]}
DEFAULT_ORDER = object()


def key(case, gate=G1, environment="linux", row="suite"):
    return {"row": row, "environment": environment, "gate": gate, "case": case}


def schedule(run, worker="worker-a", order=DEFAULT_ORDER, outcomes=None, environment="linux"):
    cases = ([key("alpha", environment=environment), key("beta", environment=environment),
              key("alpha", gate=G2, environment=environment)] if environment == "linux" else
             [key("alpha", environment=environment), key("beta", environment=environment)])
    outcomes = outcomes or {}
    observations = [{"candidateSha": SHA, "runId": run, "row": item["row"],
                     "environment": environment, "gate": item["gate"], "case": item["case"],
                     "outcome": outcomes.get((item["gate"], item["case"]), "pass")}
                    for item in cases if outcomes.get((item["gate"], item["case"]), "pass") is not None]
    return {"candidateSha": SHA, "runId": run, "workerId": worker, "environment": environment,
            "order": cases if order is DEFAULT_ORDER else order, "observations": observations}


class CaseOrderSensitivityTest(unittest.TestCase):
    def test_balanced_permutations_report_counts_and_sample_sizes_without_inference(self):
        first = schedule("r1")
        second = schedule("r2", order=[key("beta"), key("alpha"), key("alpha", G2)])
        report = analyze_case_order_sensitivity(MATRIX, [first, second])
        alpha = [item for item in report["cases"] if item["case"] == "alpha" and item["gate"] == G1]
        self.assertEqual({(item["predecessor"]["kind"], item["predecessor"].get("case")):
                          (item["pass"], item["fail"], item["missing"], item["samples"])
                          for item in alpha}, {
            ("workerStart", None): (1, 0, 0, 1),
            ("case", "beta"): (1, 0, 0, 1),
        })
        self.assertEqual(report["missingOrderEvidence"], [])
        self.assertEqual(report["candidateSha"], SHA)

    def test_uniformly_failing_cases_remain_descriptive_counts(self):
        runs = [schedule(f"r{i}", outcomes={(G1, "alpha"): "fail",
                                                  (G1, "beta"): "fail", (G2, "alpha"): "fail"})
                for i in range(2)]
        report = analyze_case_order_sensitivity(MATRIX, runs)
        self.assertTrue(report["cases"])
        self.assertTrue(all(item["fail"] == item["samples"] and item["pass"] == 0
                            for item in report["cases"]))

    def test_duplicate_positions_and_incomplete_order_are_rejected(self):
        repeated = [key("alpha"), key("alpha"), key("alpha", G2)]
        with self.assertRaisesRegex(ValueError, "duplicate execution order"):
            analyze_case_order_sensitivity(MATRIX, [schedule("r1", order=repeated), schedule("r2")])
        with self.assertRaisesRegex(ValueError, "complete environment case set"):
            analyze_case_order_sensitivity(MATRIX, [schedule("r1", order=[key("alpha")]), schedule("r2")])

    def test_missing_observations_and_missing_order_evidence_are_separate(self):
        missing = schedule("r1", outcomes={(G1, "alpha"): None})
        no_order = schedule("r2", order=None)
        report = analyze_case_order_sensitivity(MATRIX, [missing, no_order])
        alpha_start = next(item for item in report["cases"]
                           if item["gate"] == G1 and item["case"] == "alpha"
                           and item["predecessor"]["kind"] == "workerStart")
        self.assertEqual((alpha_start["pass"], alpha_start["fail"], alpha_start["missing"],
                          alpha_start["samples"]), (0, 0, 1, 1))
        self.assertEqual(len(report["missingOrderEvidence"]), 3)
        self.assertEqual({item["outcome"] for item in report["missingOrderEvidence"]}, {"pass"})

    def test_workers_environments_and_same_named_gates_stay_isolated(self):
        runs = [schedule("r1", worker="left"), schedule("r2", worker="right"),
                schedule("r3", worker="left-mac", environment="mac"),
                schedule("r4", worker="right-mac", environment="mac")]
        original = deepcopy(runs)
        report = analyze_case_order_sensitivity(MATRIX, runs)
        self.assertEqual(runs, original)
        self.assertEqual({item["workerId"] for item in report["cases"]},
                         {"left", "right", "left-mac", "right-mac"})
        self.assertEqual({item["environment"] for item in report["cases"]}, {"linux", "mac"})
        linux_alpha = [item for item in report["cases"] if item["environment"] == "linux"
                       and item["case"] == "alpha"]
        self.assertEqual({item["gate"] for item in linux_alpha}, {G1, G2})
        self.assertTrue(all(item["samples"] == 1 for item in report["cases"]))

    def test_candidate_run_and_observation_identity_are_validated(self):
        invalid = schedule("r2")
        invalid["candidateSha"] = "b" * 40
        with self.assertRaisesRegex(ValueError, "mixed candidate"):
            analyze_case_order_sensitivity(MATRIX, [schedule("r1"), invalid])
        invalid = schedule("r2")
        invalid["observations"][0]["runId"] = "r1"
        with self.assertRaises(ValueError):
            analyze_case_order_sensitivity(MATRIX, [schedule("r1"), invalid])


if __name__ == "__main__":
    unittest.main()
