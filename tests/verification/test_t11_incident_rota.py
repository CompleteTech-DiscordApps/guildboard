"""Synthetic on-call handoff evidence for GB-T11.04.01.T1."""

from pathlib import Path
import sys
import unittest


ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/verification"))
try:
    from t11_incident_rota import (
        MAX_RECORDS, MAX_STEPS, MAX_TICK, Acknowledgement, Handoff, Incident,
        Page, Shift, Step, rehearse_incident_rota_v1,
    )
finally:
    sys.path.pop(0)


INCIDENT = Incident(rule=1, deployment=2, profile=3, journey=4, cohort=5)
SCHEDULE = (Step(tier=1, offset=0), Step(tier=2, offset=5), Step(tier=3, offset=12))
COVERAGE = (Shift(1, "role_A", 0, 30), Shift(2, "role_B", 0, 30), Shift(3, "role_C", 0, 30))


def exercise(*, coverage=COVERAGE, schedule=SCHEDULE, pages=(Page(INCIDENT, 3),),
             acknowledgements=(), exhaust_after=16, as_of=25):
    return rehearse_incident_rota_v1(
        coverage=coverage, schedule=schedule, pages=pages,
        acknowledgements=acknowledgements, exhaust_after=exhaust_after, as_of=as_of,
    )


