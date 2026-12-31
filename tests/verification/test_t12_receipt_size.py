"""Focused tests for exact VerificationReceiptV1 byte accounting."""

import unittest

from scripts.verification import t12_receipt_size as sizing


def synthetic_receipt(*, maximum=False):
    token = "x" * 96 if maximum else "synthetic"
    versions = [
        {"artifactRef": f"a{index:02}" + "x" * (93 if maximum else 0),
         "version": token if maximum else f"v{index}"}
        for index in range(32 if maximum else 1)
    ]
    findings = [
        {"findingRef": f"f{index:02}" + "x" * (93 if maximum else 0),
         "dispositionRef": token if maximum else f"d{index}"}
        for index in range(32 if maximum else 0)
    ]
    return {
        "version": 1,
        "requirementId": token if maximum else "REQ-1",
        "gateRow": "offline",
        "environmentId": "offline",
        "runId": token if maximum else "run-1",
        "executionState": "completed",
        "cleanup": "untouched",
        "artifactSha256": "a" * 64,
        "evidence": {
            "version": 1,
            "candidateSha": "b" * 40,
            "nativeIssue": 389,
            "scenarioIds": [f"E{index:02}" for index in range(1, 9)],
            "method": token if maximum else "synthetic",
            "executedAt": "2026-12-30T00:00:00Z",
            "environment": "offline",
            "artifactVersions": versions,
            "verifierRef": token if maximum else "verifier",
            "scope": token if maximum else "scope",
            "evidenceClass": "fixture",
            "result": "pass",
            "limitations": "synthetic evidence only",
            "artifactRef": token if maximum else "artifact",
            "findingDispositions": findings,
        },
    }


class ReceiptSizeTest(unittest.TestCase):
    def test_field_totals_cover_compact_sorted_serialization(self):
        record = synthetic_receipt()
        report = sizing.validate_and_measure(record)
        self.assertEqual(report["decoder"], "accepted")
        self.assertEqual(report["totalBytes"], len(sizing.serialize_receipt(record)))
        self.assertEqual(sum(report["fieldBytes"].values()) + report["structuralBytes"],
                         report["totalBytes"])
        self.assertEqual(report["overageBytes"], 0)
        self.assertEqual(report["remainingBytes"], 16_384 - report["totalBytes"])

    def test_json_escaping_is_counted_without_returning_values(self):
        record = synthetic_receipt()
        record["evidence"]["limitations"] = 'quote: " and slash: \\'
        report = sizing.validate_and_measure(record)
        self.assertEqual(report["decoder"], "accepted")
        self.assertGreater(report["fieldBytes"]["evidence.limitations"],
                           len(record["evidence"]["limitations"]))
        self.assertNotIn(record["evidence"]["limitations"], repr(report))

    def test_maximum_collections_are_counted_and_accepted(self):
        record = synthetic_receipt(maximum=True)
        report = sizing.validate_and_measure(record)
        self.assertEqual(len(record["evidence"]["artifactVersions"]), 32)
        self.assertEqual(len(record["evidence"]["findingDispositions"]), 32)
        self.assertEqual(report["decoder"], "accepted")
        self.assertGreater(report["fieldBytes"]["evidence.artifactVersions"], 0)
        self.assertGreater(report["fieldBytes"]["evidence.findingDispositions"], 0)

    def test_decoder_accepts_exact_limit_and_rejects_one_byte_over(self):
        canonical = sizing.serialize_receipt(synthetic_receipt(maximum=True))
        self.assertLess(len(canonical), sizing.MAX_RECEIPT_BYTES)
        exact = canonical + b" " * (sizing.MAX_RECEIPT_BYTES - len(canonical))
        one_over = exact + b" "
        self.assertEqual(len(exact), 16_384)
        from scripts.verification import t12_receipt_codec
        self.assertEqual(t12_receipt_codec.validate_receipt(exact)["runId"], "x" * 96)
        with self.assertRaisesRegex(ValueError, "INVALID_RECORD"):
            t12_receipt_codec.validate_receipt(one_over)

    def test_small_structural_failure_remains_visible(self):
        record = synthetic_receipt()
        del record["evidence"]["result"]
        report = sizing.validate_and_measure(record)
        self.assertEqual(report["decoder"], "INVALID_RECORD")
        self.assertEqual(report["overageBytes"], 0)


if __name__ == "__main__":
    unittest.main()
