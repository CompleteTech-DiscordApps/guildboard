"""Synthetic checks for comparing successive T13 guide claim handoffs."""

import copy
from pathlib import Path
import unittest

from scripts.verification.t13_claim_continuity import HandoffError, compare_handoffs, parse_handoff


ROOT = Path(__file__).resolve().parents[2]
REV_1 = "1" * 40
REV_2 = "2" * 40
REV_OLD = "0" * 40


def claim(claim_id="example-claim", **overrides):
    record = {
        "issue": "GB-T13.01.02.T1",
        "path": "docs/example-guide.md",
        "claimId": claim_id,
        "ownerRole": "Documentation owner",
        "audience": "contributor",
        "revision": REV_1,
        "claimStatus": "planned",
        "evidenceIds": [],
    }
    record.update(overrides)
    return record


def evidence(evidence_id="sample-check", revision=REV_2):
    return {
        "id": evidence_id,
        "issue": "GB-T13.01.02.V1",
        "revision": revision,
        "date": "2026-12-01",
        "environment": "synthetic Python fixture",
        "level": "synthetic",
        "result": "pass",
        "ref": "docs/evidence/sample-check.md",
    }


def handoff(*guides, evidence_rows=()):
    return {"schemaVersion": "1.0.0", "guides": list(guides), "evidence": list(evidence_rows)}


