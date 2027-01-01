"""Hand-counted synthetic timelines for GB-T11.02.02.T1 and GB-T12.04.01.V1."""

import unittest
from datetime import datetime, timedelta, timezone

from scripts.verification.t12_load_phase_recovery import summarize_phase_recovery
from scripts.verification.t12_load_statistics import Observation


def at(seconds):
    return datetime(2026, 12, 30, tzinfo=timezone.utc) + timedelta(seconds=seconds)


def instant(second, outcome="success"):
    return Observation(at(second), at(second), at(second), outcome)


# [0, 2) has one offer and success per second and zero backlog.
# [2, 3) is the declared burst. The first possible hold is [3, 5).
BASE = [instant(0), instant(1)]
BURST = [instant(2), instant(2.5)]


def report(rows, *, cutoff=5, **options):
    parameters = dict(
        baseline_started_at=at(0), baseline_ended_at=at(2),
        burst_started_at=at(2), burst_ended_at=at(3),
        observation_cutoff_at=at(cutoff), coverage=[(at(0), at(cutoff))],
        tolerance=0, hold_duration=timedelta(seconds=2),
    )
    parameters.update(options)
    return summarize_phase_recovery(rows, **parameters)


class PhaseRecoveryTests(unittest.TestCase):
    def assert_unobserved(self, result, reason):
        self.assertEqual(result["status"], "unobserved")
        self.assertEqual(result["reason"], reason)
        self.assertIsNone(result["recovered_at"])
        self.assertIsNone(result["confirmed_at"])
        self.assertIsNone(result["recovery_seconds"])

    def test_relapse_restarts_hold_and_sustained_return_has_two_times(self):
        # The extra offer at 4.25 is outstanding only until 4.75. Checking
        # backlog just at the ends would miss the entire relapse.
        rows = BASE + BURST + [
            instant(3), instant(4), Observation(at(4.25), at(4.5), at(4.75), "success"),
            instant(5),
        ]
        self.assert_unobserved(report(rows, cutoff=6), "hold_not_met")
        result = report(rows + [instant(6)], cutoff=7)
        self.assertEqual(result["evidence_class"], "fixture")
        self.assertEqual(result["status"], "observed")
        self.assertEqual(result["recovered_at"], at(5))
        self.assertEqual(result["confirmed_at"], at(7))
        self.assertEqual(result["recovery_seconds"], 2)
        self.assertEqual([w["peak_backlog"] for w in result["windows"]], [0, 1, 0, 0])
        self.assertEqual([w["backlog"] for w in result["windows"]], [0, 0, 0, 0])

    def test_carry_in_and_tied_events_are_counted_once_in_any_order(self):
        # The offer at -1 occupies one slot until 0.5. At 0.5 and 1.5
        # the occupant changes but the peak stays one. At 3 the last
        # carry-in and the new instantaneous offer both complete.
        rows = [
            Observation(at(-1), at(-0.5), at(0.5), "success"),
            Observation(at(0.5), at(1), at(1.5), "success"),
            Observation(at(1.5), at(2.5), at(3), "success"),
            *BURST, instant(3), instant(4),
        ]
        result = report(rows)
        self.assertEqual(result, report(tuple(reversed(rows))))
        baseline = result["baseline"]
        self.assertEqual((baseline["offered"], baseline["started"], baseline["successful"]), (2, 1, 2))
        self.assertEqual((baseline["waiting"], baseline["running"], baseline["peak_backlog"]), (1, 0, 1))
        burst = result["burst"]
        self.assertEqual((burst["offered"], burst["started"], burst["running"]), (2, 3, 1))
        first = result["windows"][0]
        self.assertEqual((first["successful"], first["peak_backlog"]), (2, 0))
        self.assertEqual(result["recovered_at"], at(3))
        self.assertEqual(result["confirmed_at"], at(5))
        self.assertEqual(result["recovery_seconds"], 0)

    def test_waiting_and_running_are_both_unfinished_despite_normal_throughput(self):
        rows = BASE + [Observation(at(2)), Observation(at(2), at(2.25)), instant(3), instant(4)]
        result = report(rows)
        self.assert_unobserved(result, "hold_not_met")
        for window in result["windows"]:
            self.assertEqual((window["waiting"], window["running"], window["backlog"]), (1, 1, 2))
            self.assertEqual(window["throughput_per_second"], 1)

    def test_work_offered_between_baseline_and_burst_blocks_the_first_window(self):
        rows = BASE + [
            Observation(at(2.5), at(3), at(4.25), "timeout"),
            instant(3), instant(3.5), instant(4), instant(5), instant(6),
        ]
        result = report(rows, burst_started_at=at(3), burst_ended_at=at(4), cutoff=7)
        self.assertEqual(result["baseline"]["peak_backlog"], 0)
        self.assertEqual(result["burst"]["started"], 3)
        self.assertEqual(result["windows"][0]["failures"], {"timeout": 1})
        self.assertEqual(result["recovered_at"], at(5))
        self.assertEqual(result["confirmed_at"], at(7))

    def test_terminal_failures_drain_backlog_but_never_replace_successes(self):
        failures = ["timeout", "loss", "throttle", "conflict", "rejection"]
        rows = BASE + [Observation(at(2), at(2.5), at(3), f) for f in failures]
        result = report(rows + [instant(3, "timeout"), instant(4)])
        self.assert_unobserved(result, "hold_not_met")
        first = result["windows"][0]
        self.assertEqual(first["completed"], 6)
        self.assertEqual(first["failures"], {
            "timeout": 2, "loss": 1, "throttle": 1, "conflict": 1, "rejection": 1,
        })
        self.assertEqual((first["backlog"], first["throughput_per_second"]), (0, 0))

    def test_trace_totals_include_the_partial_tail_and_exact_cutoff(self):
        rows = BASE + BURST + [instant(3), instant(4, "loss"), instant(4.5, "timeout"),
                              Observation(at(4), outcome="loss")]
        result = report(rows, cutoff=4.5)
        self.assert_unobserved(result, "trace_ended")
        self.assertEqual(len(result["windows"]), 1)
        self.assertEqual(result["trace"], {
            "offered": 8, "started": 7, "completed": 7, "successful": 5,
            "failures": {"loss": 1, "timeout": 1}, "unclassified": 0,
        })

    def test_subsecond_windows_and_offset_equivalent_events(self):
        offset = timezone(timedelta(hours=2))
        # Two successes/s, then a three-offer burst. A 0.75s hold needs
        # two complete half-second windows, even with all events at the left.
        rows = BASE + [instant(0.5), instant(1.5)] + BURST + [instant(2.5), instant(3)]
        stamp = at(3.5).astimezone(offset)
        rows.append(Observation(stamp, stamp, at(3.5), "success"))
        result = report(rows, cutoff=4, window=timedelta(seconds=0.5),
                        hold_duration=timedelta(seconds=0.75))
        self.assertEqual(result["baseline"]["throughput_per_second"], 2)
        self.assertEqual(result["windows"][1]["throughput_per_second"], 2)
        self.assertEqual(result["confirmed_at"], at(4))

    def test_stopped_or_reduced_demand_cannot_be_masked_by_old_completions(self):
        # Both baseline seconds have two offers and two successes. A spare
        # from before the baseline keeps its peak backlog at one.
        baseline = BASE * 2 + [Observation(at(-1), at(-1), at(2), "success")]
        rows = baseline + [Observation(at(2), at(2), at(3), "success"),
                           Observation(at(2), at(2), at(4), "success")]
        self.assert_unobserved(report(rows + [instant(3), instant(4)]), "hold_not_met")
        stopped = BASE + [Observation(at(2), at(2), at(3), "success")]
        self.assert_unobserved(report(stopped + [instant(4), instant(5)], cutoff=6), "demand_stopped")

    def test_tolerance_includes_exact_demand_throughput_and_backlog_limits(self):
        # Four offers/s and successes/s with a baseline peak of two.
        rows = BASE * 4 + [Observation(at(-1), at(-1), at(2), "success")] * 2
        rows += [Observation(at(2))] * 3 + [instant(3), instant(4)] * 2
        self.assertEqual(report(rows, tolerance=0.5)["confirmed_at"], at(5))
        self.assert_unobserved(report(rows, tolerance=0.49), "hold_not_met")
        self.assert_unobserved(report(rows + [Observation(at(2))], tolerance=0.5), "hold_not_met")

    def test_decimal_tolerance_is_inclusive_without_rounding_down_the_rate_floor(self):
        rows = BASE * 10 + BURST + [instant(3), instant(4)] * 3
        self.assertEqual(report(rows, tolerance=0.7)["confirmed_at"], at(5))
        self.assert_unobserved(report(rows, tolerance=0.699999), "hold_not_met")

    def test_short_trace_and_partial_window_cannot_confirm_a_hold(self):
        rows = BASE + BURST + [instant(3), instant(4)]
        self.assert_unobserved(report(rows, cutoff=4.999999), "trace_ended")
        self.assert_unobserved(report(BASE + BURST, cutoff=2.5), "trace_ended")
        self.assert_unobserved(report(rows, hold_duration=timedelta(seconds=2.1)), "trace_ended")
        short = report(BASE, cutoff=1.5)
        self.assert_unobserved(short, "insufficient_baseline")
        self.assertEqual(short["baseline"]["end"], at(1.5))
        self.assertIsNone(short["burst"])

    def test_overlap_or_new_burst_censors_only_unconfirmed_recovery(self):
        rows = BASE + BURST + [instant(3), instant(4), instant(5), instant(6)]
        for second in (2.5, 3, 4.999999):
            with self.subTest(second=second):
                self.assert_unobserved(report(rows, cutoff=7, next_burst_started_at=at(second)),
                                       "next_burst")
        result = report(rows, cutoff=7, next_burst_started_at=at(5))
        self.assertEqual(result["confirmed_at"], at(5))
        self.assertEqual(len(result["windows"]), 2)

    def test_missing_coverage_or_outcome_is_not_success(self):
        rows = BASE + BURST + [instant(3), instant(4)]
        for coverage in ([], [(at(0.1), at(5))], [(at(0), at(4.9))],
                         [(at(0), at(3.5)), (at(3.500001), at(5))]):
            with self.subTest(coverage=coverage):
                self.assert_unobserved(report(rows, coverage=coverage), "incomplete_coverage")
        result = report(rows, coverage=[(at(3), at(5)), (at(0), at(3))])
        self.assertEqual(result["confirmed_at"], at(5))
        result = report(rows + [instant(3, None)])
        self.assert_unobserved(result, "incomplete_coverage")
        self.assertEqual(result["windows"][0]["unclassified"], 1)

    def test_empty_short_or_inactive_baseline(self):
        post = BURST + [instant(3), instant(4)]
        for baseline in ([], [instant(0), instant(0.5)], [instant(0, "loss"), instant(1, "loss")]):
            with self.subTest(baseline=baseline):
                self.assert_unobserved(report(baseline + post), "insufficient_baseline")
        self.assert_unobserved(report(BASE + post, baseline_started_at=at(1)), "insufficient_baseline")

    def test_no_observed_burst_offers_cannot_show_recovery(self):
        self.assert_unobserved(report(BASE + [instant(3), instant(4)]), "no_burst_offers")

    def test_elapsed_time_cannot_expand_into_unbounded_windows(self):
        with self.assertRaisesRegex(ValueError, "windows"):
            report([], window=timedelta(microseconds=1))

    def test_invalid_configuration_and_observation_chronology(self):
        for invalid in (
            {"tolerance": True}, {"tolerance": -0.1}, {"tolerance": 1}, {"tolerance": float("nan")},
            {"hold_duration": timedelta(0)}, {"window": timedelta(0)},
            {"baseline_started_at": at(0).replace(tzinfo=None)}, {"baseline_ended_at": at(2.5)},
            {"burst_ended_at": at(2)}, {"coverage": [(at(2), at(1))]},
            {"next_burst_started_at": at(1)},
        ):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                report([], **invalid)
        for bad in (
            None, Observation(at(6)), Observation(at(1), at(0)), Observation(at(1), outcome="success"),
            Observation(at(2), completed_at=at(3)), Observation(at(2), at(3), at(2)),
            Observation(at(3), at(4), at(6)), instant(1, "unknown"),
        ):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                report([bad])


if __name__ == "__main__":
    unittest.main()