class IncidentRotaTests(unittest.TestCase):
    def test_adjacent_shifts_use_the_incoming_role_at_the_due_tick(self):
        shifts = [Shift(1, "role_A", 0, 8), Shift(1, "role_B", 8, 20),
                  Shift(2, "role_C", 0, 20)]
        report = exercise(
            schedule=[Step(1, 0), Step(1, 5)], coverage=shifts,
            acknowledgements=[Acknowledgement(INCIDENT, 2, "role_B", 8)],
        )[INCIDENT]
        self.assertEqual(report.handoffs, (
            Handoff(1, 1, 3, 8, "covered", "role_A", None, True),
            Handoff(2, 1, 8, 19, "covered", "role_B", 8, False),
        ))
        self.assertEqual(report.paging, "acknowledged")
        self.assertTrue(report.alert_open)

    def test_overlap_at_one_tier_does_not_pick_a_winner_or_block_the_next(self):
        for role in ("role_B", "role_C"):
            with self.subTest(role=role):
                shifts = [*COVERAGE, Shift(2, role, 7, 9)]
                replies = [Acknowledgement(INCIDENT, 2, "role_B", 8),
                           Acknowledgement(INCIDENT, 2, role, 9),
                           Acknowledgement(INCIDENT, 3, "role_C", 17)]
                report = exercise(coverage=shifts, acknowledgements=replies)[INCIDENT]
                self.assertEqual(report.handoffs, (
                    Handoff(1, 1, 3, 8, "covered", "role_A", None, True),
                    Handoff(2, 2, 8, 15, "ambiguous", None, None, True),
                    Handoff(3, 3, 15, 19, "covered", "role_C", 17, False),
                ))
                self.assertEqual(report.paging, "acknowledged")
                replay = exercise(coverage=shifts[::-1], acknowledgements=replies[::-1])
                self.assertEqual(replay[INCIDENT], report)

    def test_gap_at_deadline_cannot_be_filled_retroactively(self):
        shifts = [COVERAGE[0], Shift(2, "role_B", 0, 7), Shift(2, "role_B", 9, 30), COVERAGE[2]]
        replies = [Acknowledgement(INCIDENT, 2, "role_B", 10)]
        report = exercise(coverage=shifts, acknowledgements=replies, as_of=15)[INCIDENT]
        self.assertEqual(report.handoffs[1], Handoff(2, 2, 8, 15, "gap", None, None, True))
        self.assertEqual(report.handoffs[2].role, "role_C")
        self.assertEqual(report.paging, "waiting")

    def test_duplicates_do_not_reset_the_clock_or_reopen_paging(self):
        pages = [Page(INCIDENT, t) for t in (12, 3, 3, 6, 22)]
        replies = [Acknowledgement(INCIDENT, 2, "role_B", t) for t in (13, 9, 9, 7)]
        original = (pages.copy(), replies.copy())
        report = exercise(pages=pages, acknowledgements=replies)[INCIDENT]
        self.assertEqual((pages, replies), original)
        self.assertEqual(report.first_trigger, 3)
        self.assertEqual(report.handoffs, (
            Handoff(1, 1, 3, 8, "covered", "role_A", None, True),
            Handoff(2, 2, 8, 15, "covered", "role_B", 9, False),
        ))
        self.assertEqual(report.paging, "acknowledged")
        self.assertTrue(report.alert_open)
        self.assertEqual(report, exercise(pages=pages[::-1], acknowledgements=replies[::-1])[INCIDENT])

    def test_simultaneous_incidents_are_distinct_on_every_scope_dimension(self):
        others = [INCIDENT._replace(**{field: 6}) for field in INCIDENT._fields]
        pages = [Page(key, 3) for key in [*others, INCIDENT]]
        reports = exercise(pages=pages, acknowledgements=[
            Acknowledgement(INCIDENT, 1, "role_A", 4),
            Acknowledgement(INCIDENT._replace(rule=7), 2, "role_B", 10),
        ])
        self.assertEqual(set(reports), {INCIDENT, *others})
        self.assertEqual(reports[INCIDENT].paging, "acknowledged")
        self.assertEqual(len(reports[INCIDENT].handoffs), 1)
        for key in others:
            self.assertEqual(reports[key].paging, "exhausted")
            self.assertTrue(all(step.overdue for step in reports[key].handoffs))

    def test_wrong_step_role_or_time_cannot_stop_paging_even_on_repeated_tier(self):
        replies = [
            Acknowledgement(INCIDENT, 1, "role_A", 2),   # before trigger
            Acknowledgement(INCIDENT, 2, "role_A", 7),   # premature
            Acknowledgement(INCIDENT, 1, "role_A", 8),   # expired step
            Acknowledgement(INCIDENT, 2, "role_B", 10),  # different role
            Acknowledgement(INCIDENT, 3, "role_A", 11),  # unscheduled
            Acknowledgement(INCIDENT, 2, "role_A", 19),  # already exhausted
        ]
        report = exercise(schedule=[Step(1, 0), Step(1, 5)], acknowledgements=replies)[INCIDENT]
        self.assertEqual(report.paging, "exhausted")
        self.assertEqual([step.acknowledged_at for step in report.handoffs], [None, None])
        self.assertTrue(all(step.overdue for step in report.handoffs))

    def test_waiting_and_exhaustion_follow_the_exercise_clock(self):
        schedule = [Step(3, 2), Step(1, 6)]
        self.assertEqual(exercise(as_of=2), {})
        self.assertEqual(exercise(schedule=schedule, as_of=4)[INCIDENT].handoffs, ())
        waiting = exercise(schedule=schedule, exhaust_after=8, as_of=10)[INCIDENT]
        self.assertEqual(waiting.paging, "waiting")
        self.assertEqual(waiting.handoffs, (
            Handoff(1, 3, 5, 9, "covered", "role_C", None, True),
            Handoff(2, 1, 9, 11, "covered", "role_A", None, False),
        ))
        exhausted = exercise(schedule=schedule, exhaust_after=8, as_of=11)[INCIDENT]
        self.assertEqual(exhausted.paging, "exhausted")
        self.assertTrue(exhausted.handoffs[-1].overdue)
        self.assertTrue(exhausted.alert_open)

    def test_future_answer_is_invisible_until_observed(self):
        replies = [Acknowledgement(INCIDENT, 1, "role_A", 7)]
        before = exercise(as_of=6, acknowledgements=replies)[INCIDENT]
        self.assertEqual(before.paging, "waiting")
        self.assertEqual(before.handoffs, (Handoff(1, 1, 3, 8, "covered", "role_A", None, False),))
        answered = exercise(as_of=7, acknowledgements=replies)[INCIDENT]
        self.assertEqual(answered.paging, "acknowledged")
        self.assertEqual(answered.handoffs[0].acknowledged_at, 7)
        self.assertTrue(answered.alert_open)

    def test_no_coverage_never_invents_a_responder(self):
        self.assertEqual(exercise(pages=[]), {})
        report = exercise(coverage=[])[INCIDENT]
        self.assertEqual(report.paging, "exhausted")
        self.assertEqual([step.coverage for step in report.handoffs], ["gap"] * 3)
        self.assertTrue(all(step.role is None and step.overdue for step in report.handoffs))

    def test_zero_tick_answer_and_maximum_record_counts(self):
        key = Incident(1, 1, 1, 0, 0)
        report = exercise(
            pages=[Page(key, 0)] * MAX_RECORDS,
            coverage=[Shift(1, "role_A", t, t + 1) for t in range(MAX_RECORDS)],
            acknowledgements=[Acknowledgement(key, 1, "role_A", 0)] * MAX_RECORDS,
            as_of=0,
        )[key]
        self.assertEqual(report.paging, "acknowledged")
        self.assertEqual(report.handoffs, (Handoff(1, 1, 0, 5, "covered", "role_A", 0, False),))

    def test_clock_limit_applies_to_the_original_trigger_plus_final_offset(self):
        trigger = MAX_TICK - MAX_STEPS
        options = dict(schedule=[Step(1, i) for i in range(MAX_STEPS)],
                       exhaust_after=MAX_STEPS, as_of=MAX_TICK)
        pages = [Page(INCIDENT, MAX_TICK), Page(INCIDENT, trigger)]
        report = exercise(pages=pages, **options)[INCIDENT]
        self.assertEqual(report.paging, "exhausted")
        self.assertEqual(len(report.handoffs), MAX_STEPS)
        self.assertEqual(report.handoffs[-1].deadline, MAX_TICK)
        with self.assertRaises(ValueError):
            exercise(pages=[Page(INCIDENT, trigger + 1)], **options)


