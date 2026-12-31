"""Focused tests for merging worker shards against the audited T12 matrix."""
import copy
import unittest

from scripts.verification import t12_case_accounting as accounting
from scripts.verification import t12_case_shards as shards
from scripts.verification import t12_regression_matrix as regression


class CaseShardMergeTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.report = regression.audit(regression.ROOT, regression.load(regression.ROOT, regression.MATRIX))
        cls.keys = sorted((row["id"], row["environment"], gate, case)
                          for row in cls.report["rows"] for gate in row["gates"]
                          for case in row["casesByGate"][gate])
        cls.candidate, cls.run_id = "a" * 40, "synthetic-shard-run"

    @staticmethod
    def record(key):
        return dict(zip(("row", "environment", "gate", "case"), key))

    @classmethod
    def manifest(cls, assignments):
        return {"candidateSha": cls.candidate, "runId": cls.run_id,
                "assignments": [{"workerId": worker,
                                 "cases": [cls.record(key) for key in keys]}
                                for worker, keys in assignments]}

    @classmethod
    def worker(cls, worker_id, observations, *, candidate=None, run=None):
        return {"workerId": worker_id, "candidateSha": candidate or cls.candidate,
                "runId": run or cls.run_id, "observations": observations}

    @staticmethod
    def observation(key, outcome="pass"):
        return {**CaseShardMergeTest.record(key), "outcome": outcome}

    def test_shuffled_arrivals_are_deterministic_and_match_one_complete_input(self):
        a, b = self.keys[::2], self.keys[1::2]
        a_obs = [self.observation(k, "fail" if i % 7 == 0 else "pass") for i, k in enumerate(a)]
        b_obs = [self.observation(k, "fail" if i % 5 == 0 else "pass") for i, k in enumerate(b)]
        result = shards.merge_case_shards(
            self.report, self.manifest([("worker-b", b), ("worker-a", a)]),
            [self.worker("worker-b", list(reversed(b_obs))), self.worker("worker-a", list(reversed(a_obs)))])
        combined = [self.observation(k, "fail" if i % 7 == 0 else "pass") for i, k in enumerate(a)]
        combined += [self.observation(k, "fail" if i % 5 == 0 else "pass") for i, k in enumerate(b)]
        expected = accounting.account_cases(self.report, [
            {"candidateSha": self.candidate, "runId": self.run_id, **item} for item in combined
        ], candidate_sha=self.candidate, run_id=self.run_id)
        self.assertEqual(result["accounting"], expected)
        self.assertEqual([s["workerId"] for s in result["shards"]], ["worker-a", "worker-b"])
        self.assertTrue(all(s["status"] == "complete" for s in result["shards"]))

    def test_missing_worker_shard_differs_from_submitted_empty_report(self):
        a, b = self.keys[:2]
        result = shards.merge_case_shards(
            self.report, self.manifest([("empty", [a]), ("missing", [b])]),
            [self.worker("empty", [])])
        self.assertEqual({s["workerId"]: s["status"] for s in result["shards"]},
                         {"empty": "empty", "missing": "missing"})
        pending = {tuple(item[k] for k in ("row", "environment", "gate", "case"))
                   for item in result["accounting"]["pending"]}
        self.assertTrue({a, b} <= pending)

    def test_rejects_overlapping_ownership_and_misplaced_results(self):
        a, b = self.keys[:2]
        with self.assertRaisesRegex(ValueError, "overlapping ownership"):
            shards.merge_case_shards(self.report, self.manifest([("a", [a]), ("b", [a])]), [])
        with self.assertRaisesRegex(ValueError, "not assigned"):
            shards.merge_case_shards(self.report, self.manifest([("a", [a])]),
                                     [self.worker("a", [self.observation(b)])])

    def test_rejects_assignments_outside_the_audited_matrix(self):
        invented = ("invented-row", "offline", "GB-T13.G1", "invented-case")
        with self.assertRaisesRegex(ValueError, "not in audited matrix"):
            shards.merge_case_shards(self.report, self.manifest([("a", [invented])]), [])

    def test_rejects_duplicate_worker_submissions_and_mixed_revisions(self):
        key = self.keys[0]
        manifest = self.manifest([("a", [key])])
        worker = self.worker("a", [self.observation(key)])
        with self.assertRaisesRegex(ValueError, "duplicate worker submission"):
            shards.merge_case_shards(self.report, manifest, [worker, copy.deepcopy(worker)])
        with self.assertRaisesRegex(ValueError, "worker identity mismatch"):
            shards.merge_case_shards(self.report, manifest, [self.worker("a", [], candidate="b" * 40)])
        with self.assertRaisesRegex(ValueError, "worker identity mismatch"):
            shards.merge_case_shards(self.report, manifest, [self.worker("a", [], run="other-run")])

    def test_omitted_environment_stays_unassigned_and_pending_while_failure_is_preserved(self):
        offline = next(k for k in self.keys if k[1] == "offline")
        hosted = next(k for k in self.keys if k[1] == "hosted")
        result = shards.merge_case_shards(
            self.report, self.manifest([("offline", [offline])]),
            [self.worker("offline", [self.observation(offline, "fail")])])
        self.assertIn(self.record(hosted), result["unassigned"])
        self.assertIn(self.record(hosted), result["accounting"]["pending"])
        self.assertIn(self.record(offline), result["accounting"]["failed"])

    def test_worker_count_is_bounded(self):
        manifest = self.manifest([])
        with self.assertRaisesRegex(ValueError, "oversized worker outputs"):
            shards.merge_case_shards(self.report, manifest, [{}] * (shards.MAX_WORKERS + 1))


if __name__ == "__main__":
    unittest.main()
