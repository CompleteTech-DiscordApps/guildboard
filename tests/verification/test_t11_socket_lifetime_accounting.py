import unittest

from scripts.verification.t11_socket_lifetime_accounting import account


def event(at, sequence, kind, socket="s1", generation="p1", **scope):
    return {
        "generation": generation,
        "timestamp": at,
        "sequence": sequence,
        "kind": kind,
        "socket": socket,
        **scope,
    }


def gauge(at, sockets, boards, generation="p1"):
    return {
        "generation": generation,
        "timestamp": at,
        "active_sockets": sockets,
        "active_boards": boards,
    }


class SocketLifetimeAccountingTest(unittest.TestCase):
    def test_reconnect_overlap_counts_one_board_and_cross_checks_steps(self):
        events = [
            event(0, 0, "open", "old"),
            event(0, 1, "attach", "old", guild="g", board="b"),
            event(20, 2, "open", "new"),
            event(20, 3, "attach", "new", guild="g", board="b"),
            event(70, 4, "close", "old"),
            event(100, 5, "close", "new"),
        ]
        gauges = [gauge(0, 1, 1), gauge(20, 2, 1), gauge(70, 1, 1), gauge(100, 0, 0)]
        result = account(events, gauges, 0, 100, opening_state="known_empty")
        self.assertEqual(result["active_socket_ms"], 150)
        self.assertEqual(result["active_board_ms"], 100)
        self.assertEqual(result["gauge_cross_check"], "matched")
        self.assertEqual(result["status"], "complete")

    def test_equal_board_reference_in_different_guilds_counts_twice(self):
        events = [
            event(0, 0, "open", "a"), event(0, 1, "attach", "a", guild="g1", board="same"),
            event(0, 2, "open", "c"), event(0, 3, "attach", "c", guild="g2", board="same"),
            event(50, 4, "close", "a"), event(100, 5, "close", "c"),
        ]
        result = account(events, [], 0, 100, opening_state="known_empty")
        self.assertEqual(result["active_socket_ms"], 150)
        self.assertEqual(result["active_board_ms"], 150)

    def test_socket_changes_board_without_double_counting_transition(self):
        events = [
            event(0, 0, "open"), event(0, 1, "attach", guild="g", board="a"),
            event(40, 2, "detach", guild="g", board="a"),
            event(40, 3, "attach", guild="g", board="b"),
            event(100, 4, "close"),
        ]
        result = account(events, [], 0, 100, opening_state="known_empty")
        self.assertEqual(result["active_socket_ms"], 100)
        self.assertEqual(result["active_board_ms"], 100)

    def test_same_timestamp_events_follow_sequence_order(self):
        events = [
            event(0, 0, "open"), event(0, 1, "attach", guild="g", board="b"),
            event(50, 2, "detach", guild="g", board="b"),
            event(50, 3, "attach", guild="g", board="c"),
            event(100, 4, "close"),
        ]
        result = account(events, [], 0, 100, opening_state="known_empty")
        self.assertEqual(result["active_board_ms"], 100)

    def test_window_clips_active_intervals_and_marks_pending_as_censored(self):
        events = [event(10, 0, "open"), event(20, 1, "attach", guild="g", board="b")]
        result = account(events, [], 30, 80, opening_state="known_empty")
        self.assertEqual(result["active_socket_ms"], 50)
        self.assertEqual(result["active_board_ms"], 50)
        self.assertEqual(result["censored"], {"left": 2, "right": 2})

    def test_unknown_opening_state_is_not_reported_as_zero(self):
        result = account([], [gauge(0, 0, 0)], 0, 100, opening_state="unknown")
        self.assertEqual(result["status"], "unknown")
        self.assertIsNone(result["active_socket_ms"])
        self.assertIsNone(result["active_board_ms"])
        self.assertEqual(result["gauge_cross_check"], "unavailable")

    def test_generation_reset_is_separate_and_incomplete_history_is_unknown(self):
        events = [
            event(0, 0, "open", generation="p1"),
            event(50, 0, "open", "new", generation="p2"),
            event(100, 1, "close", "new", generation="p2"),
        ]
        result = account(events, [], 0, 100, opening_state={"p1": "known_empty", "p2": "known_empty"})
        self.assertEqual(result["active_socket_ms"], 150)
        gap = [event(0, 0, "open"), event(50, 2, "close")]
        self.assertEqual(account(gap, [], 0, 100, opening_state="known_empty")["status"], "unknown")

    def test_gauge_mismatch_is_reported_without_identity_labels(self):
        result = account(
            [event(0, 0, "open", "private"), event(100, 1, "close", "private")],
            [gauge(0, 2, 0), gauge(100, 0, 0)],
            0, 100, opening_state="known_empty",
        )
        self.assertEqual(result["gauge_cross_check"], "mismatch")
        self.assertNotIn("private", repr(result))
        self.assertEqual(result["gauge_active_socket_ms"], 200)

    def test_invalid_input_is_rejected_before_accounting(self):
        with self.assertRaises(ValueError):
            account([event(True, 0, "open")], [], 0, 100, opening_state="known_empty")
        with self.assertRaises(ValueError):
            account([], [gauge(0, -1, 0)], 0, 100, opening_state="known_empty")
        with self.assertRaises(ValueError):
            account([], [], 100, 0, opening_state="known_empty")
        with self.assertRaises(ValueError):
            account([event(0, 0, [])], [], 0, 100, opening_state="known_empty")


if __name__ == "__main__":
    unittest.main()
