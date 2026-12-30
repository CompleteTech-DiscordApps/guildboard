"""Synthetic tests for concurrent three-level T5 capacity reservations."""

import unittest

from scripts.verification.t5_reservation_ledger import ReservationLedger, ReservationRequest


class ReservationLedgerTests(unittest.TestCase):
    def ledger(self):
        return ReservationLedger(
            board_limits={"board-a": 8, "board-b": 8},
            guild_limits={"guild-a": 12},
            storage_limit=18,
            recovery_reserve=3,
        )

    @staticmethod
    def request(identity, board, amount, kind="upload", guild="guild-a"):
        return ReservationRequest(identity, guild, board, kind, amount)

    def test_two_boards_fit_individually_but_not_together_at_shared_guild(self):
        ledger = self.ledger()
        self.assertTrue(ledger.reserve(self.request("a", "board-a", 7)).admitted)
        result = ledger.reserve(self.request("b", "board-b", 7, "snapshot"))
        self.assertFalse(result.admitted)
        self.assertEqual(result.reason, "guild ceiling")
        self.assertEqual((result.remaining_board, result.remaining_guild, result.remaining_storage), (8, 5, 8))
        self.assertEqual(ledger.headroom("guild-a", "board-b").remaining_board, 8)
        self.assertEqual(ledger.reservation_count, 1)

    def test_failed_admission_does_not_change_any_counter(self):
        ledger = self.ledger()
        self.assertTrue(ledger.reserve(self.request("a", "board-a", 7)).admitted)
        before = ledger.headroom("guild-a", "board-b")
        self.assertFalse(ledger.reserve(self.request("b", "board-b", 6)).admitted)
        self.assertEqual(ledger.headroom("guild-a", "board-b"), before)

    def test_board_ceiling_and_protected_recovery_reserve(self):
        ledger = self.ledger()
        result = ledger.reserve(self.request("a", "board-a", 9))
        self.assertEqual(result.reason, "board ceiling")
        storage_ledger = ReservationLedger(
            board_limits={"board-a": 8, "board-b": 8},
            guild_limits={"guild-a": 20},
            storage_limit=18,
            recovery_reserve=3,
        )
        self.assertTrue(storage_ledger.reserve(self.request("b", "board-a", 8, "snapshot")).admitted)
        reserve_limited = storage_ledger.reserve(self.request("c", "board-b", 8))
        self.assertEqual(reserve_limited.reason, "storage ceiling or protected reserve")
        self.assertEqual(storage_ledger.headroom("guild-a", "board-b").remaining_storage, 7)

    def test_release_matches_identity_and_repeated_cancellation_is_idempotent(self):
        ledger = self.ledger()
        ledger.reserve(self.request("a", "board-a", 5))
        self.assertFalse(ledger.release("unknown"))
        self.assertTrue(ledger.release("a"))
        self.assertFalse(ledger.release("a"))
        self.assertEqual(ledger.headroom("guild-a", "board-a"), ledger.headroom("guild-a", "board-b"))
        self.assertEqual(ledger.headroom("guild-a", "board-a").remaining_storage, 15)

    def test_duplicate_identity_and_bad_request_are_side_effect_free(self):
        ledger = self.ledger()
        request = self.request("same", "board-a", 4)
        self.assertTrue(ledger.reserve(request).admitted)
        before = ledger.headroom("guild-a", "board-a")
        self.assertEqual(ledger.reserve(request).reason, "reservation identity already exists")
        self.assertEqual(ledger.reserve(self.request("bad", "board-a", 0)).reason, "invalid reservation amount")
        self.assertEqual(ledger.headroom("guild-a", "board-a"), before)
        self.assertEqual(ledger.reservation_count, 1)

    def test_missing_bounds_are_reported_without_admission(self):
        ledger = self.ledger()
        self.assertEqual(ledger.reserve(self.request("a", "unbounded-board", 1)).reason, "missing board bound")
        self.assertEqual(ledger.reserve(self.request("b", "board-a", 1, guild="unbounded-guild")).reason, "missing guild bound")
        self.assertEqual(ledger.headroom("guild-a", "unbounded-board").reason, "missing board bound")
        self.assertEqual(ledger.reservation_count, 0)

    def test_bounds_and_recovery_reserve_must_be_valid(self):
        with self.assertRaisesRegex(ValueError, "board bound"):
            ReservationLedger({"board-a": 0}, {"guild-a": 3}, 9, 1)
        with self.assertRaisesRegex(ValueError, "storage bound"):
            ReservationLedger({"board-a": 3}, {"guild-a": 3}, 0, 0)
        with self.assertRaisesRegex(ValueError, "below storage bound"):
            ReservationLedger({"board-a": 3}, {"guild-a": 3}, 5, 5)


if __name__ == "__main__":
    unittest.main()
