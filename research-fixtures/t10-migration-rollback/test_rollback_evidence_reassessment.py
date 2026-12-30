"""In-memory reassessment of T10 interrupted replacement evidence."""

from dataclasses import replace
from pathlib import Path
import sys
import unittest


REPOSITORY_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPOSITORY_ROOT))

from tests.research.test_t10_deployment_contract import (  # noqa: E402
    CANDIDATE,
    PREVIOUS,
    READY,
    RecoveryEvidence,
    decide_promotion,
    recovery_complete,
)


class RollbackEvidenceReassessmentTests(unittest.TestCase):
    def test_changing_compatibility_and_readiness_reopens_recovery(self):
        interrupted = replace(
            READY,
            event="interrupted",
            observed_active=CANDIDATE,
            compatible_previous=True,
            previous_ready=True,
        )
        self.assertEqual(decide_promotion(interrupted), "ROLL_BACK_BINARY")

        accounted = RecoveryEvidence(
            previous=PREVIOUS,
            observed_active=PREVIOUS,
            compatible_previous=True,
            previous_ready=True,
            candidate_admission_stopped=True,
            candidate_quiescent=True,
            admitted_work=frozenset({"accepted", "commit-unknown"}),
            settled_work=frozenset({"accepted"}),
            commit_unknown_work=frozenset({"commit-unknown"}),
        )
        settled_observation = replace(
            interrupted,
            observed_active=PREVIOUS,
            compatible_previous=True,
            previous_ready=True,
        )
        self.assertEqual(decide_promotion(settled_observation), "KEEP_PREVIOUS")
        self.assertTrue(recovery_complete(accounted))

        for field in ("compatible_previous", "previous_ready"):
            for unavailable in (False, None):
                with self.subTest(field=field, unavailable=unavailable):
                    changed_promotion = replace(
                        settled_observation, **{field: unavailable}
                    )
                    changed_evidence = replace(accounted, **{field: unavailable})
                    self.assertEqual(
                        decide_promotion(changed_promotion), "HOLD_FOR_RECOVERY"
                    )
                    self.assertFalse(recovery_complete(changed_evidence))

        restored = replace(
            settled_observation, compatible_previous=True, previous_ready=True
        )
        restored_evidence = replace(
            accounted, compatible_previous=True, previous_ready=True
        )
        self.assertEqual(decide_promotion(restored), "KEEP_PREVIOUS")
        self.assertTrue(recovery_complete(restored_evidence))

        uncertain_route = replace(restored, observed_active=None)
        uncertain_evidence = replace(restored_evidence, observed_active=None)
        self.assertEqual(decide_promotion(uncertain_route), "RECONCILE_ROUTE")
        self.assertFalse(recovery_complete(uncertain_evidence))


if __name__ == "__main__":
    unittest.main()
