"""Synthetic, offline tests for bounded T5 outbox observation analysis."""

import importlib.util
from pathlib import Path
import unittest


SCRIPT = Path(__file__).resolve().parents[2] / "scripts/verification/t5_outbox_coverage.py"
SPEC = importlib.util.spec_from_file_location("t5_outbox_coverage", SCRIPT)
coverage = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(coverage)


SCOPE = ("guild-a", "board-a", "lineage-a")
RECIPIENT = SCOPE + ("recipient-a",)


def event(revision, event_id=None, digest=None, scope=SCOPE):
    return {"guild_id": scope[0], "board_id": scope[1], "lineage_id": scope[2],
            "revision": revision, "event_id": event_id or f"event-{revision}",
            "payload_digest": digest or f"digest-{revision}"}


def observed(revision, event_id=None, digest=None, scope=SCOPE, recipient="recipient-a"):
    return {**event(revision, event_id, digest, scope), "recipient_id": recipient}


def run(inventory, deliveries, after=0, through=5, recipients=(RECIPIENT,), covered=(RECIPIENT,)):
    return coverage.analyze(inventory, deliveries, recipients, covered, after, through)


class OutboxCoverageTests(unittest.TestCase):
    def test_shuffled_arrivals_are_order_independent(self):
        inventory = [event(n) for n in range(1, 6)]
        deliveries = [observed(n) for n in (5, 2, 1, 4, 3)]
        result = run(inventory, deliveries)
        recipient = result["scopes"][0]["recipients"][0]
        self.assertEqual(recipient["coverage"], "complete")
        self.assertEqual(recipient["gaps"], [])
        self.assertIsNone(recipient["first_gap"])

    def test_duplicate_replay_is_reported_even_across_a_gap(self):
        inventory = [event(n) for n in range(1, 6)]
        deliveries = [observed(1), observed(3), observed(3), observed(5)]
        recipient = run(inventory, deliveries)["scopes"][0]["recipients"][0]
        self.assertEqual(recipient["first_gap"], 2)
        self.assertEqual(recipient["gaps"], [[2, 2], [4, 4]])
        self.assertEqual(recipient["repeated_identical_deliveries"],
                         [{"revision": 3, "deliveries": 2, "replays": 1}])

    def test_incomplete_coverage_does_not_turn_absence_into_gap(self):
        result = run([event(1), event(2)], [observed(1)], through=2, covered=())
        recipient = result["scopes"][0]["recipients"][0]
        self.assertEqual(recipient["coverage"], "incomplete")
        self.assertEqual(recipient["gaps"], [])
        self.assertIsNone(recipient["first_gap"])

    def test_foreign_recipient_delivery_cannot_complete_expected_recipient(self):
        result = run([event(1)], [observed(1, recipient="foreign")], through=1)
        recipient = result["scopes"][0]["recipients"][0]
        self.assertEqual(recipient["first_gap"], 1)
        self.assertEqual(result["foreign_observations_ignored"], 1)

    def test_inconsistent_records_at_revision_are_exposed_and_not_counted(self):
        inventory = [event(1), event(1, "other-event", "other-digest")]
        result = run(inventory, [observed(1)], through=1)
        scope = result["scopes"][0]
        self.assertEqual(scope["inconsistent_inventory_records"][0]["revision"], 1)
        recipient = scope["recipients"][0]
        self.assertEqual(recipient["first_gap"], 1)

    def test_inconsistent_observation_does_not_count_as_delivery(self):
        result = run([event(2)], [observed(2, "wrong-event", "wrong-digest")],
                     after=1, through=2)
        recipient = result["scopes"][0]["recipients"][0]
        self.assertEqual(recipient["first_gap"], 2)
        self.assertEqual(recipient["inconsistent_observations"][0]["revision"], 2)

    def test_lineage_replacement_keeps_same_revision_independent(self):
        old = SCOPE
        new = ("guild-a", "board-a", "lineage-b")
        old_recipient, new_recipient = old + ("recipient-a",), new + ("recipient-a",)
        inventory = [event(1, scope=old), event(1, scope=new)]
        deliveries = [observed(1, scope=old), observed(1, scope=new)]
        result = coverage.analyze(inventory, deliveries, [old_recipient, new_recipient],
                                  [old_recipient, new_recipient], 0, 1)
        self.assertEqual([scope["lineage_id"] for scope in result["scopes"]],
                         ["lineage-a", "lineage-b"])
        self.assertTrue(all(not scope["recipients"][0]["gaps"] for scope in result["scopes"]))

    def test_empty_interval_has_no_gaps(self):
        result = run([], [], after=42, through=42, recipients=(), covered=())
        self.assertEqual(result["scopes"], [])
        self.assertEqual(result["interval"], {"after_revision": 42, "through_revision": 42})

    def test_sparse_large_revision_work_depends_on_rows_not_interval_width(self):
        end = 10**18
        result = run([event(1), event(end)], [observed(1), observed(end)],
                     after=0, through=end)
        scope = result["scopes"][0]
        recipient = scope["recipients"][0]
        self.assertEqual(scope["inventory_gaps"], [[2, end - 1]])
        self.assertEqual(recipient["gaps"], [[2, end - 1]])
        self.assertIn("no loop over revision values", result["work"])

    def test_rejects_invalid_or_reversed_interval(self):
        with self.assertRaises(ValueError):
            run([], [], after=2, through=1)
        with self.assertRaises(ValueError):
            run([], [], after=True, through=1)


if __name__ == "__main__":
    unittest.main()
