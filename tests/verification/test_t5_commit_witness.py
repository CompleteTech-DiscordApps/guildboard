"""Synthetic agreement checks for the T5 section 3 new-acceptance witness."""

from copy import deepcopy
import unittest

from scripts.verification.t5_commit_witness import check_new_acceptance


def records():
    acceptance = {
        "guild": "guild-a", "board": "board-a", "lineage": "lineage-a",
        "actor": "actor-a", "operation": "operation-a",
        "semantic_digest": "digest-a", "transaction_id": "tx-a", "revision": 9,
    }
    def row():
        return {**acceptance, "generation": "generation-a"}
    return {
        "acceptance": acceptance,
        "fence": {"generation": "generation-a"},
        "transaction": row(),
        "receipt": row(),
        "outbox": row(),
        "storage_generation": {"generation": "generation-a"},
    }


class CommitWitnessTests(unittest.TestCase):
    def assess(self, values):
        return check_new_acceptance(
            values["acceptance"], fence=values["fence"],
            transaction=values["transaction"], receipt=values["receipt"],
            outbox=values["outbox"], storage_generation=values["storage_generation"],
        )

    def test_consistent_control_accepts_without_mutating_records(self):
        values = records()
        before = deepcopy(values)
        result = self.assess(values)
        self.assertTrue(result.accepted)
        self.assertEqual(result.conflicts, ())
        self.assertEqual(result.missing, ())
        self.assertEqual(values, before)

    def test_each_binding_mismatch_is_a_conflict(self):
        mutations = (
            ("guild", "foreign-guild"), ("board", "foreign-board"),
            ("lineage", "lineage-b"), ("actor", "actor-b"),
            ("operation", "operation-b"), ("semantic_digest", "digest-b"),
            ("transaction_id", "tx-b"), ("revision", 10),
        )
        for field, wrong in mutations:
            with self.subTest(field=field):
                values = records()
                values["receipt"][field] = wrong
                result = self.assess(values)
                self.assertFalse(result.accepted)
                self.assertIn(f"receipt.{field}", result.conflicts)
                self.assertEqual(result.missing, ())

    def test_generation_switch_conflicts_even_when_all_rows_are_identical(self):
        values = records()
        values["fence"]["generation"] = "generation-b"
        values["storage_generation"]["generation"] = "generation-b"
        result = self.assess(values)
        self.assertFalse(result.accepted)
        self.assertIn("transaction.generation", result.conflicts)
        self.assertIn("receipt.generation", result.conflicts)
        self.assertIn("outbox.generation", result.conflicts)

    def test_unavailable_fence_is_missing_not_acceptance(self):
        values = records()
        values["fence"] = None
        result = self.assess(values)
        self.assertFalse(result.accepted)
        self.assertIn("fence", result.missing)
        self.assertIn("fence.generation", result.missing)

    def test_absent_observations_are_reported_separately(self):
        values = records()
        values["receipt"] = None
        result = self.assess(values)
        self.assertFalse(result.accepted)
        self.assertTrue(any(item.startswith("receipt.") for item in result.missing))
        self.assertEqual(result.conflicts, ())

    def test_ack_alone_never_witnesses_acceptance(self):
        values = records()
        values["transaction"] = {"ack": True}
        values["receipt"] = None
        values["outbox"] = None
        values["fence"] = None
        values["storage_generation"] = None
        result = self.assess(values)
        self.assertFalse(result.accepted)
        self.assertTrue(result.missing)


if __name__ == "__main__":
    unittest.main()
