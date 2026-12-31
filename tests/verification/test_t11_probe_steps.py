from pathlib import Path
import sys
import unittest


ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/verification"))
from t11_probe_steps import evaluate_t11_probe_steps_v1


MINUTE = 60_000
STAGES = ("https", "wss", "open", "write", "read")


def attempt(identity="run-a", minute=MINUTE, steps=None):
    return {"id": identity, "minute": minute, "steps": steps or {}}


def observed(*names, start=MINUTE + 1, spacing=10):
    return {
        name: {"outcome": "success", "at": start + index * spacing}
        for index, name in enumerate(names)
    }


class T11ProbeStepsTests(unittest.TestCase):
    def test_no_attempt_preserves_earliest_unobserved_stage(self):
        result = evaluate_t11_probe_steps_v1(MINUTE, [])
        self.assertEqual(result["status"], "incomplete")
        self.assertEqual(result["first_issue"], "https")
        self.assertEqual(result["attempts"], ())

    def test_empty_and_partial_paths_preserve_first_unobserved_stage(self):
        for steps, first_issue, statuses in (
            ({}, "https", ("unobserved", "skipped", "skipped", "skipped", "skipped")),
            (observed("https", "wss"), "open", ("success", "success", "unobserved", "skipped", "skipped")),
        ):
            with self.subTest(first_issue=first_issue):
                result = evaluate_t11_probe_steps_v1(MINUTE, [attempt(steps=steps)])
                self.assertEqual(result["status"], "incomplete")
                row = result["attempts"][0]
                self.assertEqual(row["first_issue"], first_issue)
                self.assertEqual(tuple(stage["status"] for stage in row["stages"]), statuses)

    def test_explicit_failure_skips_downstream_and_keeps_earliest_issue(self):
        steps = observed("https", "wss")
        steps["wss"]["outcome"] = "failed"
        result = evaluate_t11_probe_steps_v1(MINUTE, [attempt(steps=steps)])
        row = result["attempts"][0]
        self.assertEqual(result["status"], "failed")
        self.assertEqual(result["first_issue"], "wss")
        self.assertEqual(tuple(stage["status"] for stage in row["stages"]),
                         ("success", "failed", "skipped", "skipped", "skipped"))

    def test_retry_observations_do_not_fill_an_earlier_attempt(self):
        first = observed(*STAGES[:-1])
        # The second retry reports only a read. It cannot complete the first
        # attempt's write/read pair or supply its missing earlier milestones.
        second = {"read": {"outcome": "success", "at": MINUTE + 80}}
        result = evaluate_t11_probe_steps_v1(
            MINUTE,
            [attempt("write-without-read", steps=first), attempt("read-only-retry", steps=second)],
        )
        self.assertEqual(result["status"], "incomplete")
        self.assertEqual(result["attempts"][0]["first_issue"], "read")
        self.assertEqual(result["attempts"][0]["stages"][-1]["status"], "unobserved")
        self.assertEqual(result["attempts"][1]["first_issue"], "https")
        self.assertEqual(result["attempts"][1]["stages"][-1]["status"], "skipped")

    def test_mismatched_minute_attempt_is_not_eligible_evidence(self):
        result = evaluate_t11_probe_steps_v1(
            MINUTE,
            [attempt(minute=2 * MINUTE, steps=observed(*STAGES, start=2 * MINUTE + 1))],
        )
        self.assertEqual(result["status"], "incomplete")
        self.assertEqual(result["attempts"][0]["status"], "mismatched")
        self.assertEqual(result["attempts"][0]["first_issue"], "mismatched_attempt")
        self.assertTrue(all(stage["status"] == "skipped" for stage in result["attempts"][0]["stages"]))

    def test_reversed_timing_is_a_failure_and_does_not_report_negative_duration(self):
        steps = observed(*STAGES)
        steps["write"]["at"] = steps["open"]["at"] - 1
        result = evaluate_t11_probe_steps_v1(MINUTE, [attempt(steps=steps)])
        row = result["attempts"][0]
        self.assertEqual(result["status"], "failed")
        self.assertEqual(row["first_issue"], "write")
        self.assertEqual(row["stages"][3]["status"], "failed")
        self.assertNotIsInstance(row["stages"][3]["duration_ms"], int)
        self.assertEqual(row["stages"][4]["status"], "skipped")

    def test_success_reports_stage_elapsed_times_and_maintenance_does_not_waive_failures(self):
        result = evaluate_t11_probe_steps_v1(
            MINUTE, [attempt(steps=observed(*STAGES, start=MINUTE + 100, spacing=25))]
        )
        row = result["attempts"][0]
        self.assertEqual(result["scope"], "synthetic")
        self.assertEqual(result["status"], "success")
        self.assertIsNone(result["first_issue"])
        self.assertEqual(tuple(stage["status"] for stage in row["stages"]), ("success",) * 5)
        self.assertIsNone(row["stages"][0]["duration_ms"])
        self.assertEqual(tuple(stage["duration_ms"] for stage in row["stages"][1:]), (25,) * 4)

        failed = observed("https")
        failed["https"]["outcome"] = "failed"
        maintenance = evaluate_t11_probe_steps_v1(
            MINUTE, [attempt(steps=failed)], maintenance=True
        )
        self.assertTrue(maintenance["maintenance"])
        self.assertEqual(maintenance["status"], "failed")
        self.assertEqual(maintenance["first_issue"], "https")


if __name__ == "__main__":
    unittest.main()
