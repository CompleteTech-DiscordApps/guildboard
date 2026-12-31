import unittest

from scripts.verification.t11_socket_gauges import reconcile


def event(sequence, kind, socket="s1", **scope):
    return {"generation": "p1", "sequence": sequence, "kind": kind,
            "socket": socket, **scope}


def sample(through, sockets, boards, generation="p1"):
    return {"generation": generation, "through": through,
            "readings": {"active_sockets": sockets, "active_boards": boards}}


class SocketGaugeReconciliationTest(unittest.TestCase):
    def test_reconnect_overlap_counts_shared_board_once(self):
        events = [event(0, "open", "old"), event(1, "attach", "old", guild="g", board="b"),
                  event(2, "open", "new"), event(3, "attach", "new", guild="g", board="b"),
                  event(4, "close", "old")]
        self.assertEqual(reconcile(events, [sample(4, 1, 1)])[0]["discrepancies"], {})

    def test_last_departure_and_repeated_close(self):
        events = [event(0, "open"), event(1, "attach", guild="g", board="b"),
                  event(2, "close"), event(3, "close")]
        self.assertEqual(reconcile(events, [sample(3, 0, 0)])[0]["discrepancies"], {})

    def test_equal_board_selectors_in_different_guilds_are_distinct(self):
        events = [event(0, "open", "a"), event(1, "attach", "a", guild="g1", board="b"),
                  event(2, "open", "c"), event(3, "attach", "c", guild="g2", board="b")]
        self.assertEqual(reconcile(events, [sample(3, 2, 2)])[0]["discrepancies"], {})

    def test_simultaneous_changes_use_unique_sequence_order(self):
        events = [event(0, "open", "a"), event(1, "open", "b"),
                  event(2, "close", "a"), event(3, "attach", "b", guild="g", board="b")]
        self.assertEqual(reconcile(events, [sample(3, 1, 1)])[0]["status"], "compared")

    def test_sequence_gap_and_ambiguous_order_are_unresolved(self):
        gap = [event(0, "open"), event(2, "close")]
        duplicate = [event(0, "open"), event(1, "close"), event(1, "open", "s2")]
        self.assertEqual(reconcile(gap, [sample(2, 0, 0)])[0]["status"], "unresolved")
        self.assertEqual(reconcile(duplicate, [sample(1, 1, 0)])[0]["status"], "unresolved")

    def test_missing_sample_is_unresolved(self):
        self.assertEqual(reconcile([event(0, "open")], [{"generation": "p1", "through": 0,
                              "readings": None}])[0]["status"], "unresolved")

    def test_generation_reset_starts_empty(self):
        events = [event(0, "open"), {"generation": "p2", "sequence": 0,
                  "kind": "open", "socket": "new"}]
        cuts = [sample(0, 1, 0), sample(0, 1, 0, "p2")]
        self.assertEqual([row["status"] for row in reconcile(events, cuts)], ["compared", "compared"])

    def test_discrepancy_is_aggregate_and_excludes_identifiers(self):
        result = reconcile([event(0, "open", "private-socket")], [sample(0, 3, 0)])[0]
        self.assertEqual(result["discrepancies"], {
            "active_sockets": {"expected": 1, "observed": 3}})
        self.assertNotIn("private-socket", repr(result))

    def test_invalid_and_oversized_inputs_are_rejected(self):
        self.assertEqual(reconcile(
            [event(0, "attach", guild="g", board="b")], [sample(0, 0, 0)]
        )[0]["status"], "unresolved")
        with self.assertRaises(ValueError):
            reconcile([event(index, "open", f"s{index}") for index in range(100_001)], [])


if __name__ == "__main__":
    unittest.main()
