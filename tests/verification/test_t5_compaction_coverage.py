"""Read-only synthetic coverage model for GB-T5.S1 section 4."""

import unittest

from scripts.verification.t5_compaction_coverage import (
    CoverageEvidence,
    EventRange,
    ProtectionRange,
    coverage_report,
)


class CompactionCoverageTests(unittest.TestCase):
    def test_inclusive_endpoints_and_all_overlapping_reasons(self):
        events = [EventRange("lineage-a", 10, 15)]
        pins = [
            ProtectionRange("lineage-a", 10, 12, "authorized_replay"),
            ProtectionRange("lineage-a", 12, 14, "incomplete_outbox"),
            ProtectionRange("lineage-a", 14, 15, "recovery_pin"),
            ProtectionRange("lineage-a", 15, 15, "backup"),
        ]
        report = coverage_report(events, pins, {"lineage-a": self.evidence()})
        self.assertEqual(report["lineages"][0]["required"], [
            {"start": 10, "end": 11, "reasons": ["authorized_replay"]},
            {"start": 12, "end": 12, "reasons": ["authorized_replay", "incomplete_outbox"]},
            {"start": 13, "end": 13, "reasons": ["incomplete_outbox"]},
            {"start": 14, "end": 14, "reasons": ["incomplete_outbox", "recovery_pin"]},
            {"start": 15, "end": 15, "reasons": ["recovery_pin", "backup"]},
        ])
        self.assertEqual(report["lineages"][0]["candidates"], [])

    def test_adjacent_ranges_are_not_accidentally_overlapped(self):
        report = coverage_report(
            [EventRange("L", 1, 4)],
            [ProtectionRange("L", 1, 2, "authorized_replay"),
             ProtectionRange("L", 3, 4, "backup")],
            {"L": self.evidence()},
        )
        self.assertEqual(report["lineages"][0]["required"], [
            {"start": 1, "end": 2, "reasons": ["authorized_replay"]},
            {"start": 3, "end": 4, "reasons": ["backup"]},
        ])

    def test_unprotected_ranges_are_candidates_only_with_all_positive_evidence(self):
        events = [EventRange("L", 1, 10)]
        protected = [ProtectionRange("L", 4, 6, "backup")]
        ready = coverage_report(events, protected, {"L": self.evidence()})
        self.assertEqual(ready["lineages"][0]["candidates"], [
            {"start": 1, "end": 3}, {"start": 7, "end": 10},
        ])
        for evidence in (
            CoverageEvidence(False, True, True),
            CoverageEvidence(True, False, True),
            CoverageEvidence(True, True, False),
        ):
            blocked = coverage_report(events, protected, {"L": evidence})
            self.assertEqual(blocked["lineages"][0]["candidates"], [])

    def test_missing_evidence_never_produces_candidates(self):
        report = coverage_report([EventRange("L", 5, 7)], [], {})
        self.assertEqual(report["lineages"][0]["candidates"], [])
        self.assertEqual(report["lineages"][0]["required"], [])

    def test_sparse_large_positions_do_not_expand_per_revision(self):
        report = coverage_report(
            [EventRange("L", 3, 3), EventRange("L", 10**15, 10**15 + 2)],
            [ProtectionRange("L", 10**15 + 1, 10**15 + 1, "recovery_pin")],
            {"L": self.evidence()},
        )
        self.assertEqual(report["lineages"][0]["candidates"], [
            {"start": 3, "end": 3},
            {"start": 10**15, "end": 10**15},
            {"start": 10**15 + 2, "end": 10**15 + 2},
        ])

    def test_colliding_revisions_are_scoped_by_lineage(self):
        report = coverage_report(
            [EventRange("lineage-a", 8, 10), EventRange("lineage-b", 8, 10)],
            [ProtectionRange("lineage-a", 9, 9, "backup")],
            {"lineage-a": self.evidence(), "lineage-b": self.evidence()},
        )
        by_lineage = {item["lineage"]: item for item in report["lineages"]}
        self.assertEqual(by_lineage["lineage-a"]["required"], [
            {"start": 9, "end": 9, "reasons": ["backup"]},
        ])
        self.assertEqual(by_lineage["lineage-b"]["required"], [])
        self.assertEqual(by_lineage["lineage-b"]["candidates"], [{"start": 8, "end": 10}])

    def test_uncovered_event_ranges_become_candidates(self):
        report = coverage_report(
            [EventRange("L", 1, 3), EventRange("L", 7, 9)], [], {"L": self.evidence()}
        )
        self.assertEqual(report["lineages"][0]["candidates"], [
            {"start": 1, "end": 3}, {"start": 7, "end": 9},
        ])

    def test_invalid_ranges_and_reasons_have_safe_diagnostics(self):
        with self.assertRaisesRegex(ValueError, "invalid coverage input") as caught:
            coverage_report(
                [EventRange("sensitive-fixture", 9, 2)], [],
                {"sensitive-fixture": self.evidence()},
            )
        self.assertNotIn("sensitive-fixture", str(caught.exception))
        with self.assertRaisesRegex(ValueError, "invalid coverage input"):
            coverage_report(
                [EventRange("L", 1, 2)],
                [ProtectionRange("L", 1, 1, "receipt_expiry")],
                {"L": self.evidence()},
            )

    def test_receipt_expiry_is_not_a_supported_reason(self):
        with self.assertRaises(ValueError):
            coverage_report(
                [EventRange("L", 1, 2)],
                [ProtectionRange("L", 1, 2, "receipt_expiry")],
                {"L": self.evidence()},
            )

    @staticmethod
    def evidence():
        return CoverageEvidence(True, True, True)


if __name__ == "__main__":
    unittest.main()
