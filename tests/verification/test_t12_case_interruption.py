"""Synthetic event-journal diagnostics for GB-T12 case interruption."""

import unittest

from scripts.verification import t12_case_accounting as accounting
from scripts.verification import t12_case_interruption as interruption


SHA = "a" * 40
RUN = "one-run"
G1 = "GB-T13.G1"
MATRIX = {"rows": [
    {"id": "same", "environment": "offline-a", "gates": [G1],
     "casesByGate": {G1: ["launch", "retry", "mixed", "conflict", "two-starts", "missing", "done"]}},
    {"id": "same", "environment": "offline-b", "gates": [G1],
     "casesByGate": {G1: ["launch"]}},
]}


def start(case, attempt, *, row="same", environment="offline-a", run=RUN, event=None):
    return {"candidateSha": SHA, "runId": run, "eventId": event or f"{attempt}-start",
            "attemptId": attempt, "row": row, "environment": environment,
            "gate": G1, "case": case, "type": "start"}


def finish(case, attempt, outcome, *, row="same", environment="offline-a", run=RUN, event=None):
    return {"candidateSha": SHA, "runId": run, "eventId": event or f"{attempt}-finish",
            "attemptId": attempt, "row": row, "environment": environment,
            "gate": G1, "case": case, "type": "finish", "outcome": outcome}


def analyze(events):
    return interruption.analyze_case_interruption(MATRIX, events, candidate_sha=SHA, run_id=RUN)


def status(report, case, *, environment="offline-a"):
    key = {"row": "same", "environment": environment, "gate": G1, "case": case}
    for group, name in (("fullyObserved", "pass"), ("failed", "fail"), ("pending", "pending")):
        if key in report["accounting"][group]:
            return name
    raise AssertionError(key)