class T13ClaimContinuityTests(unittest.TestCase):
    def test_unchanged_handoff_has_no_differences_or_evidence_issues(self):
        record = handoff(claim(revision=REV_1))
        result = compare_handoffs(record, copy.deepcopy(record))
        self.assertEqual([], result["disappeared"])
        self.assertEqual([], result["added"])
        self.assertEqual([], result["changes"])
        self.assertEqual([], result["evidenceIssues"])
        self.assertEqual([], result["possibleMoves"])

    def test_planned_claim_can_gain_resolving_evidence(self):
        before = handoff(claim(revision=REV_1))
        after = handoff(
            claim(revision=REV_2, claimStatus="supported", evidenceIds=["new-proof"]),
            evidence_rows=[evidence("new-proof", REV_2)],
        )
        result = compare_handoffs(before, after)
        self.assertEqual([], result["evidenceIssues"])
        self.assertEqual([], result["disappeared"])
        self.assertEqual([], result["added"])

    def test_duplicate_evidence_ids_are_reported_as_ambiguous(self):
        record = handoff(
            claim(claimStatus="supported", evidenceIds=["same-proof"]),
            evidence_rows=[evidence("same-proof", REV_1), evidence("same-proof", REV_1)],
        )
        result = compare_handoffs(record, record)
        self.assertTrue(any(issue["kind"] == "ambiguous" and "same-proof" in issue["ids"]
                            for issue in result["evidenceIssues"]))

    def test_supported_claim_flags_only_evidence_from_superseded_revision(self):
        record = handoff(
            claim(revision=REV_2, claimStatus="supported", evidenceIds=["current", "old"]),
            evidence_rows=[evidence("current", REV_2), evidence("old", REV_OLD)],
        )
        result = compare_handoffs(record, record)
        superseded = [issue for issue in result["evidenceIssues"] if issue["kind"] == "superseded_revision"]
        self.assertEqual({"before", "after"}, {issue["side"] for issue in superseded})
        self.assertTrue(all(issue["ids"] == ["old"] for issue in superseded))

    def test_path_move_is_only_a_human_review_candidate(self):
        before = handoff(claim(path="docs/old-guide.md", revision=REV_1))
        after = handoff(claim(path="docs/new-guide.md", revision=REV_2))
        result = compare_handoffs(before, after)
        self.assertEqual([{"path": "docs/old-guide.md", "claimId": "example-claim"}], result["disappeared"])
        self.assertEqual([{"path": "docs/new-guide.md", "claimId": "example-claim"}], result["added"])
        move = next(item for item in result["possibleMoves"] if item["from"]["path"] == "docs/old-guide.md")
        self.assertTrue(move["humanReviewRequired"])
        self.assertEqual("docs/new-guide.md", move["to"][0]["path"])

    def test_unresolved_claim_without_follow_up_is_distinct_from_missing_evidence(self):
        record = handoff(claim(claimStatus="unresolved", evidenceIds=[]))
        result = compare_handoffs(record, record)
        self.assertTrue(any(issue["kind"] == "unresolved_without_follow_up"
                            for issue in result["evidenceIssues"]))
        self.assertFalse(any(issue["kind"] == "missing" for issue in result["evidenceIssues"]))

    def test_owner_and_audience_changes_are_reported(self):
        before = handoff(claim(revision=REV_1))
        after = handoff(claim(revision=REV_2, ownerRole="Different owner", audience="moderator"))
        result = compare_handoffs(before, after)
        self.assertEqual(1, len(result["changes"]))
        change = result["changes"][0]
        self.assertEqual("Different owner", change["fields"]["ownerRole"]["after"])
        self.assertEqual("moderator", change["fields"]["audience"]["after"])

    def test_disappeared_claim_is_not_matched_by_id_alone(self):
        before = handoff(claim(path="docs/old-guide.md", revision=REV_1))
        after = handoff(claim("different-claim", path="docs/old-guide.md", revision=REV_2))
        result = compare_handoffs(before, after)
        self.assertEqual("example-claim", result["disappeared"][0]["claimId"])
        self.assertEqual("different-claim", result["added"][0]["claimId"])

    def test_self_comparison_of_board_guide_claim_register(self):
        register = ROOT / "docs/evidence/GB-T13-02-02-T1-guide-claims.json"
        record = parse_handoff(register)
        result = compare_handoffs(record, record)
        self.assertEqual([], result["disappeared"])
        self.assertEqual([], result["added"])
        self.assertEqual([], result["changes"])
        self.assertEqual([], result["possibleMoves"])
        self.assertEqual([], result["evidenceIssues"])

    def test_supported_claim_without_evidence_is_reported(self):
        record = handoff(claim(claimStatus="supported", evidenceIds=[]))
        result = compare_handoffs(record, record)
        self.assertTrue(any(issue["kind"] == "supported_without_evidence"
                            for issue in result["evidenceIssues"]))

    def test_malformed_non_string_enum_fields_raise_handoff_error(self):
        mutations = (
            ("audience", None),
            ("claimStatus", []),
        )
        for field, value in mutations:
            record = handoff(claim())
            record["guides"][0][field] = value
            with self.subTest(field=field), self.assertRaises(HandoffError):
                parse_handoff(record)

        for field, value in (("result", {"bad": "value"}), ("level", [])):
            record = handoff(claim(), evidence_rows=[evidence()])
            record["evidence"][0][field] = value
            with self.subTest(field=field), self.assertRaises(HandoffError):
                parse_handoff(record)

    def test_duplicate_unreferenced_evidence_ids_are_reported(self):
        record = handoff(
            claim(),
            evidence_rows=[evidence("unused-proof", REV_1), evidence("unused-proof", REV_2)],
        )
        result = compare_handoffs(record, record)
        duplicates = [issue for issue in result["evidenceIssues"] if issue["kind"] == "duplicate_evidence_id"]
        self.assertEqual({"before", "after"}, {issue["side"] for issue in duplicates})
        self.assertTrue(all(issue["ids"] == ["unused-proof"] for issue in duplicates))

    def test_supported_claim_reports_failed_or_blocked_evidence_as_non_passing(self):
        for outcome in ("fail", "blocked"):
            record = handoff(
                claim(revision=REV_1, claimStatus="supported", evidenceIds=["bad-proof"]),
                evidence_rows=[dict(evidence("bad-proof", REV_1), result=outcome)],
            )
            result = compare_handoffs(record, record)
            findings = [issue for issue in result["evidenceIssues"] if issue["kind"] == "non_passing"]
            self.assertEqual({"before", "after"}, {issue["side"] for issue in findings})
            self.assertTrue(all(issue["ids"] == ["bad-proof"] for issue in findings))

    def test_invalid_evidence_date_and_level_are_rejected(self):
        for field, value in (("date", "2026-13-40"), ("level", "imaginary")):
            record = handoff(claim(), evidence_rows=[evidence()])
            record["evidence"][0][field] = value
            with self.subTest(field=field), self.assertRaises(HandoffError):
                parse_handoff(record)

    def test_one_segment_gb_ids_are_valid(self):
        record = handoff(claim(issue="GB-T13.D1", claimStatus="unresolved", followUpIssue="GB-T13.S1"))
        self.assertIs(parse_handoff(record), record)

    def test_traversal_guide_path_and_evidence_ref_are_rejected(self):
        bad_path = handoff(claim(path="docs/../secret.md"))
        with self.assertRaises(HandoffError):
            parse_handoff(bad_path)

        bad_ref = handoff(claim(), evidence_rows=[dict(evidence(), ref="docs/../secret.md")])
        with self.assertRaises(HandoffError):
            parse_handoff(bad_ref)

    def test_claim_id_reuse_across_paths_is_ambiguous_within_handoff(self):
        record = handoff(
            claim(path="docs/first.md", revision=REV_1),
            claim(path="docs/second.md", revision=REV_1),
        )
        result = compare_handoffs(handoff(), record)
        ambiguous = {(item["path"], item["claimId"]) for item in result["ambiguousAfter"]}
        self.assertEqual(
            {("docs/first.md", "example-claim"), ("docs/second.md", "example-claim")},
            ambiguous,
        )

    def test_duplicate_claim_key_is_ambiguous_within_handoff(self):
        repeated = claim(revision=REV_1)
        result = compare_handoffs(handoff(), handoff(repeated, copy.deepcopy(repeated)))
        self.assertEqual(
            [{"path": "docs/example-guide.md", "claimId": "example-claim"}],
            result["ambiguousAfter"],
        )


if __name__ == "__main__":
    unittest.main()