class InvalidExerciseTests(unittest.TestCase):
    def test_invalid_inputs_reject_the_whole_exercise_without_echoing_values(self):
        cases = (
            {"as_of": False}, {"as_of": -1}, {"as_of": MAX_TICK + 1},
            {"schedule": []}, {"schedule": [Step(1, -1)]}, {"schedule": [Step(0, 1)]},
            {"schedule": [Step(1, 0), Step(2, 0)]}, {"schedule": [Step(1, 5), Step(2, 3)]},
            {"exhaust_after": 12}, {"exhaust_after": 9.5},
            {"coverage": [Shift(1, "role_A", 4, 4)]}, {"coverage": [Shift(1, "role_B", 4, 3)]},
            {"coverage": [Shift(True, "role_A", 1, 2)]},
            {"coverage": [Shift(1, "invalid-input", 1, 2)]},
            {"coverage": [Shift(1, "role_A", -1, 2)]},
            {"coverage": [Shift(1, "role_A", 1, MAX_TICK + 1)]},
            {"pages": [Page(INCIDENT, 0.0)]}, {"pages": [Page(INCIDENT, -1)]},
            {"pages": [Page(INCIDENT._replace(rule=True), 1)]},
            {"pages": [Page(INCIDENT._replace(profile="invalid-input"), 1)]},
            {"pages": [Page(INCIDENT, 0), Page(INCIDENT, MAX_TICK + 1)]},
            {"acknowledgements": [Acknowledgement(INCIDENT, True, "role_A", 4)]},
            {"acknowledgements": [Acknowledgement(INCIDENT, 1, "invalid-input", 4)]},
            {"acknowledgements": [Acknowledgement(INCIDENT, 1, "role_A", -1)]},
            {"acknowledgements": [Acknowledgement(None, 1, "role_A", 3)]},
            {"acknowledgements": [Acknowledgement(INCIDENT, 1, "role_A", 3), None]},
        )
        for index, case in enumerate(cases):
            with self.subTest(index=index, field=list(case)):
                with self.assertRaises(ValueError) as error:
                    exercise(**case)
                self.assertNotIn("invalid-input", str(error.exception))

    def test_reject_unbounded_and_oversized_collections(self):
        for name, row in (("pages", Page(INCIDENT, 0)), ("coverage", COVERAGE[0]),
                          ("acknowledgements", Acknowledgement(INCIDENT, 1, "role_A", 0))):
            with self.subTest(name=name), self.assertRaises(ValueError):
                exercise(**{name: [row] * (MAX_RECORDS + 1)})
        with self.assertRaises(ValueError):
            exercise(schedule=[Step(1, i) for i in range(MAX_STEPS + 1)], exhaust_after=MAX_STEPS + 1)
        rows = iter(COVERAGE)
        with self.assertRaises(ValueError):
            exercise(coverage=rows)
        self.assertEqual(next(rows), COVERAGE[0])


if __name__ == "__main__":
    unittest.main()
