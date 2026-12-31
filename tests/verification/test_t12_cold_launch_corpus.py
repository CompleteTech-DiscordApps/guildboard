"""Focused tests for the synthetic T12 cold-launch eligibility classifier."""

import unittest

from scripts.verification.t12_cold_launch_corpus import summarize


class ColdLaunchCorpusTests(unittest.TestCase):
    def test_counts_only_cold_in_profile_rows_as_eligible(self):
        rows = [
            {"cache_state": "cold", "board_bytes": b"board", "object_count": 0},
            {"cache_state": "warm", "board_bytes": b"board", "object_count": 1},
            {"cache_state": "cold", "board_bytes": b"x" * (2 * 1024 * 1024), "object_count": 1000},
            {"cache_state": "cold", "board_bytes": b"x" * (2 * 1024 * 1024 + 1), "object_count": 1},
            {"cache_state": "cold", "board_bytes": b"x", "object_count": 1001},
            {"cache_state": None, "board_bytes": b"x", "object_count": 1},
        ]
        self.assertEqual(
            summarize(rows),
            {"total": 6, "cold_eligible": 2, "warm": 1, "missing_evidence": 1, "out_of_profile": 2},
        )

    def test_uses_encoded_byte_length_for_non_ascii_data(self):
        text = "é"
        encoded = text.encode("utf-8")
        self.assertEqual(len(text), 1)
        self.assertEqual(len(encoded), 2)
        result = summarize([{"cache_state": "cold", "board_bytes": encoded, "object_count": 1}])
        self.assertEqual(result["cold_eligible"], 1)

    def test_missing_and_malformed_evidence_is_counted_without_echoing_data(self):
        secret_fixture = b"private synthetic board bytes"
        rows = [
            {"cache_state": "cold", "object_count": 1},
            {"cache_state": "cold", "board_bytes": secret_fixture},
            {"cache_state": "unknown", "board_bytes": secret_fixture, "object_count": 1},
            {"cache_state": "cold", "board_bytes": secret_fixture, "object_count": True},
            None,
        ]
        result = summarize(rows)
        self.assertEqual(
            result,
            {"total": 5, "cold_eligible": 0, "warm": 0, "missing_evidence": 5, "out_of_profile": 0},
        )
        self.assertNotIn(secret_fixture, result.values())

    def test_out_of_profile_warm_rows_are_counted_as_out_of_profile(self):
        rows = [{"cache_state": "warm", "board_bytes": b"x", "object_count": 1001}]
        self.assertEqual(
            summarize(rows),
            {"total": 1, "cold_eligible": 0, "warm": 0, "missing_evidence": 0, "out_of_profile": 1},
        )

    def test_does_not_change_or_retain_input_records(self):
        row = {"cache_state": "cold", "board_bytes": b"unchanged", "object_count": 3}
        original = row.copy()
        result = summarize(iter((row,)))
        self.assertEqual(row, original)
        self.assertEqual(set(result), {"total", "cold_eligible", "warm", "missing_evidence", "out_of_profile"})
        self.assertTrue(all(type(value) is int for value in result.values()))


if __name__ == "__main__":
    unittest.main()
