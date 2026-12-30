"""Focused tests for synthetic T12 cold-launch milestone correlation."""

import unittest

from scripts.verification.t12_cold_launch_milestones import summarize


def attempt(cache_state="cold", board_bytes=b"synthetic board", object_count=1, events=()):
    return {
        "cache_state": cache_state,
        "board_bytes": board_bytes,
        "object_count": object_count,
        "events": list(events),
    }


def event(kind, time, **fields):
    return {"type": kind, "timestamp_ms": time, **fields}


class ColdLaunchMilestoneTests(unittest.TestCase):
    def test_late_required_asset_flags_usable_time_before_last_prerequisite(self):
        result = summarize([attempt(events=[
            event("user_launch", 100),
            event("authorized", 200),
            event("asset_required", 250, asset="font"),
            event("asset_ready", 500, asset="font"),
            event("board_usable", 450, accepted=True, usable=True),
        ])])
        self.assertEqual(result["counts"]["usable_before_prerequisite"], 1)
        self.assertEqual(result["samples"], [{"cache_state": "cold", "elapsed_ms": 350}])

    def test_no_required_assets_needs_only_launch_auth_and_usable_board(self):
        result = summarize([attempt(events=[
            event("user_launch", 10), event("authorized", 40),
            event("board_usable", 90, accepted=True, usable=True),
        ])])
        self.assertEqual(result["counts"]["cold_complete"], 1)
        self.assertEqual(result["samples"][0]["elapsed_ms"], 80)

    def test_placeholder_before_authentication_is_not_usable(self):
        result = summarize([attempt(events=[
            event("user_launch", 10),
            event("board_usable", 20, accepted=False, usable=True),
            event("authorized", 40),
        ])])
        self.assertEqual(result["counts"]["missing_observations"], 1)
        self.assertEqual(result["samples"], [])

    def test_mixed_clocks_are_normalized_and_sdk_ready_does_not_reset_start(self):
        result = summarize([attempt(events=[
            event("user_launch", 1100, clock_offset_ms=1000),
            event("sdk_ready", 1600, clock_offset_ms=1000),
            event("authorized", 5200, clock_offset_ms=5000),
            event("board_usable", 8800, clock_offset_ms=8000, accepted=True, usable=True),
        ])])
        self.assertEqual(result["samples"], [{"cache_state": "cold", "elapsed_ms": 700}])

    def test_interleaved_attempts_are_correlated_independently(self):
        first = attempt(events=[event("user_launch", 0), event("authorized", 10)])
        second = attempt("warm", events=[
            event("user_launch", 100), event("authorized", 120),
            event("board_usable", 180, accepted=True, usable=True),
        ])
        first["events"].append(event("board_usable", 80, accepted=True, usable=True))
        result = summarize([first, second])
        self.assertEqual(result["counts"]["total"], 2)
        self.assertEqual(result["counts"]["missing_observations"], 0)
        self.assertEqual(result["samples"], [
            {"cache_state": "cold", "elapsed_ms": 80},
            {"cache_state": "warm", "elapsed_ms": 80},
        ])

    def test_cancellations_and_missing_finish_remain_separate(self):
        cancelled = attempt(events=[event("user_launch", 0), event("cancel", 20)])
        unfinished = attempt(events=[event("user_launch", 0), event("authorized", 25)])
        result = summarize([cancelled, unfinished])
        self.assertEqual(result["counts"]["cancelled"], 1)
        self.assertEqual(result["counts"]["missing_observations"], 1)

    def test_both_corpus_ceilings_exclude_out_of_profile_samples(self):
        events = [event("user_launch", 0), event("authorized", 10),
                  event("board_usable", 20, accepted=True, usable=True)]
        result = summarize([
            attempt(object_count=1001, events=events),
            attempt(board_bytes=b"x" * (2 * 1024 * 1024 + 1), events=events),
        ])
        self.assertEqual(result["corpus"]["out_of_profile"], 2)
        self.assertEqual(result["counts"]["out_of_profile"], 2)
        self.assertEqual(result["samples"], [])

    def test_aggregate_samples_do_not_return_board_data_or_attempt_ids(self):
        private = b"private synthetic board payload"
        row = attempt(board_bytes=private, events=[
            event("user_launch", 0), event("authorized", 10),
            event("board_usable", 30, accepted=True, usable=True),
        ])
        row["attempt_id"] = "attempt-secret"
        result = summarize([row])
        self.assertNotIn(private, repr(result).encode())
        self.assertNotIn("attempt-secret", repr(result))


if __name__ == "__main__":
    unittest.main()
