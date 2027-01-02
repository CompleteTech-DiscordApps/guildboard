"""Synthetic GB-T11.S1 board-open journeys on a single client clock."""

from dataclasses import replace
from itertools import permutations, product
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from scripts.verification.t11_board_open_assets import (
    MAX_CUTS, MAX_EVENTS, MAX_REQUIRED, Cut, Launch, Manifest, Observation, Scope,
    evaluate_t11_board_open_assets_v1 as evaluate,
)


SCOPE = Scope("guild-a", "board-b", "journey-c")
CLOCK = "client-origin"
LAUNCH = Launch(SCOPE, 10_000, CLOCK, "cold", "allowed", "in_profile")
CUT = Cut(SCOPE, "lineage-d", 7)
A = ("asset-a", "version-1")
B = ("asset-b", "version-2")
INITIAL = Manifest(CUT, LAUNCH.at_ms, CLOCK, (A, B))


def event(offset, asset=None, state="ready", *, cut=CUT, clock=CLOCK, attempt=0):
    return Observation(cut, LAUNCH.at_ms + offset, clock, state, asset, attempt)


def measure(*events, launch=LAUNCH, manifests=(INITIAL,), **options):
    return evaluate(launch, manifests, events, **options)


class BoardOpenAssetsTests(unittest.TestCase):
    def test_final_asset_controls_inclusive_deadline_in_any_arrival_order(self):
        for last, outcome in ((4999, "good"), (5000, "good"), (5001, "bad")):
            for events in permutations((event(10), event(9, A), event(last, B))):
                result = measure(*events)
                self.assertEqual(result["cohort"], "cold")
                self.assertEqual(result["outcome"], outcome)
                self.assertEqual(result["eligible"], 1)
                self.assertEqual(result["usable_ms"], LAUNCH.at_ms + last)
                self.assertEqual(result["elapsed_ms"], last)
                self.assertEqual(result["ready_count"], 2)
                self.assertEqual(result["missing_count"], 0)
                if outcome == "bad":
                    self.assertEqual(result["reason"], "deadline_elapsed")

    def test_warm_hits_require_current_evidence_and_do_not_move_board_time(self):
        warm = replace(LAUNCH, cohort="warm")
        hits = (event(0, A, "warm_hit"), event(2, B, "warm_hit"))
        result = measure(*hits, event(80), launch=warm)
        self.assertEqual((result["cohort"], result["elapsed_ms"]), ("warm", 80))
        self.assertEqual(measure(*hits, launch=warm)["outcome"], "unknown")
        self.assertEqual(measure(event(80), launch=warm)["missing_count"], 2)
        self.assertEqual(measure(*hits, event(80))["cohort"], "cold")

    def test_explicit_empty_manifest_still_requires_the_board(self):
        empty = (replace(INITIAL, required=()),)
        self.assertEqual(measure(manifests=empty)["outcome"], "unknown")
        result = measure(event(0), event(6000, A), manifests=empty)
        self.assertEqual((result["elapsed_ms"], result["required_count"]), (0, 0))
        self.assertEqual(measure(event(0), manifests=())["outcome"], "unknown")

    def test_optional_and_unrelated_evidence_cannot_fill_or_block(self):
        unexpected = [
            event(2, ("other", "version-2")),
            event(2, ("asset-b", "version-1"), "warm_hit"),
            event(2, B, cut=replace(CUT, revision=6)),
            event(2, B, cut=replace(CUT, lineage="retired")),
        ]
        for field in ("guild", "board", "journey"):
            foreign = replace(CUT, scope=replace(SCOPE, **{field: "foreign"}))
            unexpected.extend((event(2, B, cut=foreign), event(2, cut=foreign)))
        rows = [event(0), event(1, A), *unexpected]
        result = measure(*rows)
        self.assertEqual((result["outcome"], result["missing_count"]), ("unknown", 1))
        self.assertEqual(result["ignored_count"], len(unexpected))
        result = measure(*rows, event(3, B), event(6000, ("other", "v")),
                         event(2, ("other", "v"), "dependency_failed", clock="remote"),
                         event(2, ("asset-a", "old"), "invalidated"))
        self.assertEqual(result["elapsed_ms"], 3)
        self.assertIsNone(measure(*unexpected, event(1, A), event(2, B))["usable_ms"])

    def test_replays_and_later_changes_do_not_move_the_first_overlap(self):
        ready = event(4, A)
        partial = measure(event(0), ready, ready, event(7, A))
        self.assertEqual((partial["ready_count"], partial["duplicate_count"]), (1, 1))
        self.assertIsNone(partial["elapsed_ms"])
        result = measure(ready, ready, event(0), event(5, B), event(6, A, "invalidated"),
                         event(8, B, "dependency_failed", attempt=1), event(9, A, attempt=1),
                         manifests=(INITIAL, INITIAL))
        self.assertEqual((result["outcome"], result["elapsed_ms"]), ("good", 5))

    def test_invalidation_ends_usability_even_at_the_same_tick(self):
        for item, other in ((A, None), (None, A)):
            events = (event(0, other), event(1, item), event(3, item, "invalidated"),
                      event(3, B), event(4, item))
            for rows in (events, events[::-1]):
                self.assertIsNone(measure(*rows)["usable_ms"])
                result = measure(*rows, event(10, item, attempt=1))
                self.assertEqual(result["elapsed_ms"], 10)

    def test_retry_does_not_reset_launch_or_allow_stale_completions(self):
        rows = (event(1), event(2, A), event(4900, B, "dependency_failed", attempt=1),
                event(4901, B, attempt=0))
        self.assertEqual(measure(*rows)["reason"], "dependency_unavailable")
        for last, outcome in ((5000, "good"), (5001, "bad")):
            result = measure(event(last, B, attempt=2), *rows)
            self.assertEqual((result["elapsed_ms"], result["outcome"]), (last, outcome))
            self.assertEqual(result["failed_count"], 0)

    def test_new_cut_replaces_board_and_manifest_atomically(self):
        for new in (replace(CUT, revision=8), replace(CUT, lineage="new", revision=0)):
            replacement = Manifest(new, LAUNCH.at_ms + 40, CLOCK, (A,))
            manifests = (replacement, INITIAL)
            rows = (event(0), event(1, A), event(40, B), event(39, A, cut=new),
                    event(41, B, "dependency_failed"), event(45, cut=new))
            self.assertIsNone(measure(*rows, manifests=manifests)["elapsed_ms"])
            hit = event(5001, A, "warm_hit", cut=new)
            self.assertIsNone(measure(*rows[:-1], hit, manifests=manifests)["elapsed_ms"])
            result = measure(*rows, hit, manifests=manifests)
            self.assertEqual((result["elapsed_ms"], result["outcome"]), (5001, "bad"))
            self.assertEqual(result["required_count"], 1)
            earlier = measure(*rows, event(39, B), manifests=manifests)
            self.assertEqual(earlier["elapsed_ms"], 39)

    def test_mixed_clocks_cannot_prove_an_overlap(self):
        rows = (event(0), event(1, A), event(2, B))
        for index in range(len(rows)):
            mixed = list(rows)
            mixed[index] = replace(mixed[index], clock_id="other-origin")
            self.assertEqual(measure(*mixed)["outcome"], "unknown")
            self.assertIsNone(measure(*mixed)["elapsed_ms"])
        self.assertIsNone(measure(*rows, event(1, A, "invalidated", clock="other"))["usable_ms"])
        self.assertIsNone(measure(*rows, manifests=(replace(INITIAL, clock_id="other"),))["usable_ms"])

    def test_clock_mismatch_keeps_all_unrelated_observations_in_diagnostics(self):
        optional = [event(i, ("other", "v")) for i in range(32)]
        for i in range(5):
            result = measure(*optional, event(i, A, clock=f"remote-{i}"))
            self.assertEqual(result["reason"], "incomparable_clocks")
            self.assertEqual(result["ignored_count"], len(optional))

    def test_failed_attempt_can_recover_and_replaced_failures_do_not_carry_over(self):
        failure = event(1, A, "dependency_failed")
        self.assertEqual(measure(event(0), failure, event(2, B))["outcome"], "bad")
        rows = (event(0), failure, event(2, B), event(3, A, attempt=1))
        self.assertEqual(measure(*rows)["elapsed_ms"], 3)
        new = replace(CUT, revision=8)
        manifests = (INITIAL, Manifest(new, LAUNCH.at_ms + 2, CLOCK, (A, B)))
        result = measure(*rows, event(4, cut=new), manifests=manifests)
        self.assertEqual((result["outcome"], result["missing_count"]), ("unknown", 2))

    def test_missing_evidence_is_distinct_from_known_failure_and_observed_timeout(self):
        rows = (event(0), event(1, A))
        missing = measure(*rows)
        self.assertEqual((missing["outcome"], missing["eligible"]), ("unknown", 1))
        self.assertIsNone(missing["elapsed_ms"])
        timed_out = measure(*rows, complete_through_deadline=True)
        self.assertEqual((timed_out["outcome"], timed_out["reason"]), ("bad", "deadline_elapsed"))
        for failed in (event(1, B, "dependency_failed"), event(0, None, "dependency_failed")):
            result = measure(event(1, A), failed)
            self.assertEqual((result["outcome"], result["eligible"]), ("bad", 1))
            self.assertEqual(result["reason"], "dependency_unavailable")
            self.assertIsNone(result["usable_ms"])

    def test_exclusions_and_unknown_eligibility_are_outside_the_denominator(self):
        for authorization, profile, outcome in (
            ("denied", "in_profile", "excluded_denied"),
            ("allowed", "abuse", "excluded_abuse"),
            ("allowed", "unsupported", "excluded_unsupported"),
            ("allowed", "out_of_profile", "excluded_out_of_profile"),
            ("unknown", "in_profile", "unknown_eligibility"),
            ("allowed", "unknown", "unknown_eligibility"),
        ):
            launch = replace(LAUNCH, authorization=authorization, profile=profile)
            for state in ("ready", "dependency_failed"):
                result = measure(event(1), event(1, A), event(1, B, state), launch=launch)
                self.assertEqual((result["outcome"], result["eligible"]), (outcome, 0))
                self.assertIsNone(result["elapsed_ms"])

    def test_first_overlap_matches_discrete_half_open_intervals(self):
        intervals = ((0, 2), (0, 4), (1, 3), (2, 4), (3, 4))
        for spans in product(intervals, repeat=3):
            rows = []
            for item, (start, end) in zip((None, A, B), spans):
                rows.extend((event(start, item), event(end, item, "invalidated")))
            expected = next((t for t in range(4) if all(s <= t < e for s, e in spans)), None)
            self.assertEqual(measure(*reversed(rows))["elapsed_ms"], expected, spans)

    def test_bounded_redacted_results_and_validation_errors(self):
        result = measure(event(1, A), event(2, B, "dependency_failed"), event(3))
        self.assertEqual((result["required_count"], result["ready_count"],
                          result["failed_count"], result["missing_count"]), (2, 1, 1, 0))
        for key, value in result.items():
            if key.endswith("_count"):
                self.assertIs(type(value), int)
                self.assertIn(value, range(MAX_EVENTS + 1))
        for token in (SCOPE.guild, SCOPE.board, SCOPE.journey, CLOCK, CUT.lineage, *A, *B):
            self.assertNotIn(token, repr(result))
        with self.assertRaises(ValueError) as error:
            measure(event(1, A, "private-value"))
        self.assertNotIn("private-value", str(error.exception))

    def test_invalid_evidence_rejected_even_after_a_valid_completion(self):
        for bad in (replace(event(0), at_ms=True), event(-1), event(0.5),
                    event(2**53), event(1, A, attempt=False), event(1, A, attempt=-1),
                    event(1, ("a", "")), event(1, ("a", "b" * 129)),
                    event(1, "asset"), event(1, None, "warm_hit"),
                    event(1, cut=replace(CUT, revision=True)), event(1, clock="")):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                measure(event(0), event(0, A), event(0, B), bad)
        for changes in (dict(cohort="invalid"), dict(authorization=True), dict(profile=""),
                        dict(at_ms=-1), dict(scope=replace(SCOPE, guild=""))):
            with self.assertRaises(ValueError):
                measure(launch=replace(LAUNCH, **changes))
        with self.assertRaises(ValueError):
            measure(complete_through_deadline=1)

    def test_conflicting_manifests_and_oversized_inputs_rejected(self):
        for other in (replace(INITIAL, required=(A, A)),
                      replace(INITIAL, required=(A, (A[0], "other"))),
                      replace(INITIAL, required=(B,)),
                      replace(INITIAL, cut=replace(CUT, revision=8)),
                      replace(INITIAL, at_ms=LAUNCH.at_ms + 1, cut=replace(CUT, revision=6)),
                      replace(INITIAL, required=(A,) * (MAX_REQUIRED + 1))):
            with self.assertRaises(ValueError):
                measure(manifests=(INITIAL, other))
        with self.assertRaises(ValueError):
            measure(manifests=(INITIAL,) * (MAX_CUTS + 1))
        with self.assertRaises(ValueError):
            evaluate(LAUNCH, (INITIAL,), [event(0)] * (MAX_EVENTS + 1))

    def test_valid_limits_include_replays_and_the_last_required_version(self):
        assets = tuple((f"key-{i}", "v") for i in range(MAX_REQUIRED))
        manifest = replace(INITIAL, required=assets)
        events = [event(i, item) for i, item in enumerate(assets)]
        events.extend([event(0)] * (MAX_EVENTS - len(events)))
        result = evaluate(LAUNCH, (manifest,), events)
        self.assertEqual(result["elapsed_ms"], MAX_REQUIRED - 1)
        self.assertEqual(result["duplicate_count"], MAX_EVENTS - MAX_REQUIRED - 1)


if __name__ == "__main__":
    unittest.main()
