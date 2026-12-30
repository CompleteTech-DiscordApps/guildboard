"""Structural identity checks only; decoding does not qualify a gate."""

import json
import unittest

from scripts.verification.t12_receipt_codec import validate_receipt


def receipt():
    return {
        "version": 1, "requirementId": "r", "gateRow": "offline",
        "environmentId": "env", "runId": "run", "executionState": "completed",
        "cleanup": "verified", "artifactSha256": "a" * 64,
        "evidence": {
            "version": 1, "candidateSha": "b" * 40, "nativeIssue": 1,
            "scenarioIds": ["E01"], "method": "test",
            "executedAt": "2026-01-01T00:00:00Z", "environment": "env",
            "artifactVersions": [{"artifactRef": "a", "version": "v1"}],
            "verifierRef": "verifier", "scope": "scope", "evidenceClass": "fixture",
            "result": "pass", "limitations": "Synthetic only",
            "artifactRef": "a", "findingDispositions": [],
        },
    }


class ReceiptReferenceTests(unittest.TestCase):
    def encode(self, record):
        raw = json.dumps(record, separators=(",", ":")).encode("ascii")
        self.assertLessEqual(len(raw), 16_384)
        return raw

    def assert_invalid(self, record):
        with self.assertRaises(ValueError) as error:
            validate_receipt(self.encode(record))
        self.assertEqual(str(error.exception), "INVALID_RECORD")

    def test_conflicting_values_for_same_reference(self):
        for field, entries in (
            ("artifactVersions", [{"artifactRef": "a", "version": "v1"},
                                  {"artifactRef": "a", "version": "v2"}]),
            ("findingDispositions", [{"findingRef": "f", "dispositionRef": "d1"},
                                     {"findingRef": "f", "dispositionRef": "d2"}]),
        ):
            with self.subTest(field=field):
                record = receipt()
                record["evidence"][field] = entries
                self.assert_invalid(record)

    def test_nonadjacent_conflicting_references_at_collection_limit(self):
        for field, identity, value in (
            ("artifactVersions", "artifactRef", "version"),
            ("findingDispositions", "findingRef", "dispositionRef"),
        ):
            with self.subTest(field=field):
                record = receipt()
                entries = [{identity: f"r{i}", value: f"v{i}"} for i in range(32)]
                record["evidence"][field] = entries
                self.assertEqual(validate_receipt(self.encode(record))["evidence"][field], entries)
                entries[-1] = {identity: "r0", value: "different"}
                self.assert_invalid(record)

    def test_distinct_references_shared_values_and_independent_order(self):
        record = receipt()
        evidence = record["evidence"]
        evidence["scenarioIds"] = [f"E{i:02}" for i in (8, 1, 6, 2, 7, 3, 5, 4)]
        evidence["artifactVersions"] = [
            {"artifactRef": "b", "version": "shared"},
            {"artifactRef": "a", "version": "shared"},
            {"artifactRef": "c", "version": "other"},
        ]
        evidence["findingDispositions"] = [
            {"findingRef": "c", "dispositionRef": "shared"},
            {"findingRef": "a", "dispositionRef": "other"},
            {"findingRef": "b", "dispositionRef": "shared"},
        ]
        self.assertEqual(validate_receipt(self.encode(record)), record)
        evidence["artifactVersions"].reverse()
        self.assertEqual(validate_receipt(self.encode(record)), record)
        evidence["findingDispositions"].reverse()
        self.assertEqual(validate_receipt(self.encode(record)), record)

    def test_missing_identity_fields_and_invalid_nested_tokens(self):
        for field, identity, value in (
            ("artifactVersions", "artifactRef", "version"),
            ("findingDispositions", "findingRef", "dispositionRef"),
        ):
            for bad_entry in ({value: "v"}, {identity: "bad/token", value: "v"},
                              {identity: "ref", value: "bad/token"}):
                with self.subTest(field=field, entry=bad_entry):
                    record = receipt()
                    record["evidence"][field] = [bad_entry]
                    self.assert_invalid(record)

    def test_nonadjacent_duplicate_scenarios(self):
        record = receipt()
        record["evidence"]["scenarioIds"] = ["E01", "E02", "E03", "E04", "E01"]
        self.assert_invalid(record)


if __name__ == "__main__":
    unittest.main()
