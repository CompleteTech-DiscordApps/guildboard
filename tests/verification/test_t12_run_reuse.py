"""Offline duplicate and conflicting run-token observations for T12 receipts."""
import hashlib
import json
import unittest

from scripts.verification.t12_run_reuse import build_index


def receipt(**changes):
    record = {
        "version": 1, "requirementId": "req-one", "gateRow": "offline",
        "environmentId": "env-one", "runId": "run-one",
        "executionState": "completed", "cleanup": "verified",
        "artifactSha256": hashlib.sha256(b"artifact-one").hexdigest(),
        "evidence": {
            "version": 1, "candidateSha": "a" * 40, "nativeIssue": 416,
            "scenarioIds": ["E01"], "method": "focused-test",
            "executedAt": "2026-12-30T12:00:00Z", "environment": "env-one",
            "artifactVersions": [{"artifactRef": "artifact-one", "version": "v1"}],
            "verifierRef": "verifier-one", "scope": "run-reuse",
            "evidenceClass": "fixture", "result": "pass",
            "limitations": "Synthetic receipt only", "artifactRef": "artifact-one",
            "findingDispositions": [],
        },
    }
    for path, value in changes.items():
        if "." in path:
            outer, inner = path.split(".", 1)
            record[outer][inner] = value
        else:
            record[path] = value
    if "evidence.environment" in changes and "environmentId" not in changes:
        record["environmentId"] = record["evidence"]["environment"]
    return record


def encode(record, pretty=False):
    if pretty:
        return json.dumps(record, indent=2, sort_keys=True).encode("ascii")
    return json.dumps(record, separators=(",", ":"), sort_keys=True).encode("ascii")


class T12RunReuseTests(unittest.TestCase):
    def test_identical_repeated_serialization_is_duplicate_not_conflict(self):
        raw = encode(receipt())
        indexed = build_index([raw, raw])
        self.assertEqual(len(indexed.runs), 1)
        run = indexed.runs[0]
        self.assertEqual(run["runId"], "run-one")
        self.assertFalse(run["conflict"])
        self.assertEqual(run["duplicateCount"], 1)
        self.assertEqual(indexed.rows_to_investigate, ())
        self.assertEqual(indexed.malformed_count, 0)

    def test_order_permutations_produce_the_same_index(self):
        records = [
            encode(receipt()),
            encode(receipt(**{"evidence.result": "fail"})),
            encode(receipt(**{"evidence.candidateSha": "b" * 40})),
        ]
        baseline = build_index(records)
        for permutation in (records[::-1], [records[1], records[0], records[2]],
                            [records[2], records[0], records[1]]):
            candidate = build_index(permutation)
            self.assertEqual(candidate.runs, baseline.runs)
            self.assertEqual(candidate.rows_to_investigate, baseline.rows_to_investigate)
            self.assertEqual(candidate.diagnostics, baseline.diagnostics)

    def test_pass_and_failure_are_both_retained_for_same_run_token(self):
        passed = receipt()
        failed = receipt(**{"executionState": "interrupted", "evidence.result": "fail"})
        indexed = build_index([encode(passed), encode(failed)])
        self.assertEqual(len(indexed.runs), 1)
        run = indexed.runs[0]
        self.assertTrue(run["conflict"])
        self.assertIn(("req-one", "offline"), indexed.rows_to_investigate)
        rendered = json.dumps(run, sort_keys=True)
        for value in ('"pass"', '"fail"', '"completed"', '"interrupted"'):
            self.assertIn(value, rendered)

    def test_distinct_rerun_can_share_artifact_without_identity_conflict(self):
        original = receipt()
        rerun = receipt(**{"runId": "run-two", "evidence.executedAt": "2026-12-30T12:01:00Z"})
        indexed = build_index([encode(original), encode(rerun)])
        self.assertEqual([run["runId"] for run in indexed.runs], ["run-one", "run-two"])
        self.assertTrue(all(not run["conflict"] for run in indexed.runs))
        self.assertEqual(indexed.rows_to_investigate, ())

    def test_supplied_artifact_bytes_are_checked_and_compared(self):
        first = receipt()
        second = receipt(**{
            "evidence.artifactRef": "artifact-two",
            "artifactSha256": hashlib.sha256(b"artifact-two").hexdigest(),
        })
        indexed = build_index(
            [encode(first), encode(second)],
            artifact_bytes={"artifact-one": b"artifact-one", "artifact-two": b"artifact-two"},
        )
        self.assertTrue(indexed.runs[0]["conflict"])
        self.assertEqual(indexed.rows_to_investigate, (("req-one", "offline"),))

        mismatch = build_index([encode(first)], artifact_bytes={"artifact-one": b"wrong bytes"})
        self.assertEqual(mismatch.runs, ())
        self.assertEqual(mismatch.malformed_count, 1)
        self.assertEqual(mismatch.diagnostics, ("INVALID_ARTIFACT",))

    def test_conflicting_bindings_mark_rows_for_investigation(self):
        base = receipt()
        differences = (
            {"evidence.candidateSha": "c" * 40},
            {"evidence.environment": "env-two"},
            {"evidence.result": "fail"},
            {"cleanup": "failed"},
            {"artifactSha256": hashlib.sha256(b"artifact-two").hexdigest()},
        )
        for change in differences:
            with self.subTest(change=change):
                changed = receipt(**change)
                indexed = build_index([encode(base), encode(changed)])
                self.assertEqual(len(indexed.runs), 1)
                self.assertTrue(indexed.runs[0]["conflict"])
                self.assertEqual(indexed.rows_to_investigate, (("req-one", "offline"),))

    def test_conflict_across_rows_marks_every_registered_row(self):
        first = receipt()
        second = receipt(**{"requirementId": "req-two", "gateRow": "local",
                            "evidence.candidateSha": "c" * 40})
        indexed = build_index([encode(second), encode(first)])

        self.assertTrue(indexed.runs[0]["conflict"])
        self.assertEqual(indexed.rows_to_investigate,
                         (("req-one", "offline"), ("req-two", "local")))

    def test_malformed_input_does_not_hide_valid_observation_and_is_redacted(self):
        good = encode(receipt())
        secret = "sensitive-run-token-should-not-appear"
        malformed = b'{"runId":"' + secret.encode("ascii") + b'","version":1}'
        indexed = build_index([malformed, good])
        self.assertEqual(indexed.malformed_count, 1)
        self.assertEqual(len(indexed.runs), 1)
        self.assertEqual(indexed.runs[0]["runId"], "run-one")
        self.assertNotIn(secret, repr(indexed.diagnostics))
        self.assertTrue(all(code in {"INVALID_RECORD", "INVALID_ARTIFACT"}
                            for code in indexed.diagnostics))

    def test_collection_bound_rejects_excess_entries(self):
        with self.assertRaisesRegex(ValueError, "TOO_MANY_RECEIPTS"):
            build_index([encode(receipt())] * 4097)

    def test_distinct_serializations_with_same_binding_are_not_conflicts(self):
        record = receipt()
        indexed = build_index([encode(record), encode(record, pretty=True)])
        self.assertFalse(indexed.runs[0]["conflict"])
        self.assertEqual(indexed.runs[0]["duplicateCount"], 0)
        self.assertEqual(len(indexed.runs[0]["variants"]), 2)


if __name__ == "__main__":
    unittest.main()
