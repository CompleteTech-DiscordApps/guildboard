from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/verification"))
from t11_staging_peak import Event, Volume, estimate

class StagingPeakTests(unittest.TestCase):
    def test_overlap_and_same_volume_promotion_count_once(self):
        volumes = (Volume("stage", 100, 20), Volume("final", 100, 20))
        events = (Event(1, 1, "allocate", "stage", "g1", 30),
                  Event(1, 2, "allocate", "stage", "g2", 25),
                  Event(2, 1, "promote", "stage", "g1"),
                  Event(2, 2, "release", "stage", "g2", verified=True))
        result = estimate(volumes, events)
        self.assertEqual(result.peak, (("final", 0), ("stage", 55)))
        self.assertEqual(result.outstanding, (("stage", "g1", 30),))

    def test_transfer_counts_second_copy_until_verified_cleanup(self):
        volumes = (Volume("stage", 100, 10), Volume("remote", 100, 10))
        events = (Event(1, 1, "allocate", "stage", "job", 40),
                  Event(2, 1, "transfer", "remote", "job-copy", 40),
                  Event(3, 1, "release", "remote", "job-copy", verified=True))
        result = estimate(volumes, events)
        self.assertEqual(result.peak, (("remote", 40), ("stage", 40)))
        self.assertEqual(result.outstanding, (("stage", "job", 40),))

    def test_growth_increases_live_allocation_and_peak(self):
        volumes = (Volume("stage", 60, 10),)
        events = (Event(1, 1, "allocate", "stage", "job", 20),
                  Event(2, 1, "grow", "stage", "job", 15))
        result = estimate(volumes, events)
        self.assertEqual(result.peak, (("stage", 35),))
        self.assertEqual(result.outstanding, (("stage", "job", 35),))
        self.assertIsNone(result.first_crossing)

    def test_failed_transfer_remains_outstanding_without_cleanup(self):
        volumes = (Volume("stage", 100, 0), Volume("remote", 100, 0))
        events = (Event(0, 1, "allocate", "stage", "job", 24),
                  Event(1, 1, "transfer", "remote", "partial", 9))
        result = estimate(volumes, events)
        self.assertEqual(result.outstanding,
                         (("remote", "partial", 9), ("stage", "job", 24)))

    def test_cleanup_before_allocation_and_duplicate_release_are_rejected(self):
        volumes = (Volume("stage", 100, 0),)
        cases = ((Event(1, 1, "release", "stage", "missing", verified=True),),
                 (Event(1, 1, "allocate", "stage", "job", 10),
                  Event(2, 1, "release", "stage", "job", verified=True),
                  Event(3, 1, "release", "stage", "job", verified=True)))
        for events in cases:
            with self.subTest(events=events), self.assertRaises(ValueError):
                estimate(volumes, events)

    def test_equal_timestamps_use_explicit_order_for_first_reserve_crossing(self):
        volumes = (Volume("stage", 50, 20),)
        events = (Event(5, 1, "allocate", "stage", "a", 15),
                  Event(5, 2, "allocate", "stage", "b", 16))
        self.assertEqual(estimate(volumes, events).first_crossing,
                         ("stage", 5, 2))

    def test_malformed_volume_and_event_inputs_are_rejected(self):
        bad_inputs = (
            ((Volume("stage", 10, 11),), ()),
            ((Volume("stage", True, 0),), ()),
            ((Volume("stage", 10, 0),),
             (Event(2, 1, "allocate", "stage", "b", 1),
              Event(1, 1, "allocate", "stage", "a", 1))),
            ((Volume("stage", 10, 0),),
             (Event(1, 1, "allocate", "stage", "a", True),)),
            ((Volume("stage", 10, 0),),
             (Event(1, 1, "allocate", "stage", "a", 1),
              Event(1, 1, "allocate", "stage", "b", 1))),
        )
        for volumes, events in bad_inputs:
            with self.subTest(volumes=volumes, events=events), self.assertRaises(ValueError):
                estimate(volumes, events)

    def test_exact_capacity_is_valid_and_reserve_crossing_is_strict(self):
        volumes = (Volume("stage", 32, 8),)
        exact_reserve = estimate(volumes, (Event(7, 1, "allocate", "stage", "job", 24),))
        self.assertEqual(exact_reserve.peak, (("stage", 24),))
        self.assertIsNone(exact_reserve.first_crossing)
        full = estimate(volumes, (Event(7, 1, "allocate", "stage", "job", 32),))
        self.assertEqual(full.peak, (("stage", 32),))
        self.assertEqual(full.first_crossing, ("stage", 7, 1))

if __name__ == "__main__":
    unittest.main()
