"""Offline tests for the GB-T13 guide and evidence handoff validator."""

import copy
import unittest

from scripts.verification import t13_guide_handoff as handoff


REVISION = "a" * 40
OTHER_REVISION = "b" * 40


def guide(**changes):
    row = {
        "issue": "GB-T13.02.02.T1",
        "path": "docs/guide.md",
        "claimId": "claim-one",
        "ownerRole": "Documentation owner",
        "audience": "end-user",
        "revision": REVISION,
        "claimStatus": "planned",
        "evidenceIds": [],
    }
    return {**row, **changes}


def evidence(**changes):
    row = {
        "id": "evidence-one",
        "issue": "GB-T13.02.02.V1",
        "revision": OTHER_REVISION,
        "date": "2026-12-29",
        "environment": "Python synthetic fixture",
        "level": "synthetic",
        "result": "pass",
        "ref": "evidence/run.json",
    }
    return {**row, **changes}


def inventory(**changes):
    row = {"revision": REVISION, "anchors": ["claim-one"]}
    return {"docs/guide.md": {**row, **changes}}


class GuideHandoffTests(unittest.TestCase):
    def test_valid_entries_resolve_against_reviewed_anchor_inventory(self):
        result = handoff.validate_handoff([guide()], [], inventory())
        self.assertEqual(result, {
            "errors": [], "flags": [], "evidence_quality": "pending-human-assessment",
        })

    def test_closed_guide_fields_reject_unknown_or_missing_fields(self):
        for changed in (
            {**guide(), "extra": "unexpected"},
            {key: value for key, value in guide().items() if key != "audience"},
        ):
            with self.subTest(changed=changed), self.assertRaisesRegex(ValueError, "guide-fields"):
                handoff.validate_handoff([changed], [], inventory())

    def test_closed_evidence_fields_are_enforced(self):
        changed = evidence(extra="unexpected")
        with self.assertRaisesRegex(ValueError, "evidence-fields"):
            handoff.validate_handoff([], [changed], inventory())

    def test_json_values_of_wrong_types_are_rejected_cleanly(self):
        malformed_evidence = evidence(level=[], result=[])
        with self.assertRaisesRegex(ValueError, "evidence-result"):
            handoff.validate_handoff([], [malformed_evidence], inventory())
        with self.assertRaisesRegex(ValueError, "audience"):
            handoff.validate_handoff([guide(audience=[])], [], inventory())
        with self.assertRaisesRegex(ValueError, "claim-status"):
            handoff.validate_handoff([guide(claimStatus=[])], [], inventory())

    def test_duplicate_explicit_anchors_are_rejected(self):
        with self.assertRaisesRegex(ValueError, "duplicate-anchor"):
            handoff.validate_handoff([], [], inventory(anchors=["claim-one", "claim-one"]))

    def test_missing_anchor_and_stale_review_revision_are_rejected(self):
        with self.assertRaisesRegex(ValueError, "missing-guide-anchor"):
            handoff.validate_handoff([guide(claimId="other")], [], inventory())
        with self.assertRaisesRegex(ValueError, "stale-guide-revision"):
            handoff.validate_handoff([guide(revision=OTHER_REVISION)], [], inventory())

    def test_same_claim_id_is_allowed_across_paths_but_not_within_one_path(self):
        second = guide(path="docs/another-guide.md")
        entries = {"docs/guide.md": inventory()["docs/guide.md"],
                   "docs/another-guide.md": inventory()["docs/guide.md"]}
        self.assertEqual(handoff.validate_handoff([guide(), second], [], entries)["errors"], [])
        with self.assertRaisesRegex(ValueError, "duplicate-claim"):
            handoff.validate_handoff([guide(), guide()], [], inventory())

    def test_unresolved_claim_requires_stable_follow_up_issue(self):
        row = guide(claimStatus="unresolved", followUpIssue="GB-T13.02.02.V1")
        self.assertEqual(handoff.validate_handoff([row], [], inventory())["flags"], [])
        with self.assertRaisesRegex(ValueError, "follow-up-issue"):
            handoff.validate_handoff([guide(claimStatus="unresolved")], [], inventory())

    def test_evidence_ids_must_resolve_uniquely(self):
        row = guide(evidenceIds=["missing"])
        with self.assertRaisesRegex(ValueError, "unresolved-evidence-id"):
            handoff.validate_handoff([row], [], inventory())
        with self.assertRaisesRegex(ValueError, "duplicate-evidence-id"):
            handoff.validate_handoff([], [evidence(), evidence()], inventory())
        with self.assertRaisesRegex(ValueError, "duplicate-evidence-reference"):
            handoff.validate_handoff([guide(evidenceIds=["evidence-one", "evidence-one"])],
                                     [evidence()], inventory())

    def test_supported_claim_needs_linked_passing_evidence(self):
        claim = guide(claimStatus="supported", evidenceIds=["evidence-one"])
        blocked = handoff.validate_handoff([claim], [evidence(result="blocked")], inventory())
        failed = handoff.validate_handoff([claim], [evidence(result="fail")], inventory())
        passed = handoff.validate_handoff([claim], [evidence()], inventory())
        self.assertEqual(blocked["flags"], ["supported-without-passing-evidence:docs/guide.md#claim-one"])
        self.assertEqual(failed["flags"], blocked["flags"])
        self.assertEqual(passed["flags"], [])
        self.assertEqual(passed["evidence_quality"], "pending-human-assessment")

    def test_unreferenced_passing_evidence_does_not_support_a_claim(self):
        result = handoff.validate_handoff([guide(claimStatus="supported")], [evidence()], inventory())
        self.assertEqual(result["flags"], ["supported-without-passing-evidence:docs/guide.md#claim-one"])

    def test_inventory_and_entry_bounds_and_shapes_are_checked(self):
        with self.assertRaisesRegex(ValueError, "anchor-entry"):
            handoff.validate_handoff([], [], {"docs/guide.md": {"revision": REVISION}})
        with self.assertRaisesRegex(ValueError, "guides"):
            handoff.validate_handoff({}, [], inventory())

    def test_input_objects_are_not_mutated(self):
        guides = [guide()]
        evidence_rows = [evidence()]
        anchors = inventory()
        before = copy.deepcopy((guides, evidence_rows, anchors))
        handoff.validate_handoff(guides, evidence_rows, anchors)
        self.assertEqual((guides, evidence_rows, anchors), before)


if __name__ == "__main__":
    unittest.main()
