"""Tests for identity-free time bounds layered over positional restore findings."""

from datetime import datetime, timedelta, timezone
import unittest
from zoneinfo import ZoneInfo

from scripts.verification.t11_restore_loss_time import TimeInterval, summarize_time
from scripts.verification.t11_restore_observations import Inventory, Row, compare


SCOPE = ("guild", "board", "lineage")
BASE = datetime(2026, 1, 1, tzinfo=timezone.utc)


def row(position, operation=None, scope=SCOPE):
    return Row(*scope, "actor", operation or f"op{position}", position)


def inventory(rows=(), through=10, board=("guild", "board")):
    return Inventory(*board, through, tuple(rows))


def result(missing, *, cut=5, high_water=10, bound=2, recovered=()):
    return compare(SCOPE, high_water, cut, bound,
                   inventory(missing, high_water), inventory(recovered, high_water))


def interval(start, end=None):
    return TimeInterval(start, start if end is None else end)


class RestoreLossTimeTest(unittest.TestCase):
    def test_adjacent_positions_can_have_distant_ages_without_changing_classification(self):
        early, late = row(6), row(7)
        positional = result((early, late))
        old = interval(BASE)
        recent = interval(BASE + timedelta(days=100))
        fault = interval(BASE + timedelta(days=101))

        report = summarize_time(positional, {early.identity: old, late.identity: recent},
                                fault, 24 * 60 * 60 * 1_000_000)

        self.assertIs(report.comparison, positional)
        self.assertEqual(positional.loss, "within_bound")
        self.assertEqual([(x.earliest_age_us, x.latest_age_us, x.bound_status)
                          for x in report.missing],
                         [(101 * 86400 * 1_000_000, 101 * 86400 * 1_000_000,
                           "definite_breach"),
                          (86400 * 1_000_000, 86400 * 1_000_000, "within_bound")])
        self.assertEqual((report.definite_breaches, report.possible_breaches,
                          report.unmeasured), (1, 0, 0))
        self.assertFalse(hasattr(report.missing[0], "identity"))

    def test_equal_commit_and_fault_times_have_zero_age(self):
        missing = row(6)
        report = summarize_time(result((missing,)), {missing.identity: interval(BASE)},
                                interval(BASE), 0)
        self.assertEqual(report.missing[0].earliest_age_us, 0)
        self.assertEqual(report.missing[0].latest_age_us, 0)
        self.assertEqual(report.missing[0].bound_status, "within_bound")

    def test_exact_threshold_equality_is_not_a_breach(self):
        missing = row(6)
        report = summarize_time(result((missing,)),
                                {missing.identity: interval(BASE)},
                                interval(BASE + timedelta(seconds=5)), 5_000_000)
        self.assertEqual(report.missing[0].earliest_age_us, 5_000_000)
        self.assertEqual(report.missing[0].latest_age_us, 5_000_000)
        self.assertEqual(report.missing[0].bound_status, "within_bound")

    def test_clock_uncertainty_crossing_bound_is_possible_not_definite(self):
        missing = row(6)
        commit = interval(BASE + timedelta(seconds=5), BASE + timedelta(seconds=7))
        fault = interval(BASE + timedelta(seconds=10), BASE + timedelta(seconds=11))
        report = summarize_time(result((missing,)), {missing.identity: commit}, fault,
                                5_000_000)
        self.assertEqual((report.missing[0].earliest_age_us,
                          report.missing[0].latest_age_us,
                          report.missing[0].bound_status),
                         (3_000_000, 6_000_000, "possible_breach"))

    def test_missing_time_witness_or_bound_is_unmeasured(self):
        first, second = row(6), row(7)
        report = summarize_time(result((first, second)),
                                {first.identity: interval(BASE)},
                                interval(BASE + timedelta(seconds=3)), None)
        self.assertEqual([x.bound_status for x in report.missing],
                         ["unmeasured", "unmeasured"])
        report = summarize_time(result((first, second)),
                                {first.identity: interval(BASE)},
                                interval(BASE + timedelta(seconds=3)), 1_000_000)
        self.assertEqual([x.bound_status for x in report.missing],
                         ["definite_breach", "unmeasured"])

    def test_integrity_and_contradictions_remain_independent(self):
        at_cut, contradicted = row(5), row(6, "same")
        clash = row(7, "same")
        positional = compare(SCOPE, 10, 5, 2,
                             inventory((at_cut, contradicted), 10),
                             inventory((clash,), 10))
        report = summarize_time(positional, {at_cut.identity: interval(BASE)},
                                interval(BASE + timedelta(days=1)), 1_000_000)
        self.assertEqual(positional.loss, "contradictory")
        self.assertEqual(positional.contradictions, (contradicted, clash))
        self.assertEqual(positional.missing, (at_cut,))
        self.assertEqual(report.missing[0].bound_status, "definite_breach")
        self.assertEqual(positional.loss, report.comparison.loss)

    def test_other_lineage_collision_does_not_supply_or_conflict_with_witness(self):
        missing = row(6, "shared")
        foreign = row(8, "shared", ("guild", "board", "other-lineage"))
        positional = compare(SCOPE, 10, 5, 2, inventory((missing, foreign), 10),
                             inventory((), 10))
        report = summarize_time(positional, {foreign.identity: interval(BASE)},
                                interval(BASE + timedelta(seconds=4)), 1_000_000)
        self.assertEqual(positional.missing, (missing,))
        self.assertEqual(positional.contradictions, ())
        self.assertEqual(report.missing[0].bound_status, "unmeasured")

    def test_reversed_intervals_naive_times_and_future_commit_are_rejected(self):
        missing = row(6)
        positional = result((missing,))
        with self.assertRaises(ValueError):
            summarize_time(positional,
                           {missing.identity: TimeInterval(BASE + timedelta(seconds=1), BASE)},
                           interval(BASE + timedelta(seconds=2)), 0)
        with self.assertRaises(ValueError):
            summarize_time(positional,
                           {missing.identity: interval(datetime(2026, 1, 1))},
                           interval(BASE + timedelta(seconds=2)), 0)
        with self.assertRaises(ValueError):
            summarize_time(positional,
                           {missing.identity: interval(BASE + timedelta(seconds=3))},
                           interval(BASE + timedelta(seconds=2)), 0)

    def test_dst_fold_ages_use_elapsed_utc_time(self):
        missing = row(6)
        eastern = ZoneInfo("America/New_York")
        commit = datetime(2026, 11, 1, 1, 0, tzinfo=eastern, fold=0)
        fault = datetime(2026, 11, 1, 1, 10, tzinfo=eastern, fold=1)

        report = summarize_time(result((missing,)),
                                {missing.identity: interval(commit)},
                                interval(fault), 15 * 60 * 1_000_000)

        self.assertEqual(report.missing[0].earliest_age_us, 70 * 60 * 1_000_000)
        self.assertEqual(report.missing[0].latest_age_us, 70 * 60 * 1_000_000)
        self.assertEqual(report.missing[0].bound_status, "definite_breach")

    def test_dst_fold_interval_order_and_future_commit_use_utc(self):
        missing = row(6)
        positional = result((missing,))
        eastern = ZoneInfo("America/New_York")
        with self.assertRaises(ValueError):
            summarize_time(positional,
                           {missing.identity: TimeInterval(
                               datetime(2026, 11, 1, 1, 10, tzinfo=eastern, fold=1),
                               datetime(2026, 11, 1, 1, 50, tzinfo=eastern, fold=0))},
                           interval(BASE), 0)
        with self.assertRaises(ValueError):
            summarize_time(positional,
                           {missing.identity: interval(datetime(
                               2026, 11, 1, 1, 30, tzinfo=eastern, fold=1))},
                           interval(datetime(2026, 11, 1, 1, 45,
                                             tzinfo=eastern, fold=0)), 0)


if __name__ == "__main__":
    unittest.main()
