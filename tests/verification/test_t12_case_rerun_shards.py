"""Synthetic checks for diagnostic reruns of the T12 regression matrix."""

import copy
import unittest

from scripts.verification import t12_regression_matrix as regression
from scripts.verification.t12_case_rerun_shards import build_rerun_manifest
from scripts.verification.t12_case_shards import MAX_CASES, MAX_WORKERS, merge_case_shards
from scripts.verification.t12_shard_assignment import build_manifest


CANDIDATE = "a" * 40
SOURCE = "original"
RERUN = "diagnostic"
G1, G3 = "GB-T13.G1", "GB-T13.G3"


def key(environment, gate, case):
    return {"row": "shared", "environment": environment, "gate": gate, "case": case}


def original(case, outcome):
    return {**case, "candidateSha": CANDIDATE, "runId": SOURCE, "outcome": outcome}


def submission(*cases):
    return {"candidateSha": CANDIDATE, "runId": RERUN, "workerId": "alpha",
            "observations": [{**case, "outcome": "pass"} for case in cases]}


class CaseRerunShardsTest(unittest.TestCase):
    def setUp(self):
        self.report = {"rows": [
            {"id": "shared", "environment": "hosted", "gates": [G1, G3],
             "casesByGate": {G1: ["launch", "auth"], G3: ["launch"]},
             "source": {"contract": "synthetic"}},
            {"id": "shared", "environment": "offline", "gates": [G1],
             "casesByGate": {G1: ["launch"]}},
        ]}
        self.passed = key("hosted", G1, "launch")
        self.failed = key("hosted", G3, "launch")
        self.auth = key("hosted", G1, "auth")
        self.offline = key("offline", G1, "launch")
        self.observations = [original(self.passed, "pass"), original(self.failed, "fail")]
        self.workers = [{"workerId": "alpha", "environments": ["hosted", "offline"]}]
        self.durations = [{**self.auth, "estimatedSeconds": 4},
                          {**self.offline, "estimatedSeconds": 4},
                          {**self.failed, "estimatedSeconds": 8}]

    def plan(self, **changes):
        inputs = dict(report=self.report, observations=self.observations,
                      workers=self.workers, estimated_durations=self.durations,
                      candidate_sha=CANDIDATE, source_run_id=SOURCE, rerun_id=RERUN)
        return build_rerun_manifest(**{**inputs, **changes})

    def test_mixed_gates_preserve_the_source_row_and_only_schedule_failed_and_missing(self):
        before = copy.deepcopy((self.report, self.observations, self.workers, self.durations))
        plan = self.plan()
        self.assertEqual(plan["selection"]["runId"], SOURCE)
        self.assertEqual(plan["selection"]["failed"],
                         [{**self.failed, "matrixRow": self.report["rows"][0]}])
        self.assertEqual(plan["selection"]["counts"], {"failed": 1, "missing": 2, "selected": 3})
        self.assertEqual(plan["omitted"], [self.passed])
        self.assertTrue(plan["ready"])
        self.assertEqual(plan["unassignable"], [])
        self.assertEqual(plan["manifest"], {
            "candidateSha": CANDIDATE, "runId": RERUN,
            "assignments": [{"workerId": "alpha", "cases": [self.auth, self.failed, self.offline]}],
        })
        merged = merge_case_shards(self.report, plan["manifest"],
                                   [submission(self.auth, self.failed, self.offline)])
        self.assertEqual(merged["accounting"], {
            "pending": [self.passed], "fullyObserved": [self.auth, self.failed, self.offline],
            "failed": [],
        })
        self.assertFalse(plan["establishesGateCoverage"])
        self.assertEqual(before, (self.report, self.observations, self.workers, self.durations))

    def test_no_work_after_all_passes_still_leaves_the_new_run_pending(self):
        cases = [self.auth, self.passed, self.failed, self.offline]
        plan = self.plan(observations=[original(case, "pass") for case in cases],
                         workers=[], estimated_durations=[])
        self.assertTrue(plan["ready"])
        self.assertEqual(plan["omitted"], cases)
        self.assertEqual(plan["unassignable"], [])
        self.assertEqual(plan["manifest"]["assignments"], [])
        merged = merge_case_shards(self.report, plan["manifest"], [])
        self.assertEqual(merged["accounting"], {"pending": cases, "fullyObserved": [], "failed": []})
        self.assertFalse(plan["establishesGateCoverage"])

    def test_unavailable_environment_is_distinct_from_deliberate_omission(self):
        plan = self.plan(workers=[{"workerId": "alpha", "environments": ["hosted"]}])
        self.assertFalse(plan["ready"])
        self.assertEqual(plan["omitted"], [self.passed])
        self.assertEqual(plan["unassignable"], [self.offline])
        merged = merge_case_shards(self.report, plan["manifest"], [submission(self.auth, self.failed)])
        self.assertEqual(merged["unassigned"], [self.passed, self.offline])
        self.assertEqual(merged["accounting"]["pending"], merged["unassigned"])

    def test_worker_and_duration_permutations_keep_longest_first_and_both_tie_breaks(self):
        workers = self.workers + [{"workerId": "beta", "environments": ["offline", "hosted"]}]
        durations = [dict(item, estimatedSeconds=4) for item in self.durations]
        plan = self.plan(workers=workers, estimated_durations=durations)
        self.assertEqual(plan["manifest"]["assignments"], [
            {"workerId": "alpha", "cases": [self.auth, self.offline]},
            {"workerId": "beta", "cases": [self.failed]},
        ])
        self.assertEqual(plan, self.plan(workers=workers[::-1], estimated_durations=durations[::-1],
                                         observations=self.observations[::-1]))
        full = self.durations + [{**self.passed, "estimatedSeconds": 99}]
        longest = self.plan(workers=workers)
        self.assertEqual(longest, self.plan(workers=workers[::-1], estimated_durations=full[::-1]))
        self.assertEqual(longest["manifest"]["assignments"], [
            {"workerId": "alpha", "cases": [self.failed]},
            {"workerId": "beta", "cases": [self.auth, self.offline]},
        ])

    def test_estimates_must_cover_requested_cases_even_if_no_worker_can_run_them(self):
        with self.assertRaisesRegex(ValueError, "do not cover"):
            self.plan(workers=[], estimated_durations=self.durations[1:])
        with self.assertRaisesRegex(ValueError, "do not cover"):
            build_manifest(self.report, CANDIDATE, RERUN, self.workers, self.durations)
        for extra in (self.durations[0], {**self.auth, "gate": G3, "estimatedSeconds": 1},
                      {**self.passed, "estimatedSeconds": float("nan")}):
            with self.subTest(extra=extra), self.assertRaises(ValueError):
                self.plan(estimated_durations=self.durations + [extra])

    def test_worker_and_full_matrix_bounds_still_apply(self):
        workers = [{"workerId": str(i), "environments": ["hosted"]} for i in range(MAX_WORKERS + 1)]
        with self.assertRaisesRegex(ValueError, "oversized workers"):
            self.plan(workers=workers)
        with self.assertRaisesRegex(ValueError, "duplicate worker ID"):
            self.plan(workers=self.workers * 2)
        with self.assertRaisesRegex(ValueError, "duplicate worker environment"):
            self.plan(workers=[{"workerId": "alpha", "environments": ["hosted", "hosted"]}])
        self.report["rows"][1]["casesByGate"][G1] = [str(i) for i in range(MAX_CASES - 2)]
        with self.assertRaisesRegex(ValueError, "oversized audited case set"):
            self.plan()

    def test_source_and_rerun_identities_must_match_their_own_observations(self):
        with self.assertRaisesRegex(ValueError, "distinct"):
            self.plan(rerun_id=SOURCE)
        full = self.durations + [{**self.passed, "estimatedSeconds": 2}]
        for changes in ({"source_run_id": RERUN, "rerun_id": SOURCE},
                        {"candidate_sha": "b" * 40}, {"rerun_id": ""}, {"rerun_id": "r" * 129},
                        {"source_run_id": "s" * 129, "observations": [], "estimated_durations": full}):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                self.plan(**changes)
        manifest = self.plan()["manifest"]
        for output in (dict(submission(self.failed), runId=SOURCE),
                       dict(submission(self.failed), candidateSha="b" * 40),
                       submission(self.passed)):
            with self.subTest(output=output), self.assertRaises(ValueError):
                merge_case_shards(self.report, manifest, [output])

    def test_partial_submission_leaves_other_assigned_and_omitted_cases_pending(self):
        manifest = self.plan()["manifest"]
        merged = merge_case_shards(self.report, manifest, [submission(self.auth)])
        self.assertEqual(merged["shards"], [
            {"workerId": "alpha", "status": "partial", "assigned": 3, "observed": 1}])
        self.assertEqual(merged["unassigned"], [self.passed])
        self.assertEqual(merged["accounting"], {
            "pending": [self.passed, self.failed, self.offline],
            "fullyObserved": [self.auth], "failed": [],
        })

    def test_all_missing_uses_full_assignment_but_grants_no_gate_coverage(self):
        report = regression.audit(regression.ROOT, regression.load(regression.ROOT, regression.MATRIX))
        environments = sorted({row["environment"] for row in report["rows"]})
        workers = [{"workerId": "alpha", "environments": environments}]
        full = [{"row": row["id"], "environment": row["environment"], "gate": gate,
                 "case": case, "estimatedSeconds": 1}
                for row in report["rows"] for gate in row["gates"] for case in row["casesByGate"][gate]]
        plan = self.plan(report=report, observations=[], workers=workers, estimated_durations=full)
        self.assertEqual(plan["omitted"], [])
        self.assertEqual(plan["manifest"],
                         build_manifest(report, CANDIDATE, RERUN, workers, full)["manifest"])
        output = submission(*plan["manifest"]["assignments"][0]["cases"])
        merged = merge_case_shards(report, plan["manifest"], [output])
        self.assertEqual(len(merged["accounting"]["fullyObserved"]), len(full))
        self.assertEqual({gate["status"] for gate in report["gates"].values()}, {"pending"})
        self.assertEqual(plan["evidenceLevel"], "synthetic diagnostic only")
        self.assertFalse(plan["establishesGateCoverage"])


if __name__ == "__main__":
    unittest.main()
