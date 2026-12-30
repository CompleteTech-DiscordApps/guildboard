import unittest

from scripts.verification.t12_fanout_payload import (
    PROFILES,
    account_fanout,
    even_profile_accounting,
)


class FanoutPayloadTests(unittest.TestCase):
    def test_reproduces_all_published_even_population_profiles(self):
        expected = {
            "small": (4096, 36864),
            "baseline": (98304, 1867776),
            "stress": (1638400, 80281600),
        }
        self.assertEqual(set(PROFILES), set(expected))
        for name, totals in expected.items():
            with self.subTest(profile=name):
                result = even_profile_accounting(name)
                self.assertEqual(result["offered_payload_bytes_per_second"], totals[0])
                self.assertEqual(result["peer_fanout_payload_bytes_per_second"], totals[1])

    def test_explicit_hot_board_changes_fanout_at_same_offer_rate(self):
        boards = [{"id": "hot", "guild": "g", "participants": [f"u{i}" for i in range(41)]}]
        submissions = [
            {"board": "hot", "sender": "u0", "payload_bytes": 1024, "accepted": True}
            for _ in range(100)
        ]
        result = account_fanout(boards, submissions)
        self.assertEqual(result["original_submissions"], 100)
        self.assertEqual(result["accepted_events"], 100)
        self.assertEqual(result["offered_payload_bytes"], 102400)
        self.assertEqual(result["peer_fanout_payload_bytes"], 4096000)
        self.assertEqual(result["boards"]["hot"]["peer_fanout_payload_bytes"], 4096000)

    def test_rejected_submission_counts_as_offer_but_not_accepted_fanout(self):
        result = account_fanout(
            [{"id": "b", "guild": "g", "participants": ["a", "b", "c"]}],
            [
                {"board": "b", "sender": "a", "payload_bytes": 10, "accepted": True},
                {"board": "b", "sender": "b", "payload_bytes": 20, "accepted": False},
            ],
        )
        self.assertEqual(result["original_submissions"], 2)
        self.assertEqual(result["accepted_events"], 1)
        self.assertEqual(result["offered_payload_bytes"], 30)
        self.assertEqual(result["accepted_payload_bytes"], 10)
        self.assertEqual(result["peer_fanout_payload_bytes"], 20)

    def test_single_client_and_zero_accepted_edits(self):
        result = account_fanout(
            [{"id": "solo", "guild": "g", "participants": ["a"]}],
            [{"board": "solo", "sender": "a", "payload_bytes": 50, "accepted": False}],
        )
        self.assertEqual(result["peer_fanout_payload_bytes"], 0)
        self.assertEqual(result["accepted_events"], 0)
        self.assertEqual(result["accepted_payload_bytes"], 0)

    def test_transferred_participant_counts_once_in_guild_population(self):
        result = account_fanout(
            [
                {"id": "b1", "guild": "g", "participants": ["a", "move"]},
                {"id": "b2", "guild": "g", "participants": ["move", "c"]},
            ],
            [],
        )
        self.assertEqual(result["guilds"]["g"]["board_client_memberships"], 4)
        self.assertEqual(result["guilds"]["g"]["unique_connected_participants"], 3)

    def test_detects_incomplete_declared_population_and_inconsistent_totals(self):
        board = {"id": "b", "guild": "g", "participants": ["a", "b"], "declared_population": 3}
        with self.assertRaisesRegex(ValueError, "population"):
            account_fanout([board], [])
        with self.assertRaisesRegex(ValueError, "expected_original_submissions"):
            account_fanout(
                [{"id": "b", "guild": "g", "participants": ["a"]}],
                [],
                expected_original_submissions=1,
            )

    def test_rejects_sender_outside_board_and_invalid_records(self):
        board = [{"id": "b", "guild": "g", "participants": ["a"]}]
        with self.assertRaisesRegex(ValueError, "sender"):
            account_fanout(board, [{"board": "b", "sender": "x", "payload_bytes": 1, "accepted": True}])
        with self.assertRaises(ValueError):
            account_fanout(board, [{"board": "b", "sender": "a", "payload_bytes": -1, "accepted": True}])


if __name__ == "__main__":
    unittest.main()
