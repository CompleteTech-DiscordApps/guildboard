"""Focused synthetic tests for independent T5 lineage reservations."""

import unittest

from scripts.verification.t5_cutover_reservations import (
    CutoverModel,
    Reservation,
    TrustedReservationInventory,
)


class CutoverReservationTests(unittest.TestCase):
    def setUp(self):
        self.scope = ("g1", "b1")
        self.inventory = TrustedReservationInventory(
            reservations=[
                Reservation("r1", "g1", "b1", "new1"),
                Reservation("r2", "g1", "b1", "new2"),
                Reservation("other", "g1", "b2", "other-lineage"),
                Reservation("wrong-scope", "g2", "b1", "elsewhere"),
            ],
            previously_used={("g1", "b1", "retired-omitted")},
        )
        self.model = CutoverModel(
            self.inventory,
            {("g1", "b1"): "old", ("g1", "b2"): "b2-old", ("g2", "b1"): "g2-old"},
        )

    def prepare(self, attempt="restore-1", reservation="r1", lineage="new1", **kwargs):
        return self.model.prepare(
            attempt_id=attempt,
            guild_id=kwargs.get("guild_id", "g1"),
            board_id=kwargs.get("board_id", "b1"),
            expected_lineage=kwargs.get("expected_lineage", "old"),
            new_lineage=lineage,
            reservation_id=reservation,
        )

    def test_activation_requires_exact_independent_reservation(self):
        wrong_board = self.prepare(reservation="other")
        wrong_guild = self.prepare(reservation="wrong-scope")
        wrong_lineage = self.prepare(lineage="not-reserved")
        self.assertEqual(wrong_board.reason, "reservation_mismatch")
        self.assertEqual(wrong_guild.reason, "reservation_mismatch")
        self.assertEqual(wrong_lineage.reason, "reservation_mismatch")
        self.assertEqual(self.model.active_lineage(*self.scope), "old")
        self.assertEqual(self.model.activation_count(*self.scope), 0)

    def test_rejects_lineage_used_before_recovered_image_including_omitted_prior_use(self):
        self.assertNotIn("retired-omitted", {"old"})
        self.inventory.add_reservation(Reservation("r3", "g1", "b1", "retired-omitted"))
        prepared = self.prepare(reservation="r3", lineage="retired-omitted")
        self.assertEqual(prepared.reason, "lineage_previously_used")
        result = self.model.activate(prepared)
        self.assertEqual(result.status, "lineage_previously_used")
        self.assertEqual(self.model.active_lineage(*self.scope), "old")

    def test_competing_preparations_allow_only_one_activation(self):
        first = self.prepare(attempt="a1")
        competing = self.prepare(attempt="a2")
        self.assertTrue(first.ready)
        self.assertTrue(competing.ready)
        self.assertEqual(self.model.activate(first).status, "activated")
        self.assertEqual(self.model.activate(competing).status, "stale_board")
        self.assertEqual(self.model.activation_count(*self.scope), 1)
        self.assertEqual(self.model.active_lineage(*self.scope), "new1")

    def test_withdrawal_after_preparation_blocks_activation_without_side_effects(self):
        prepared = self.prepare()
        self.assertTrue(prepared.ready)
        self.inventory.withdraw("r1")
        result = self.model.activate(prepared)
        self.assertEqual(result.status, "reservation_unavailable")
        self.assertEqual(self.model.active_lineage(*self.scope), "old")
        self.assertEqual(self.model.activation_count(*self.scope), 0)
        self.assertTrue(self.inventory.is_available("r2"))

    def test_lost_confirmation_retry_with_another_reservation_does_not_activate_again(self):
        first = self.prepare(attempt="same-operation", reservation="r1", lineage="new1")
        self.assertEqual(self.model.activate(first).status, "activated")
        # The caller lost confirmation and retries the same operation with a
        # different reservation and proposed lineage.
        retry = self.prepare(attempt="same-operation", reservation="r2", lineage="new2")
        self.assertEqual(self.model.activate(retry).status, "already_activated")
        self.assertEqual(self.model.active_lineage(*self.scope), "new1")
        self.assertEqual(self.model.activation_count(*self.scope), 1)
        self.assertTrue(self.inventory.is_available("r2"))

    def test_other_boards_are_unaffected(self):
        prepared = self.prepare()
        self.assertEqual(self.model.activate(prepared).status, "activated")
        self.assertEqual(self.model.active_lineage("g1", "b2"), "b2-old")
        self.assertEqual(self.model.active_lineage("g2", "b1"), "g2-old")
        self.assertEqual(self.model.activation_count("g1", "b2"), 0)
        self.assertEqual(self.model.activation_count("g2", "b1"), 0)

    def test_retired_active_lineage_cannot_be_reserved_again(self):
        self.assertEqual(self.model.activate(self.prepare()).status, "activated")
        self.inventory.add_reservation(Reservation("reuse-old", "g1", "b1", "old"))
        prepared = self.prepare(
            attempt="restore-2", reservation="reuse-old", lineage="old",
            expected_lineage="new1",
        )
        self.assertEqual(prepared.reason, "lineage_previously_used")
        self.assertEqual(self.model.activate(prepared).status, "lineage_previously_used")
        self.assertEqual(self.model.active_lineage(*self.scope), "new1")
        self.assertEqual(self.model.activation_count(*self.scope), 1)

    def test_ordinary_restart_keeps_lineage_without_reservation(self):
        self.inventory.withdraw("r1")
        before = self.model.active_lineage(*self.scope)
        restarted = self.model.restart(*self.scope)
        self.assertEqual(restarted.status, "restarted")
        self.assertEqual(restarted.lineage_id, before)
        self.assertEqual(self.model.active_lineage(*self.scope), before)
        self.assertEqual(self.model.activation_count(*self.scope), 0)

    def test_stale_expected_lineage_is_rejected(self):
        prepared = self.prepare(expected_lineage="not-current")
        self.assertEqual(prepared.reason, "stale_board")
        self.assertEqual(self.model.activate(prepared).status, "stale_board")
        self.assertEqual(self.model.activation_count(*self.scope), 0)


if __name__ == "__main__":
    unittest.main()
