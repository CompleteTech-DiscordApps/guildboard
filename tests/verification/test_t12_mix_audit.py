import unittest
import contextlib
import io
import json
import sys
from unittest.mock import patch
from scripts.verification import t12_mix_audit as audit


def event(identity, operation_class, *, board="board-a", actor="actor-a", run="run-a",
          payload=1024, envelope=12, elapsed=60, delivery="new"):
    return {
        "run": run,
        "board": board,
        "actor": actor,
        "identity": identity,
        "operation_class": operation_class,
        "payload_bytes": payload,
        "envelope_bytes": envelope,
        "elapsed_seconds": elapsed,
        "delivery": delivery,
    }


class MixAuditTests(unittest.TestCase):
    def test_all_three_profiles_use_pinned_payload_and_report_exact_mix(self):
        for profile in ("small", "baseline", "stress"):
            with self.subTest(profile=profile):
                row = audit.audit([
                    event("1", "modify"), event("2", "modify"),
                    event("3", "modify"), event("4", "modify"),
                    event("5", "modify"), event("6", "modify"),
                    event("7", "modify"), event("8", "create"),
                    event("9", "create"), event("10", "delete"),
                    event("11", "compound"), event("12", "compound"),
                ], profile=profile)
                self.assertEqual(row["expected_payload_bytes"], 2048 if profile == "stress" else 1024)
                self.assertEqual(row["overall"]["new_commands"], 12)
                self.assertEqual(row["overall"]["class_counts"], {
                    "modify": 7, "create": 2, "delete": 1, "compound": 2,
                })
                self.assertEqual(row["overall"]["observed_mix_percent"], {
                    "modify": "175/3", "create": "50/3", "delete": "25/3", "compound": "50/3",
                })
                deviations = row["overall"]["mix_deviation_percentage_points"]
                self.assertEqual(deviations["modify"], "-35/3")
                self.assertEqual(deviations["create"], "5/3")
                self.assertEqual(deviations["delete"], "-5/3")
                self.assertEqual(deviations["compound"], "35/3")

    def test_boards_are_reported_individually_and_overall(self):
        result = audit.audit([
            event("1", "modify", board="board-a"),
            event("2", "create", board="board-b"),
        ], profile="small")
        boards = {row["board"]: row["new_commands"] for row in result["boards"]}
        self.assertEqual(boards, {"board-a": 1, "board-b": 1})
        self.assertEqual(result["overall"]["new_commands"], 2)

    def test_warmup_is_excluded_before_new_and_retry_accounting(self):
        result = audit.audit([
            event("warm", "modify", elapsed=2),
            event("steady", "create", elapsed=10),
            event("steady", "create", elapsed=11, delivery="retransmission"),
        ], profile="small", warmup_seconds=5)
        self.assertEqual(result["warmup_excluded_events"], 1)
        self.assertEqual(result["overall"]["new_commands"], 1)
        self.assertEqual(result["overall"]["retransmissions"], 1)

    def test_retry_after_warmup_can_reference_a_warmup_command(self):
        result = audit.audit([
            event("warm", "modify", elapsed=2),
            event("warm", "modify", elapsed=10, delivery="retransmission"),
            event("steady", "create", elapsed=11),
        ], profile="small", warmup_seconds=5)
        self.assertEqual(result["overall"]["new_commands"], 1)
        self.assertEqual(result["overall"]["retransmissions"], 1)

    def test_capture_event_limit_is_enforced(self):
        with patch.object(audit, "MAX_EVENTS", 1):
            with self.assertRaisesRegex(ValueError, "event limit"):
                audit.audit([event("1", "modify"), event("2", "modify")], profile="small")

    def test_missing_classes_are_present_with_exact_full_deviation(self):
        result = audit.audit([event("1", "modify")], profile="baseline")
        self.assertEqual(result["overall"]["class_counts"]["compound"], 0)
        self.assertEqual(result["overall"]["mix_deviation_percentage_points"]["compound"], "-5")

    def test_changed_retry_payload_is_separate_and_not_a_new_command(self):
        result = audit.audit([
            event("same", "modify", payload=1024),
            event("same", "modify", payload=1025, delivery="retransmission"),
        ], profile="baseline")
        self.assertEqual(result["overall"]["new_commands"], 1)
        self.assertEqual(result["overall"]["retransmissions"], 1)
        self.assertEqual(result["overall"]["retry_payload_deviations"], [{
            "run": "run-a", "board": "board-a", "actor": "actor-a", "identity": "same",
            "original_payload_bytes": 1024, "retry_payload_bytes": 1025,
            "deviation_bytes": 1,
        }])
        self.assertEqual(result["overall"]["new_payload_bytes"], 1024)
        self.assertEqual(result["overall"]["retransmission_payload_bytes"], 1025)

    def test_identifiers_collide_safely_across_board_actor_and_run_scopes(self):
        result = audit.audit([
            event("same", "modify", board="board-a", actor="actor-a", run="run-a"),
            event("same", "create", board="board-b", actor="actor-a", run="run-a"),
            event("same", "delete", board="board-a", actor="actor-b", run="run-a"),
            event("same", "compound", board="board-a", actor="actor-a", run="run-b"),
        ], profile="small")
        self.assertEqual(result["overall"]["new_commands"], 4)
        self.assertEqual(result["overall"]["class_counts"], {
            "modify": 1, "create": 1, "delete": 1, "compound": 1,
        })

    def test_partial_capture_reports_exact_counts_without_acceptance_tolerance(self):
        result = audit.audit([event("1", "modify")], profile="small", capture_complete=False)
        self.assertEqual(result["capture_status"], "partial")
        self.assertEqual(result["overall"]["mix_deviation_percentage_points"]["create"], "-15")
        self.assertEqual(result["overall"]["class_counts"]["create"], 0)

    def test_retransmissions_and_envelope_bytes_are_separate(self):
        result = audit.audit([
            event("one", "modify", payload=1024, envelope=10),
            event("one", "modify", payload=1024, envelope=11, delivery="retransmission"),
        ], profile="baseline")
        self.assertEqual(result["overall"]["new_payload_bytes"], 1024)
        self.assertEqual(result["overall"]["retransmission_payload_bytes"], 1024)
        self.assertEqual(result["overall"]["envelope_bytes"], 21)

    def test_duplicate_new_identity_and_orphan_retry_are_rejected(self):
        with self.assertRaisesRegex(ValueError, "duplicate new identity"):
            audit.audit([event("x", "modify"), event("x", "create")], profile="small")
        with self.assertRaisesRegex(ValueError, "retry has no preceding new command"):
            audit.audit([event("x", "modify", delivery="retransmission")], profile="small")

    def test_invalid_rows_are_rejected(self):
        for bad in (
            event("x", "unknown"),
            event("x", "modify", payload=-1),
            {key: value for key, value in event("x", "modify").items() if key != "board"},
        ):
            with self.subTest(row=bad), self.assertRaises(ValueError):
                audit.audit([bad], profile="small")

    def test_cli_consumes_jsonl_and_emits_one_report(self):
        capture = json.dumps(event("x", "modify")) + "\n"
        output = io.StringIO()
        with patch.object(sys, "stdin", io.StringIO(capture)), contextlib.redirect_stdout(output):
            self.assertEqual(audit.main(["--profile", "baseline", "--warmup-seconds", "5"]), 0)
        report = json.loads(output.getvalue())
        self.assertEqual(report["overall"]["new_commands"], 1)
        self.assertEqual(report["capture_status"], "complete")

    def test_cli_rejects_duplicate_json_keys_without_partial_output(self):
        output = io.StringIO()
        errors = io.StringIO()
        with patch.object(sys, "stdin", io.StringIO('{"run":"a","run":"b"}\n')), \
                contextlib.redirect_stdout(output), contextlib.redirect_stderr(errors):
            self.assertEqual(audit.main(["--profile", "small"]), 2)
        self.assertEqual(output.getvalue(), "")
        self.assertIn("duplicate JSON key", errors.getvalue())


if __name__ == "__main__":
    unittest.main()
