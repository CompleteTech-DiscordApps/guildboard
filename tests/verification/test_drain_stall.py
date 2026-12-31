"""Offline, synthetic decision checks for a busy process during maintenance drain."""

import unittest


EXPECTED_EVENTS = (
    "ingress_gated",
    "shutdown_started",
    "safe_observations_collected",
    "drain_budget_result",
    "handoff_recorded",
)


def timeline_is_fenced(events):
    return (
        tuple(event["name"] for event in events) == EXPECTED_EVENTS
        and all(event["ingress_fenced"] is True for event in events)
        and all(left["sequence"] < right["sequence"] for left, right in zip(events, events[1:]))
    )


def classify_observation(observation):
    """Classify only the supplied synthetic fields; never infer a commit."""
    signals = []
    if observation["connection"] == "slow":
        signals.append("slow_connection")
    if observation["durable_operation"] == "pending":
        signals.append("pending_durable_operation")
    if observation["telemetry"] == "incomplete":
        signals.append("incomplete_telemetry")
    if observation["budget"] == "expired":
        signals.append("expired_shutdown_budget")
    return tuple(signals) or ("observed_settled",)


def restart_hold(observation):
    """A synthetic hold rule: unresolved evidence keeps restart review held."""
    unresolved = (
        observation["connection"] in {"slow", "unknown"}
        or observation["durable_operation"] in {"pending", "unknown"}
        or observation["telemetry"] != "complete"
        or observation["budget"] == "expired"
        or observation["receipt_reconciled"] is not True
    )
    return "hold" if unresolved else "review_ready"


class DrainStallRehearsalTest(unittest.TestCase):
    def test_timeline_order_keeps_ingress_fenced_through_handoff(self):
        events = [
            {"name": name, "sequence": sequence, "ingress_fenced": True}
            for sequence, name in enumerate(EXPECTED_EVENTS)
        ]
        self.assertTrue(timeline_is_fenced(events))
        events[2], events[3] = events[3], events[2]
        self.assertFalse(timeline_is_fenced(events))
        events[2], events[3] = events[3], events[2]
        events[3]["ingress_fenced"] = False
        self.assertFalse(timeline_is_fenced(events))

    def test_each_stall_signal_is_distinct_and_keeps_restart_held(self):
        cases = (
            ({"connection": "slow", "durable_operation": "settled", "telemetry": "complete",
              "budget": "within", "receipt_reconciled": True}, "slow_connection"),
            ({"connection": "settled", "durable_operation": "pending", "telemetry": "complete",
              "budget": "within", "receipt_reconciled": False}, "pending_durable_operation"),
            ({"connection": "settled", "durable_operation": "settled", "telemetry": "incomplete",
              "budget": "within", "receipt_reconciled": True}, "incomplete_telemetry"),
            ({"connection": "settled", "durable_operation": "settled", "telemetry": "complete",
              "budget": "expired", "receipt_reconciled": True}, "expired_shutdown_budget"),
        )
        for observation, expected in cases:
            with self.subTest(expected=expected):
                self.assertEqual(classify_observation(observation), (expected,))
                self.assertEqual(restart_hold(observation), "hold")

    def test_overlapping_signals_are_retained_independently(self):
        observation = {
            "connection": "slow",
            "durable_operation": "pending",
            "telemetry": "incomplete",
            "budget": "expired",
            "receipt_reconciled": False,
        }
        self.assertEqual(
            classify_observation(observation),
            ("slow_connection", "pending_durable_operation", "incomplete_telemetry",
             "expired_shutdown_budget"),
        )
        self.assertEqual(restart_hold(observation), "hold")

    def test_exit_without_receipt_reconciliation_does_not_clear_hold(self):
        observation = {
            "connection": "settled",
            "durable_operation": "settled",
            "telemetry": "complete",
            "budget": "within",
            "receipt_reconciled": False,
            "process_exited": True,
        }
        self.assertTrue(observation["process_exited"])
        self.assertEqual(restart_hold(observation), "hold")

    def test_complete_synthetic_observations_only_reach_review_ready(self):
        observation = {
            "connection": "settled",
            "durable_operation": "settled",
            "telemetry": "complete",
            "budget": "within",
            "receipt_reconciled": True,
        }
        self.assertEqual(restart_hold(observation), "review_ready")


if __name__ == "__main__":
    unittest.main()
