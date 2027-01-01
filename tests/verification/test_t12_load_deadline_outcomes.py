"""Offer-relative deadline accounting for synthetic load observations."""

import unittest
from datetime import datetime, timedelta, timezone

from scripts.verification.t12_load_deadline_outcomes import summarize_deadline_outcomes
from scripts.verification.t12_load_statistics import Observation, summarize_run


BASE = datetime(2026, 12, 30, tzinfo=timezone.utc)
BUDGET = timedelta(milliseconds=10)
TICK = timedelta(microseconds=1)


def at(ms):
    return BASE + timedelta(milliseconds=ms)


def report(rows, *, cutoff=at(20), budget=BUDGET):
    return summarize_deadline_outcomes(
        rows, latency_budget=budget, observation_cutoff_at=cutoff
    )


class DeadlineOutcomeTests(unittest.TestCase):
    def test_every_offer_including_late_completions_has_one_category(self):
        rows = [
            Observation(at(0), at(1), at(10), "success", {"ack": 90}),
            Observation(at(2), at(3), at(4), "rejection"),
            Observation(at(5), at(6), at(15) + TICK, "success", {"ack": 0}),
            Observation(at(0), at(11), at(20), "timeout"),
            Observation(at(9), at(9), at(10)),
            Observation(at(0), at(4), at(14)),
            Observation(at(1), at(2)),
            Observation(at(2)),
            Observation(at(18), at(19)),
            Observation(at(20)),
        ]
        result = report(rows)
        self.assertEqual(result["evidence_class"], "fixture")
        self.assertEqual(result["categories"], {
            "on_time_success": 1, "on_time_failure": 1, "on_time_unknown": 1,
            "late_success": 1, "late_failure": 1, "late_unknown": 1,
            "unresolved_overdue": 2, "unresolved_within_budget": 2,
        })
        canonical = summarize_run(
            rows, run_started_at=BASE, warmup_ended_at=BASE, run_ended_at=at(20)
        )
        for key in ("offered", "started", "completed"):
            self.assertEqual(result[key], canonical[key])
        self.assertEqual(sum(result["categories"].values()), result["offered"])
        self.assertEqual(result["unresolved_at_deadline"], 5)
        self.assertEqual(result["missed_before_start"], 2)
        self.assertEqual(report(tuple(reversed(rows))), result)

    def test_changing_the_budget_preserves_the_observed_outcome(self):
        for outcome, disposition in (
            ("success", "success"), (None, "unknown"), ("timeout", "failure"),
            ("loss", "failure"), ("conflict", "failure"), ("rejection", "failure"),
            ("throttle", "failure"),
        ):
            row = Observation(at(3), at(8), at(13), outcome)
            for budget, timing in (
                (BUDGET - TICK, "late"), (BUDGET, "on_time"), (BUDGET + TICK, "on_time")
            ):
                with self.subTest(outcome=outcome, budget=budget):
                    result = report([row], budget=budget)
                    self.assertEqual(result["categories"][f"{timing}_{disposition}"], 1)
                    self.assertEqual(sum(result["categories"].values()), 1)
                    self.assertEqual(result["unresolved_at_deadline"], int(timing == "late"))
                    self.assertEqual(result["missed_before_start"], 0)

    def test_completion_wins_a_tie_when_cutoff_equals_deadline(self):
        rows = [
            Observation(BASE, at(10), at(10), "success"),
            Observation(BASE, BASE, at(10), "conflict"),
            Observation(BASE, at(10)),
            Observation(BASE),
        ]
        result = report(rows, cutoff=at(10))
        self.assertEqual(result["categories"]["on_time_success"], 1)
        self.assertEqual(result["categories"]["on_time_failure"], 1)
        self.assertEqual(result["categories"]["unresolved_overdue"], 2)
        self.assertEqual(result["unresolved_at_deadline"], 2)
        self.assertEqual(result["missed_before_start"], 1)

    def test_prestart_misses_include_late_starts_and_overdue_unstarted_offers(self):
        rows = [
            Observation(BASE, at(10), at(11), "loss"),
            Observation(BASE, at(10) + TICK, at(11), "success"),
            Observation(BASE, at(20)),
            Observation(BASE),
            Observation(at(11)),
        ]
        result = report(rows)
        self.assertEqual(result["unresolved_at_deadline"], 4)
        self.assertEqual(result["missed_before_start"], 3)
        self.assertEqual(result["categories"]["unresolved_within_budget"], 1)

    def test_cutoff_before_deadline_does_not_predict_the_future(self):
        rows = [Observation(BASE), Observation(BASE, BASE)]
        for cutoff in (BASE, at(10) - TICK):
            result = report(rows, cutoff=cutoff)
            self.assertEqual(result["categories"]["unresolved_within_budget"], 2)
            self.assertEqual(result["unresolved_at_deadline"], 0)
            self.assertEqual(result["missed_before_start"], 0)
        self.assertEqual(report(rows, budget=timedelta(seconds=1))["unresolved_at_deadline"], 0)

    def test_mixed_offsets_and_submillisecond_budget(self):
        east = timezone(timedelta(hours=5, minutes=30))
        west = timezone(timedelta(hours=-7))
        offered = BASE.astimezone(east)
        started = (BASE + TICK).astimezone(west)
        end = BASE + 2 * TICK
        rows = [Observation(offered, started, end, "throttle"),
                Observation(offered, end + TICK, (end + TICK).astimezone(west), "loss")]
        result = report(rows, cutoff=(end + TICK).astimezone(east), budget=2 * TICK)
        self.assertEqual(result["categories"]["on_time_failure"], 1)
        self.assertEqual(result["categories"]["late_failure"], 1)
        self.assertEqual(result["missed_before_start"], 1)

    def test_untimed_labels_remain_unresolved_and_missing_labels_stay_unknown(self):
        rows = [
            Observation(BASE, BASE, outcome="success"),
            Observation(at(19), outcome="loss"),
            Observation(BASE, BASE, at(10)),
            Observation(BASE, BASE, at(11)),
        ]
        result = report(rows)
        self.assertEqual(result["untimed_outcomes"], {"success": 1, "loss": 1})
        self.assertEqual(result["completed"], 2)
        for key in ("on_time_unknown", "late_unknown", "unresolved_overdue",
                    "unresolved_within_budget"):
            self.assertEqual(result["categories"][key], 1)
        self.assertEqual(sum(result["categories"].values()), len(rows))

    def test_empty_and_repeated_observations_reconcile(self):
        for size in (0, 1, 100):
            result = report([Observation(BASE)] * size)
            self.assertEqual(result["offered"], size)
            self.assertEqual(sum(result["categories"].values()), size)
            self.assertEqual(result["missed_before_start"], size)

    def test_rejects_missing_invalid_and_contradictory_evidence(self):
        naive = BASE.replace(tzinfo=None)
        for row in (
            None, Observation(None), Observation(naive), Observation(BASE, naive),
            Observation(BASE, BASE, naive), Observation(at(1), BASE),
            Observation(BASE, completed_at=at(2)), Observation(BASE, at(2), at(1)),
            Observation(at(21)), Observation(BASE, at(21)), Observation(BASE, BASE, at(21)),
            Observation(BASE, BASE, at(1), "unknown"), Observation(BASE, outcome=[]),
        ):
            with self.subTest(row=row), self.assertRaises(ValueError):
                report([Observation(BASE), row])

    def test_rejects_invalid_arguments_even_without_observations(self):
        for budget in (None, True, 10, timedelta(0), -TICK):
            with self.subTest(budget=budget), self.assertRaises(ValueError):
                report([], budget=budget)
        for cutoff in (None, "now", BASE.replace(tzinfo=None)):
            with self.subTest(cutoff=cutoff), self.assertRaises(ValueError):
                report([], cutoff=cutoff)
        with self.assertRaises(ValueError):
            report(iter([]))
        with self.assertRaisesRegex(ValueError, "bounded"):
            report([Observation(BASE)] * 1_000_001)


if __name__ == "__main__":
    unittest.main()
