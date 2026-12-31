import unittest

from scripts.verification.t11_restore_elapsed import (
    Observation,
    ServiceCheck,
    TIMING_BREACH,
    TIMING_UNKNOWN,
    TIMING_WITHIN_LIMIT,
    SERVICE_COMPLETE,
    SERVICE_INCOMPLETE,
    calculate,
)


PATHS = ("desktop", "mobile")


def observation(at_ms, provenance="synthetic log", clock_id="trial-clock", uncertainty_ms=0):
    return Observation(at_ms, clock_id, provenance, uncertainty_ms)


def trial(*, credentials=120, keys=180, restore=900, verify=1100,
          checks=None, paths=PATHS, limit=5000, clock_id="trial-clock",
          declaration=observation(0)):
    checks = checks if checks is not None else (
        ServiceCheck("desktop", observation(1400, "desktop client", clock_id)),
        ServiceCheck("mobile", observation(1500, "mobile client", clock_id)),
    )
    return calculate(
        declaration,
        observation(credentials, clock_id=clock_id),
        observation(keys, clock_id=clock_id),
        observation(restore, clock_id=clock_id),
        observation(verify, clock_id=clock_id),
        checks,
        paths,
        limit,
    )


class RestoreElapsedTest(unittest.TestCase):
    def test_elapsed_keeps_long_operator_waits_and_does_not_sum_parallel_recovery(self):
        result = trial(credentials=800_000, keys=810_000, restore=400_000, verify=900_000,
                       checks=(ServiceCheck("desktop", observation(1_000_000)),
                               ServiceCheck("mobile", observation(1_200_000))),
                       limit=1_200_000)
        self.assertEqual(result.elapsed_ms, 1_200_000)
        self.assertEqual(result.timing, TIMING_WITHIN_LIMIT)
        self.assertEqual(result.service_verification, SERVICE_COMPLETE)

    def test_missing_required_client_path_is_incomplete_and_timing_unknown(self):
        result = trial(checks=(ServiceCheck("desktop", observation(1500)),))
        self.assertEqual(result.service_verification, SERVICE_INCOMPLETE)
        self.assertEqual(result.missing_paths, ("mobile",))
        self.assertEqual(result.timing, TIMING_UNKNOWN)
        self.assertIsNone(result.elapsed_ms)

    def test_reversed_milestones_make_timing_unknown(self):
        result = trial(restore=100, verify=90)
        self.assertEqual(result.timing, TIMING_UNKNOWN)
        self.assertEqual(result.reason, "reversed_milestone")
        self.assertIsNone(result.elapsed_ms)

    def test_restoration_before_declaration_is_unknown(self):
        result = trial(declaration=observation(1000), credentials=1100, keys=1200,
                       restore=100, verify=200,
                       checks=(ServiceCheck("desktop", observation(300)),))
        self.assertEqual((result.timing, result.reason, result.elapsed_ms),
                         (TIMING_UNKNOWN, "reversed_milestone", None))

    def test_recovery_after_verification_is_unknown(self):
        for recovery in ("credentials", "keys"):
            with self.subTest(recovery=recovery):
                result = trial(**{recovery: 1600})
                self.assertEqual((result.timing, result.reason, result.elapsed_ms),
                                 (TIMING_UNKNOWN, "reversed_milestone", None))

    def test_each_path_contributes_its_own_uncertainty_bounds(self):
        result = trial(checks=(ServiceCheck("desktop", observation(6000)),
                               ServiceCheck("mobile", observation(1500, uncertainty_ms=5000))))
        self.assertEqual((result.timing, result.elapsed_min_ms, result.elapsed_max_ms),
                         (TIMING_BREACH, 6000, 6500))

    def test_missing_path_does_not_hide_a_proven_breach(self):
        result = trial(checks=(ServiceCheck("desktop", observation(6000)),))
        self.assertEqual((result.timing, result.service_verification, result.reason),
                         (TIMING_BREACH, SERVICE_INCOMPLETE, "elapsed_limit_exceeded"))
        self.assertEqual(result.missing_paths, ("mobile",))
        self.assertIsNone(result.elapsed_ms)
        self.assertIsNone(result.elapsed_min_ms)
        self.assertIsNone(result.elapsed_max_ms)

    def test_incomparable_monotonic_origins_make_timing_unknown(self):
        result = trial(checks=(ServiceCheck("desktop", observation(1500, clock_id="origin-a")),
                               ServiceCheck("mobile", observation(1600, clock_id="origin-b"))))
        self.assertEqual(result.timing, TIMING_UNKNOWN)
        self.assertEqual(result.reason, "incomparable_clocks")

    def test_trial_limit_reached_exactly_is_within_limit(self):
        result = trial(checks=(ServiceCheck("desktop", observation(5000)),
                               ServiceCheck("mobile", observation(5000))), limit=5000)
        self.assertEqual(result.elapsed_ms, 5000)
        self.assertEqual(result.timing, TIMING_WITHIN_LIMIT)

    def test_trial_limit_exceeded_is_a_breach(self):
        result = trial(checks=(ServiceCheck("desktop", observation(5001)),
                               ServiceCheck("mobile", observation(5000))), limit=5000)
        self.assertEqual(result.timing, TIMING_BREACH)
        self.assertEqual(result.reason, "elapsed_limit_exceeded")

    def test_uncertainty_that_crosses_limit_is_unknown(self):
        result = trial(checks=(ServiceCheck("desktop", observation(5000, uncertainty_ms=10)),
                               ServiceCheck("mobile", observation(5000))), limit=5000)
        self.assertEqual(result.timing, TIMING_UNKNOWN)
        self.assertEqual(result.reason, "uncertainty_overlaps_limit")

    def test_provenance_is_reported_for_milestones_and_paths(self):
        result = trial()
        self.assertIn(("credential_recovery", "synthetic log"), result.provenance)
        self.assertIn(("service:mobile", "mobile client"), result.provenance)

    def test_invalid_or_duplicate_paths_are_rejected(self):
        with self.assertRaises(ValueError):
            trial(paths=("desktop", "desktop"))
        with self.assertRaises(ValueError):
            trial(limit=True)
        with self.assertRaises(ValueError):
            trial(checks=(ServiceCheck("desktop", observation(1500)),
                          ServiceCheck("desktop", observation(1600))))


if __name__ == "__main__":
    unittest.main()
