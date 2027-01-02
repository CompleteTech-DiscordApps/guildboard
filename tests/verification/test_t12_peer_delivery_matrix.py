"""Offline recipient accounting for synthetic T12 fanout trials."""
import time
import unittest

from scripts.verification.t12_peer_delivery_matrix import analyze_peer_delivery


def revision(guild, board, lineage, number, recipients, state_hash):
    return {
        "guild_id": guild,
        "board_id": board,
        "lineage_id": lineage,
        "revision": number,
        "expected_recipients": recipients,
        "state_hash": state_hash,
    }


def projection(guild, board, lineage, number, connection, state_hash,
               kind="live"):
    return {
        "guild_id": guild,
        "board_id": board,
        "lineage_id": lineage,
        "revision": number,
        "connection_instance": connection,
        "state_hash": state_hash,
        "kind": kind,
    }


class PeerDeliveryMatrixTests(unittest.TestCase):
    def test_scope_includes_board_when_revision_numbers_match(self):
        accepted = [
            revision("g1", "b1", "l1", 1, ["peer-1"], "h-a"),
            revision("g1", "b2", "l2", 1, ["peer-2"], "h-b"),
        ]
        observed = [
            projection("g1", "b1", "l1", 1, "peer-1", "h-a"),
            projection("g1", "b2", "l2", 1, "peer-2", "h-b"),
        ]
        result = analyze_peer_delivery(accepted, observed)
        self.assertEqual(result["summary"], {
            "expected": 2, "observed": 2, "missing": 0,
            "repeated": 0, "unexpected": 0, "snapshot_catchup": 0,
            "hash_mismatch": 0,
        })

    def test_simultaneous_viewers_are_separate_expected_pairs(self):
        accepted = [revision("g", "b", "l", 7, ["editor", "viewer-a", "viewer-b"], "h7")]
        observed = [projection("g", "b", "l", 7, peer, "h7")
                    for peer in ("editor", "viewer-a", "viewer-b")]
        result = analyze_peer_delivery(accepted, observed)
        self.assertEqual(result["summary"]["expected"], 3)
        self.assertEqual(result["summary"]["missing"], 0)

    def test_reused_actor_identity_does_not_merge_reconnect_instances(self):
        accepted = [revision("g", "b", "l", 8, ["actor/session-old", "actor/session-new"], "h8")]
        observed = [projection("g", "b", "l", 8, "actor/session-new", "h8")]
        result = analyze_peer_delivery(accepted, observed)
        self.assertEqual(result["summary"]["missing"], 1)
        self.assertEqual(result["missing"][0]["connection_instance"], "actor/session-old")

    def test_missing_middle_projection_and_later_correct_snapshot_are_both_reported(self):
        accepted = [
            revision("g", "b", "l", 1, ["peer"], "h1"),
            revision("g", "b", "l", 2, ["peer"], "h2"),
            revision("g", "b", "l", 3, ["peer"], "h3"),
        ]
        observed = [
            projection("g", "b", "l", 1, "peer", "h1"),
            projection("g", "b", "l", 3, "peer", "h3", "snapshot"),
        ]
        result = analyze_peer_delivery(accepted, observed)
        self.assertEqual([x["revision"] for x in result["missing"]], [2, 3])
        self.assertEqual(len(result["snapshot_catchup"]), 1)
        catchup = result["snapshot_catchup"][0]
        self.assertEqual((catchup["missed_revision"], catchup["snapshot_revision"]), (2, 3))
        self.assertEqual(result["summary"]["missing"], 2)

    def test_snapshot_at_expected_revision_does_not_clear_live_delivery(self):
        result = analyze_peer_delivery(
            [revision("g", "b", "l", 1, ["peer"], "h1")],
            [projection("g", "b", "l", 1, "peer", "h1", "snapshot")],
        )
        self.assertEqual(result["summary"]["observed"], 0)
        self.assertEqual(result["summary"]["missing"], 1)
        self.assertEqual(result["snapshot_catchup"], [])

    def test_missing_delivery_accounting_scales_without_snapshot_observations(self):
        accepted = [revision("g", "b", "l", number, ["peer"], f"h{number}")
                    for number in range(1, 5001)]
        started = time.perf_counter()
        result = analyze_peer_delivery(accepted, [])
        elapsed = time.perf_counter() - started
        self.assertEqual(result["summary"]["missing"], 5000)
        self.assertLess(elapsed, 2.5)

    def test_repeated_emission_and_unexpected_recipient_are_distinct(self):
        accepted = [revision("g", "b", "l", 1, ["expected"], "h1")]
        observed = [
            projection("g", "b", "l", 1, "expected", "h1"),
            projection("g", "b", "l", 1, "expected", "h1"),
            projection("g", "b", "l", 1, "intruder", "h1"),
        ]
        result = analyze_peer_delivery(accepted, observed)
        self.assertEqual(result["summary"]["repeated"], 1)
        self.assertEqual(result["summary"]["unexpected"], 1)
        self.assertEqual(result["summary"]["observed"], 1)

    def test_unexpected_snapshot_does_not_count_as_catchup(self):
        accepted = [
            revision("g", "b", "l", 1, ["peer"], "h1"),
            revision("g", "b", "l", 2, ["peer"], "h2"),
            revision("g", "b", "l", 3, ["other"], "h3"),
        ]
        result = analyze_peer_delivery(accepted, [
            projection("g", "b", "l", 1, "peer", "h1"),
            projection("g", "b", "l", 3, "peer", "h3", "snapshot"),
        ])
        self.assertEqual(result["snapshot_catchup"], [])
        self.assertEqual(result["summary"]["unexpected"], 1)

    def test_snapshot_in_another_scope_does_not_count_as_catchup(self):
        accepted = [
            revision("g", "b", "l", 1, ["peer"], "h1"),
            revision("g", "b", "l", 2, ["peer"], "h2"),
        ]
        for scope in [("other", "b", "l"), ("g", "other", "l"),
                      ("g", "b", "other")]:
            with self.subTest(scope=scope):
                result = analyze_peer_delivery(accepted, [
                    projection(*scope, 2, "peer", "h2", "snapshot")
                ])
                self.assertEqual(result["snapshot_catchup"], [])
                self.assertEqual(result["summary"]["unexpected"], 1)

    def test_confirmed_exclusions_and_missing_eligibility_are_separate(self):
        accepted = [revision("g", "b", "l", 1, ["eligible"], "h1")]
        result = analyze_peer_delivery(
            accepted, [projection("g", "b", "l", 1, "eligible", "h1")],
            confirmed_exclusions=[{"guild_id": "g", "board_id": "b",
                                   "lineage_id": "l", "revision": 1,
                                   "connection_instance": "excluded", "reason": "no-read"}],
            missing_eligibility=[{"guild_id": "g", "board_id": "b",
                                  "lineage_id": "l", "connection_instance": "unknown"}],
        )
        self.assertEqual(result["confirmed_exclusions"][0]["connection_instance"], "excluded")
        self.assertEqual(result["missing_eligibility"][0]["connection_instance"], "unknown")
        self.assertEqual(result["summary"]["expected"], 1)

    def test_idle_control_guild_does_not_create_expected_or_observed_pairs(self):
        result = analyze_peer_delivery(
            [revision("active", "b", "l", 1, ["peer"], "h1")],
            [projection("idle", "idle-board", "idle-lineage", 99, "idle-peer", "idle")],
        )
        self.assertEqual(result["summary"]["expected"], 1)
        self.assertEqual(result["summary"]["unexpected"], 1)
        self.assertEqual(result["summary"]["missing"], 1)

    def test_snapshot_must_match_the_later_accepted_hash_to_count_as_catchup(self):
        accepted = [
            revision("g", "b", "l", 1, ["peer"], "h1"),
            revision("g", "b", "l", 2, ["peer"], "h2"),
        ]
        result = analyze_peer_delivery(accepted, [
            projection("g", "b", "l", 2, "peer", "wrong", "snapshot")
        ])
        self.assertEqual(result["snapshot_catchup"], [])
        self.assertEqual(result["summary"]["hash_mismatch"], 1)

    def test_duplicate_accepted_scope_revision_is_rejected(self):
        record = revision("g", "b", "l", 1, ["peer"], "h1")
        with self.assertRaisesRegex(ValueError, "duplicate accepted revision"):
            analyze_peer_delivery([record, record], [])


if __name__ == "__main__":
    unittest.main()
