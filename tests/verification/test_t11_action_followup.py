"""Bounded synthetic checks for incident corrective action review snapshots."""

import unittest

from scripts.verification.t11_action_followup import evaluate_followup


def item(ref, label=None, *, owner="sre", due="2026-12-30T10:00:00Z",
         status="open", mandatory=False, criterion="verified isolated restore",
         evidence=None, evidence_verified=False, evidence_criterion=None):
    return {
        "ref": ref,
        "label": label or f"action-{ref}",
        "owner": owner,
        "due_at": due,
        "status": status,
        "mandatory_release_blocker": mandatory,
        "criterion": criterion,
        "evidence_ref": evidence,
        "evidence_verified": evidence_verified,
        "evidence_criterion": evidence_criterion,
    }


def snapshot(when, actions, incident="incident-a"):
    return {"incident_ref": incident, "review_at": when, "actions": actions}


class ActionFollowupTest(unittest.TestCase):
    def codes(self, previous, current):
        return [entry["code"] for entry in evaluate_followup(previous, current)]

    def test_reports_missing_owner_and_overdue_open_action_at_boundary(self):
        current = snapshot("2026-12-30T10:00:00Z", [
            item("a", owner=None, due="2026-12-30T09:59:59Z", mandatory=True),
            item("b", due="2026-12-30T10:00:00Z"),
        ])
        diagnostics = evaluate_followup(snapshot("2026-12-29T10:00:00Z", []), current)
        self.assertEqual(
            [(d["code"], d["action_ref"], d["work_class"]) for d in diagnostics],
            [("missing_owner", "a", "mandatory_release_blocker"),
             ("overdue_open", "a", "mandatory_release_blocker"),
             ("overdue_open", "b", "optional_maintenance")],
        )

    def test_disappearing_unresolved_action_is_reported_but_closure_is_not(self):
        previous = snapshot("2026-12-29T10:00:00Z", [item("gone"), item("closed")])
        current = snapshot("2026-12-30T10:00:00Z", [
            item("closed", status="closed", evidence="ev-1", evidence_verified=True,
                 evidence_criterion="verified isolated restore"),
        ])
        self.assertEqual(self.codes(previous, current), ["disappeared_unresolved"])

    def test_unverified_or_criterion_mismatched_closure_is_diagnosed(self):
        previous = snapshot("2026-12-29T10:00:00Z", [
            item("a"), item("b", status="closed", evidence="old-ev", evidence_verified=True,
                            evidence_criterion="verified isolated restore"),
        ])
        current = snapshot("2026-12-30T10:00:00Z", [
            item("a", status="closed", evidence="ev-a", evidence_verified=True,
                 evidence_criterion="verified isolated restore"),
            item("b", status="closed", criterion="new criterion", evidence="ev-b",
                 evidence_verified=True, evidence_criterion="old criterion"),
        ])
        self.assertEqual(self.codes(previous, current), [
            "criterion_changed_evidence_invalidated", "closure_without_verified_evidence",
        ])

    def test_reopen_and_reassignment_are_visible_transitions(self):
        previous = snapshot("2026-12-29T10:00:00Z", [
            item("a", status="closed", due="2027-01-02T10:00:00Z", evidence="ev-a", evidence_verified=True,
                 evidence_criterion="verified isolated restore"),
            item("b", owner="sre", due="2027-01-02T10:00:00Z"),
        ])
        current = snapshot("2026-12-30T10:00:00Z", [
            item("a", due="2027-01-02T10:00:00Z"), item("b", owner="security", due="2027-01-02T10:00:00Z"),
        ])
        self.assertEqual(self.codes(previous, current), ["reopened", "reassigned"])

    def test_duplicate_labels_are_scoped_to_the_same_incident(self):
        previous = snapshot("2026-12-29T10:00:00Z", [])
        same_incident = snapshot("2026-12-30T10:00:00Z", [
            item("a", label="Patch Dependency", due="2027-01-02T10:00:00Z"),
            item("b", label="patch dependency", due="2027-01-02T10:00:00Z"),
        ])
        other_incident = snapshot("2026-12-30T10:00:00Z", [
            item("a", label="Patch Dependency", due="2027-01-02T10:00:00Z"),
            item("b", label="patch dependency", due="2027-01-02T10:00:00Z"),
        ], incident="incident-b")
        self.assertEqual(self.codes(previous, same_incident), ["duplicate_work"])
        self.assertEqual(self.codes(previous, other_incident), ["different_incident"])
        self.assertEqual(self.codes(same_incident, other_incident), ["different_incident"])

    def test_invalid_or_oversized_input_returns_bounded_safe_diagnostic(self):
        self.assertEqual(evaluate_followup({}, snapshot("2026-12-30T10:00:00Z", [])),
                         [{"code": "invalid_snapshot"}])
        too_many = snapshot("2026-12-30T10:00:00Z", [item(str(n)) for n in range(257)])
        self.assertEqual(evaluate_followup(snapshot("2026-12-29T10:00:00Z", []), too_many),
                         [{"code": "input_limit_exceeded"}])


if __name__ == "__main__":
    unittest.main()
