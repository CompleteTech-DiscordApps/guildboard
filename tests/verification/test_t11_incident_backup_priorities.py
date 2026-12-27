"""Offline priority checks for the incident runbook's maintenance decisions."""

from dataclasses import replace
from itertools import product
import unittest

from test_t11_security_incident_decisions import BackupCheck, backup_decision, maintenance_decisions


IDENTITY = ("job_a", "deployment_a", "profile_a")


class IncidentBackupPrioritiesTest(unittest.TestCase):
    def assert_maintenance_outcomes(self, backup, expected):
        # The three runbook maintenance items require independent evidence.
        for upgrade, corrective in product((False, True), repeat=2):
            with self.subTest(upgrade=upgrade, corrective=corrective):
                self.assertEqual(
                    maintenance_decisions(upgrade, backup, corrective),
                    ("ready_for_review" if upgrade else "hold_update", expected,
                     "close_item" if corrective else "keep_item_open"),
                )

    def test_confirmed_danger_takes_priority_over_incomplete_proof(self):
        dangers = (
            {"chain_state": "corrupt"},
            {"unsafe_restore": True},
            {"acknowledged_loss_outside_boundary": True},
        )
        incomplete = (
            {"finish_second": None},
            {"chain_identity": None},
            {"recovery_point_second": None},
        )
        for danger, gap in product(dangers, incomplete):
            with self.subTest(danger=danger, gap=gap):
                self.assert_maintenance_outcomes(replace(BackupCheck(), **danger, **gap), "escalate")
        for gap in incomplete:
            with self.subTest(gap=gap):
                self.assert_maintenance_outcomes(replace(BackupCheck(), **gap), "investigate")

    def test_synthetic_time_boundaries_and_ordering(self):
        cases = (
            # Exact finish deadline and maximum recovery-point age are accepted.
            (BackupCheck(finish_second=95, recovery_point_second=85), 95, "verified"),
            # A deadline after observation does not authorize a future completion.
            (BackupCheck(finish_second=100, recovery_point_second=85), 105, "verified"),
            (BackupCheck(finish_second=101, recovery_point_second=90), 105, "investigate"),
            (BackupCheck(finish_second=95, recovery_point_second=96), 105, "investigate"),
            (BackupCheck(finish_second=96, recovery_point_second=85), 95, "investigate"),
            (BackupCheck(finish_second=95, recovery_point_second=84), 95, "investigate"),
        )
        for backup, deadline, expected in cases:
            with self.subTest(backup=backup, deadline=deadline):
                self.assertEqual(
                    backup_decision(backup, expected_identity=IDENTITY, finish_deadline=deadline,
                                    now=100, maximum_point_age=15),
                    expected,
                )
                # maintenance_decisions uses deadline 95; exercise it where the
                # fixture has the same verdict under that fixed deadline.
                if deadline == 95 or expected == "investigate":
                    self.assert_maintenance_outcomes(backup, expected)


if __name__ == "__main__":
    unittest.main()
