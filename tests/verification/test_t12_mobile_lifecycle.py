"""Focused synthetic sequence checks for GB-T12.04.01.V1."""

import unittest

from scripts.verification.t12_mobile_lifecycle import PHASES, assess_sequences


def step(phase, *, run="run-a", attempt="attempt-a", device="ios_physical", build="ios-42", support="supported", outcome="passed"):
    return {
        "run_id": run,
        "attempt_id": attempt,
        "device_class": device,
        "client_build": build,
        "support_status": support,
        "phase": phase,
        "outcome": outcome,
    }


class MobileLifecycleTests(unittest.TestCase):
    def test_complete_ios_synthetic_sequence_is_bound_and_complete(self):
        report, = assess_sequences([step(phase) for phase in PHASES])
        self.assertEqual(report["classification"], "synthetic_physical_row")
        self.assertEqual(report["gaps_by_phase"], [])
        self.assertEqual(report["failed_phases"], [])
        self.assertEqual(report["device_class"], "ios_physical")
        self.assertEqual(report["client_builds"], ["ios-42"])
        self.assertEqual(report["support_statuses"], ["supported"])
        self.assertEqual(report["real_client_evidence"], "not_proven")

    def test_interleaved_devices_remain_in_separate_attempts(self):
        observations = []
        for phase in PHASES:
            observations.extend(
                (step(phase, attempt="ios-1", device="ios_physical", build="ios-42"),
                 step(phase, attempt="android-1", device="android_physical", build="android-9"))
            )
        reports = assess_sequences(observations)
        self.assertEqual(len(reports), 2)
        self.assertEqual({row["device_class"] for row in reports}, {"ios_physical", "android_physical"})
        self.assertTrue(all(not row["gaps_by_phase"] for row in reports))

    def test_absent_resume_is_a_gap_not_a_failed_step(self):
        report, = assess_sequences([step(phase) for phase in PHASES if phase != "resumed_access"])
        self.assertEqual(report["gaps_by_phase"], ["resumed_access"])
        self.assertEqual(report["failed_phases"], [])

    def test_explicit_failure_and_interruption_are_distinct_from_absence(self):
        observations = [step(phase) for phase in PHASES if phase not in ("keyboard_open", "foreground")]
        observations.extend((step("keyboard_open", outcome="failed"), step("foreground", outcome="interrupted")))
        report, = assess_sequences(observations)
        self.assertEqual(report["failed_phases"], ["keyboard_open"])
        self.assertEqual(report["interrupted_phases"], ["foreground"])
        self.assertEqual(report["gaps_by_phase"], [])

    def test_changed_client_build_conflicts_with_attempt_binding(self):
        observations = [step(phase) for phase in PHASES]
        observations[-1] = step("resumed_access", build="ios-43")
        report, = assess_sequences(observations)
        self.assertEqual(report["classification"], "binding_conflict")
        self.assertEqual(report["binding_conflicts"], ["client_build"])
        self.assertEqual(report["client_builds"], ["ios-42", "ios-43"])

    def test_desktop_emulation_does_not_count_as_physical_mobile(self):
        report, = assess_sequences([step(phase, device="desktop_emulation") for phase in PHASES])
        self.assertEqual(report["classification"], "not_physical_device")

    def test_duplicate_phase_is_reported_without_hiding_coverage_problem(self):
        observations = [step(phase) for phase in PHASES]
        observations.append(step("resumed_access"))
        report, = assess_sequences(observations)
        self.assertEqual(report["duplicate_phases"], ["resumed_access"])
        self.assertEqual(report["gaps_by_phase"], [])

    def test_rejects_unrecognized_fields_and_text_payloads(self):
        row = step("keyboard_open")
        row["input_text"] = "private text"
        with self.assertRaisesRegex(ValueError, "invalid_observation_fields"):
            assess_sequences([row])

    def test_rejects_invalid_metadata_with_names_only_errors(self):
        for field, value in (("run_id", "private input"), ("device_class", []),
                             ("support_status", "unknown"), ("phase", "keyboard"),
                             ("outcome", "maybe")):
            with self.subTest(field=field):
                row = step("rotation_safe_area")
                row[field] = value
                with self.assertRaises(ValueError) as raised:
                    assess_sequences([row])
                self.assertNotIn("private input", str(raised.exception))


if __name__ == "__main__":
    unittest.main()
