"""Synthetic launch accounting for GB-T11.02.02.T1 and its T12 consumers."""

import json
import unittest

from scripts.verification.t12_cold_launch_corpus import MAX_OBJECTS, MAX_SERIALIZED_BYTES
from scripts.verification.t12_launch_cache_pairs import MAX_SAMPLES, summarize


def launch(side, trial="trial-a", **changes):
    # Each launch has its own monotonic origin.
    start = 1000 if side == "cold" else 20
    return {
        "evidence_class": "fixture",
        "trial_id": trial,
        "board_id": "sample-board",
        "content_cut": "lineage-a.17",
        "board_bytes": b"synthetic-one",
        "object_count": 1,
        "cache_state": side,
        "cache_evidence": "empty" if side == "cold" else "primed",
        "cache_procedure": "procedure-1",
        "environment": "mapped-network-a",
        "client_profile": "desktop-os-a",
        "client_version": "client-1",
        "app_build": "app-1",
        "sdk_version": "sdk-1",
        "outcome": "usable",
        "launch_ms": start,
        "ready_ms": start + 1,
        "authenticated_ms": start + 2,
        "accepted_ms": start + 3,
        "usable_ms": start + 10,
        **changes,
    }


class LaunchCachePairTests(unittest.TestCase):
    def test_signed_differences_and_order_use_trials_and_each_launch_clock(self):
        rows = [
            launch("warm", "b", usable_ms=27), launch("cold", "a"),
            launch("cold", "b"), launch("warm", "a", usable_ms=35),
            launch("warm", "c"), launch("cold", "c"),
        ]
        result = summarize(rows)
        self.assertEqual(result, summarize(reversed(rows)))
        self.assertEqual(result["pairs"], [
            {"cold_ms": 10, "warm_ms": 15, "warm_minus_cold_ms": 5},
            {"cold_ms": 10, "warm_ms": 7, "warm_minus_cold_ms": -3},
            {"cold_ms": 10, "warm_ms": 10, "warm_minus_cold_ms": 0},
        ])
        self.assertEqual(result["total"], 6)
        for side in ("cold", "warm"):
            self.assertEqual(result["launches"][side]["paired"], 3)

    def test_each_pair_dimension_must_match_including_equal_length_board_contents(self):
        cold = launch("cold")
        other = b"synthetic-two"
        self.assertEqual(len(cold["board_bytes"]), len(other))
        for field, changed in (
            ("trial_id", "trial-b"), ("board_id", "board-b"), ("board_bytes", other),
            ("content_cut", "lineage-a.18"), ("object_count", 2),
            ("client_profile", "mobile"), ("client_version", "client-2"),
            ("app_build", "app-2"), ("sdk_version", "sdk-2"),
            ("environment", "override"), ("cache_procedure", "procedure-2"),
        ):
            with self.subTest(field=field):
                result = summarize([cold, launch("warm", **{field: changed})])
                self.assertEqual(result["pairs"], [])
                for side in ("cold", "warm"):
                    self.assertEqual(result["launches"][side]["unmatched"], 1)

    def test_same_trial_can_have_distinct_cuts_without_cross_pairing(self):
        rows = [
            launch("cold", content_cut="a"), launch("warm", content_cut="b", usable_ms=37),
            launch("warm", content_cut="a"), launch("cold", content_cut="b", usable_ms=1015),
        ]
        result = summarize(rows)
        self.assertEqual([p["warm_minus_cold_ms"] for p in result["pairs"]], [0, 2])
        self.assertEqual(result, summarize(reversed(rows)))

    def test_duplicate_on_either_side_never_selects_a_winner(self):
        for side in ("cold", "warm"):
            with self.subTest(side=side):
                rows = [launch("cold"), launch("warm"), launch(side, usable_ms=2000),
                        launch("cold", "b"), launch("warm", "b")]
                result = summarize(rows)
                self.assertEqual(result, summarize(reversed(rows)))
                self.assertEqual(len(result["pairs"]), 1)
                self.assertEqual(result["duplicate_groups"], 1)
                for cohort in ("cold", "warm"):
                    self.assertEqual(result["launches"][cohort]["ambiguous"],
                                     2 if cohort == side else 1)

    def test_failures_cancellations_and_missing_milestones_survive_pair_filtering(self):
        missing = launch("warm", "d")
        del missing["authenticated_ms"]
        failed = launch("cold", "b", outcome="startup_failed")
        del failed["usable_ms"]
        rows = [
            launch("cold"), launch("warm"),
            failed, launch("warm", "b"),
            launch("cold", "c"), launch("warm", "c", outcome="cancelled"),
            launch("cold", "d"), missing,
            launch("warm", "e", outcome="startup_failed"),
            {"outcome": "startup_failed"},
        ]
        report = summarize(rows)
        self.assertEqual(report, summarize(reversed(rows)))
        self.assertEqual(len(report["pairs"]), 1)
        counts = report["launches"]
        self.assertEqual(counts["cold"]["unmatched"], 2)
        self.assertEqual(counts["warm"]["unmatched"], 1)
        for side in counts:
            self.assertEqual(counts[side]["startup_failed"], 1)
        self.assertEqual(counts["warm"]["cancelled"], 1)
        self.assertEqual(counts["warm"]["incomplete"], 1)
        self.assertEqual(sum(sum(side.values()) for side in counts.values()), len(rows))

    def test_failed_duplicate_is_visible_and_blocks_a_success_only_pair(self):
        rows = [launch("cold"), launch("warm"), launch("warm", outcome="startup_failed")]
        result = summarize(rows)
        self.assertEqual(result["pairs"], [])
        self.assertEqual(result["duplicate_groups"], 1)
        self.assertEqual(result["launches"]["warm"]["startup_failed"], 1)
        self.assertEqual(result["launches"]["warm"]["ambiguous"], 1)

    def test_each_side_requires_its_own_evidence(self):
        for side, other in (("cold", "warm"), ("warm", "cold")):
            for field in launch(side):
                with self.subTest(side=side, missing=field):
                    row = launch(side)
                    del row[field]
                    report = summarize([row, launch(other)])
                    self.assertEqual(report["pairs"], [])
                    cohort = "unknown" if field == "cache_state" else side
                    self.assertEqual(report["launches"][cohort]["incomplete"], 1)
                    self.assertEqual(report["launches"][other]["unmatched"], 1)

    def test_bad_milestones_cache_and_environment_do_not_supply_timings(self):
        for side, other in (("cold", "warm"), ("warm", "cold")):
            for field, value in (
                ("cache_evidence", launch(other)["cache_evidence"]),
                ("client_profile", " "), ("app_build", "x" * 97), ("environment", []),
                ("evidence_class", "real_discord"), ("launch_ms", -1), ("ready_ms", True),
                ("authenticated_ms", 0), ("accepted_ms", 3000), ("usable_ms", float("nan")),
                ("usable_ms", 2**53), ("outcome", "incomplete"), ("object_count", True),
                ("board_bytes", bytearray(b"synthetic-one")),
            ):
                with self.subTest(side=side, field=field):
                    result = summarize([launch(side, **{field: value}), launch(other)])
                    self.assertEqual(result["pairs"], [])
                    self.assertEqual(result["launches"][side]["incomplete"], 1)

    def test_corpus_limits_are_inclusive_and_checked_before_pairing(self):
        boundary = {"board_bytes": b"x" * MAX_SERIALIZED_BYTES, "object_count": MAX_OBJECTS}
        result = summarize([launch("cold", **boundary), launch("warm", **boundary)])
        self.assertEqual(len(result["pairs"]), 1)
        for changes in ({"board_bytes": boundary["board_bytes"] + b"x"},
                        {"object_count": MAX_OBJECTS + 1}):
            result = summarize([launch(side, **changes) for side in ("cold", "warm")])
            self.assertEqual(result["pairs"], [])
            for side in ("cold", "warm"):
                self.assertEqual(result["launches"][side]["out_of_profile"], 1)

    def test_reports_only_counts_and_timings_without_mutating_inputs(self):
        rows = [launch(side, "private-trial", user_id="synthetic-user") for side in ("cold", "warm")]
        rows.extend([{"cache_state": [], "user_id": "synthetic-user"}, None])
        before = [row.copy() if row else row for row in rows]
        report = summarize(iter(rows))
        self.assertEqual(rows, before)
        self.assertEqual(report["launches"]["unknown"]["incomplete"], 2)
        encoded = json.dumps(report)
        for value in ("synthetic", "private-trial", "sample-board", "user_id", "lineage-a"):
            self.assertNotIn(value, encoded)

    def test_empty_and_bounded_streams(self):
        self.assertEqual(summarize([])["pairs"], [])
        self.assertEqual(summarize([None] * MAX_SAMPLES)["total"], MAX_SAMPLES)

        def oversized():
            for _ in range(MAX_SAMPLES + 1):
                yield None
            self.fail("read beyond the overflow item")

        with self.assertRaisesRegex(ValueError, "too many"):
            summarize(oversized())

    def test_full_batch_with_tied_milestones_counts_zero_elapsed_as_observed(self):
        rows = [
            launch(side, str(i), launch_ms=0, ready_ms=0, authenticated_ms=0,
                   accepted_ms=0, usable_ms=0)
            for i in range(MAX_SAMPLES // 2) for side in ("cold", "warm")
        ]
        result = summarize(rows)
        self.assertEqual(result["pairs"], [
            {"warm_minus_cold_ms": 0, "cold_ms": 0, "warm_ms": 0}
        ] * (MAX_SAMPLES // 2))


if __name__ == "__main__":
    unittest.main()