class CaseInterruptionTest(unittest.TestCase):
    def test_worker_stopping_after_start_is_interrupted_and_not_passed(self):
        result = analyze([start("launch", "attempt-1")])
        self.assertEqual(status(result, "launch"), "pending")
        self.assertEqual(result["interruptedAttempts"][0]["attemptId"], "attempt-1")
        self.assertEqual(result["accounting"]["fullyObserved"], [])

    def test_completed_retry_after_interruption_uses_terminal_retry_outcome(self):
        result = analyze([start("retry", "attempt-1"), start("retry", "attempt-2"),
                          finish("retry", "attempt-2", "pass")])
        self.assertEqual(status(result, "retry"), "pass")
        self.assertEqual([item["attemptId"] for item in result["interruptedAttempts"]], ["attempt-1"])
        self.assertEqual(result["incompleteRetries"], [])

    def test_incomplete_retry_keeps_case_pending_even_after_prior_pass(self):
        result = analyze([start("retry", "attempt-1"), finish("retry", "attempt-1", "pass"),
                          start("retry", "attempt-2")])
        self.assertEqual(status(result, "retry"), "pending")
        self.assertEqual(result["incompleteRetries"][0]["attemptId"], "attempt-2")
        self.assertEqual(result["interruptedAttempts"][0]["attemptId"], "attempt-2")

    def test_mixed_failed_and_successful_attempts_preserve_latest_actual_result(self):
        result = analyze([start("mixed", "attempt-1"), finish("mixed", "attempt-1", "fail"),
                          start("mixed", "attempt-2"), finish("mixed", "attempt-2", "pass")])
        self.assertEqual(status(result, "mixed"), "pass")
        self.assertEqual([item["outcome"] for item in result["terminalAttempts"]], ["fail", "pass"])
        self.assertEqual(result["interruptedAttempts"], [])

    def test_stale_run_events_are_separate_and_do_not_account(self):
        result = analyze([start("launch", "old", run="older-run"),
                          finish("launch", "old", "pass", run="older-run")])
        self.assertEqual(status(result, "launch"), "pending")
        self.assertEqual(len(result["staleRunEvents"]), 2)

    def test_exact_duplicate_delivery_is_counted_once(self):
        event = finish("done", "done-1", "pass")
        result = analyze([start("done", "done-1"), event, dict(event)])
        self.assertEqual(status(result, "done"), "pass")
        self.assertEqual(result["duplicateDeliveries"], ["done-1-finish"])

    def test_conflicting_duplicate_delivery_does_not_become_a_pass(self):
        first = finish("conflict", "bad-1", "pass", event="shared-event")
        second = finish("conflict", "bad-1", "fail", event="shared-event")
        result = analyze([start("conflict", "bad-1"), first, second])
        self.assertEqual(status(result, "conflict"), "pending")
        self.assertEqual(result["conflictingDuplicates"], [{"eventId": "shared-event"}])

    def test_conflicting_terminal_duplicates_block_case_even_with_another_finish(self):
        result = analyze([start("conflict", "bad-2"),
                          finish("conflict", "bad-2", "pass", event="first-finish"),
                          finish("conflict", "bad-2", "fail", event="second-finish"),
                          start("conflict", "other-2"), finish("conflict", "other-2", "pass")])
        self.assertEqual(status(result, "conflict"), "pending")
        self.assertEqual(result["conflictingDuplicates"][0]["attemptId"], "bad-2")

    def test_two_starts_block_case_even_with_later_complete_attempt(self):
        result = analyze([start("two-starts", "bad-1", event="first-start"),
                          start("two-starts", "bad-1", event="second-start"),
                          finish("two-starts", "bad-1", "pass"),
                          start("two-starts", "ok-2"), finish("two-starts", "ok-2", "pass")])
        self.assertEqual(status(result, "two-starts"), "pending")
        self.assertEqual(result["conflictingDuplicates"][0]["attemptId"], "bad-1")

    def test_reused_attempt_id_blocks_both_cases_even_with_later_pass(self):
        result = analyze([start("launch", "reused"),
                          finish("done", "reused", "fail", event="reused-finish"),
                          start("done", "ok-done"), finish("done", "ok-done", "pass")])
        self.assertEqual(status(result, "launch"), "pending")
        self.assertEqual(status(result, "done"), "pending")
        self.assertEqual(result["conflictingDuplicates"], [
            {"attemptId": "reused", "row": "same", "environment": "offline-a",
             "gate": G1, "case": "done"},
            {"attemptId": "reused", "row": "same", "environment": "offline-a",
             "gate": G1, "case": "launch"},
        ])

    def test_orphan_finish_and_missing_cases_remain_separate(self):
        result = analyze([finish("launch", "orphan-1", "pass")])
        self.assertEqual(status(result, "launch"), "pending")
        self.assertEqual(result["orphanFinishes"][0]["attemptId"], "orphan-1")
        self.assertEqual(status(result, "missing"), "pending")

    def test_repeated_case_labels_keep_environment_and_gate_identity(self):
        events = [start("launch", "a", environment="offline-a"),
                  finish("launch", "a", "fail", environment="offline-a"),
                  start("launch", "b", environment="offline-b"),
                  finish("launch", "b", "pass", environment="offline-b")]
        result = analyze(events)
        self.assertEqual(status(result, "launch", environment="offline-a"), "fail")
        self.assertEqual(status(result, "launch", environment="offline-b"), "pass")

    def test_fully_completed_run_matches_normal_accounting(self):
        events = []
        for index, case_name in enumerate(("launch", "retry", "mixed", "conflict", "two-starts", "missing", "done")):
            attempt = f"complete-{index}"
            outcome = "fail" if case_name == "mixed" else "pass"
            events.extend((start(case_name, attempt), finish(case_name, attempt, outcome)))
        expected_observations = [
            {"candidateSha": SHA, "runId": RUN, "row": "same", "environment": "offline-a",
             "gate": G1, "case": case_name, "outcome": ("fail" if case_name == "mixed" else "pass")}
            for case_name in MATRIX["rows"][0]["casesByGate"][G1]
        ] + [{"candidateSha": SHA, "runId": RUN, "row": "same", "environment": "offline-b",
              "gate": G1, "case": "launch", "outcome": "pass"}]
        events.extend((start("launch", "complete-other-environment", environment="offline-b"),
                       finish("launch", "complete-other-environment", "pass", environment="offline-b")))
        expected = accounting.account_cases(MATRIX, expected_observations,
                                            candidate_sha=SHA, run_id=RUN)
        self.assertEqual(analyze(events)["accounting"], expected)

    def test_rejects_bad_case_run_candidate_and_event_bounds(self):
        for events in (
            [dict(start("launch", "x"), candidateSha="b" * 40)],
            [dict(start("launch", "x"), runId="bad run")],
            [dict(start("launch", "x"), case="unknown")],
            [dict(finish("launch", "x", "maybe"))],
            [start("launch", "x")] * (interruption.MAX_EVENTS + 1),
        ):
            with self.subTest(event_count=len(events)), self.assertRaises(ValueError):
                analyze(events)


if __name__ == "__main__":
    unittest.main()
