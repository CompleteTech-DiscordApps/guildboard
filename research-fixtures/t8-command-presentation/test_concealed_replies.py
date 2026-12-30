"""Synthetic presentation checks for ADR 0120 concealed command replies.

This fixture demonstrates JSON presentation only. It performs no command,
authorization, transport, Discord SDK, or service work and establishes no
product wording.
"""

import json
import unittest


_GENERIC_SUMMARY = "This request could not be completed."
_CONCEALED_OUTCOMES = frozenset({"missing", "foreign", "unreadable"})


def format_concealed_reply(outcome, command_label, detail_marker):
    """Format an already classified concealed outcome as an inert type 4 reply."""
    if outcome not in _CONCEALED_OUTCOMES:
        raise ValueError("outcome must already be classified as concealed")

    # The label and marker are deliberately unused: neither belongs in a
    # concealed response, and the outcome does not alter its presentation.
    _ = command_label, detail_marker
    return {
        "type": 4,
        "data": {
            "content": _GENERIC_SUMMARY,
            "flags": 64,
            "allowed_mentions": {"parse": []},
        },
    }


def serialize_reply(reply):
    return json.dumps(reply, separators=(",", ":"), sort_keys=True)


def assert_safe_concealed_presentation(test_case, serialized, forbidden_values):
    """Validate decoded fields independently of the formatter implementation."""
    decoded = json.loads(serialized)
    test_case.assertEqual(set(decoded), {"type", "data"})
    test_case.assertEqual(decoded["type"], 4)
    data = decoded["data"]
    test_case.assertEqual(
        set(data), {"content", "flags", "allowed_mentions"}
    )
    test_case.assertEqual(data["content"], _GENERIC_SUMMARY)
    test_case.assertEqual(data["flags"], 64)
    test_case.assertEqual(data["allowed_mentions"], {"parse": []})
    for value in forbidden_values:
        test_case.assertNotIn(value, serialized)


class ConcealedReplyTest(unittest.TestCase):
    def test_missing_foreign_and_unreadable_have_identical_serialized_presentation(self):
        cases = (
            ("missing", "/board inspect", "OPAQUE-MISSING-7f91"),
            ("foreign", "/lock", "OPAQUE-FOREIGN-3a62"),
            ("unreadable", "/unlock", "OPAQUE-UNREADABLE-c845"),
        )
        serialized = [
            serialize_reply(format_concealed_reply(*case)) for case in cases
        ]
        self.assertEqual(serialized[0], serialized[1])
        self.assertEqual(serialized[1], serialized[2])

        for (outcome, command_label, detail_marker), response in zip(cases, serialized):
            with self.subTest(outcome=outcome):
                assert_safe_concealed_presentation(
                    self, response, (command_label, detail_marker)
                )

    def test_mutating_returned_nested_mentions_does_not_change_later_reply(self):
        first = format_concealed_reply("missing", "/board inspect", "OPAQUE-A")
        first["data"]["allowed_mentions"]["parse"].append("users")

        later = serialize_reply(
            format_concealed_reply("foreign", "/unlock", "OPAQUE-B")
        )
        assert_safe_concealed_presentation(self, later, ("/unlock", "OPAQUE-B"))
        self.assertEqual(json.loads(later)["data"]["allowed_mentions"]["parse"], [])

    def test_detail_marker_injected_into_summary_is_detected_when_ephemeral(self):
        marker = "OPAQUE-INJECTED-f019"
        reply = format_concealed_reply("missing", "/board inspect", marker)
        reply["data"]["content"] += " " + marker
        serialized = serialize_reply(reply)
        self.assertEqual(json.loads(serialized)["data"]["flags"], 64)
        with self.assertRaises(AssertionError):
            assert_safe_concealed_presentation(self, serialized, (marker,))

    def test_mention_parsing_enabled_is_detected_when_ephemeral(self):
        reply = format_concealed_reply("foreign", "/lock", "OPAQUE-INJECTED-88ad")
        reply["data"]["allowed_mentions"]["parse"].append("everyone")
        serialized = serialize_reply(reply)
        self.assertEqual(json.loads(serialized)["data"]["flags"], 64)
        with self.assertRaises(AssertionError):
            assert_safe_concealed_presentation(
                self, serialized, ("/lock", "OPAQUE-INJECTED-88ad")
            )

    def test_explicit_mention_targets_are_detected_when_ephemeral(self):
        for field in ("users", "roles"):
            with self.subTest(field=field):
                reply = format_concealed_reply("foreign", "/lock", "OPAQUE-X")
                reply["data"]["allowed_mentions"][field] = ["123456789"]
                serialized = serialize_reply(reply)
                self.assertEqual(json.loads(serialized)["data"]["flags"], 64)
                with self.assertRaises(AssertionError):
                    assert_safe_concealed_presentation(
                        self, serialized, ("/lock", "OPAQUE-X")
                    )

    def test_formatter_accepts_only_preclassified_concealed_outcomes(self):
        with self.assertRaises(ValueError):
            format_concealed_reply("allowed", "/board inspect", "OPAQUE-X")


if __name__ == "__main__":
    unittest.main()
