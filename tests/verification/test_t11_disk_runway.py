import unittest

from scripts.verification.t11_disk_runway import estimate_disk_runway


def obs(timestamp, used, usable, *, mount="m1"):
    return {"mount_id": mount, "timestamp_ns": timestamp,
            "used_bytes": used, "usable_bytes": usable}


def estimate(rows, **kwargs):
    return estimate_disk_runway(
        rows, reserve_bytes=kwargs.pop("reserve_bytes", 100),
        recent_horizon_ns=kwargs.pop("recent_horizon_ns", 1000),
        sustained_horizon_ns=kwargs.pop("sustained_horizon_ns", 1000),
        max_gap_ns=kwargs.pop("max_gap_ns", 1000), **kwargs,
    )


class DiskRunwayTests(unittest.TestCase):
    def test_backup_spike_and_reclamation_only_positive_intervals_count(self):
        result = estimate([
            obs(0, 100, 900), obs(10, 500, 500),
            obs(20, 200, 800), obs(30, 300, 700),
        ])
        self.assertEqual(result["status"], "projected")
        self.assertEqual(result["recent"], {"numerator": 6000, "denominator": 100})
        self.assertEqual(result["sustained"], {"numerator": 18000, "denominator": 500})

    def test_quota_change_is_not_misread_as_growth(self):
        result = estimate([obs(0, 100, 900), obs(10, 100, 700), obs(20, 120, 680)])
        self.assertEqual(result["capacity_changes"], 1)
        self.assertEqual(result["recent"], {"numerator": 5800, "denominator": 20})
        self.assertEqual(result["sustained"], {"numerator": 5800, "denominator": 20})

    def test_irregular_sampling_uses_elapsed_time(self):
        result = estimate([obs(0, 100, 900), obs(7, 114, 886), obs(30, 160, 840)])
        self.assertEqual(result["recent"], {"numerator": 17020, "denominator": 46})
        self.assertEqual(result["sustained"], {"numerator": 22200, "denominator": 60})

    def test_large_gap_or_remount_breaks_projection_chain(self):
        gap = estimate([obs(0, 100, 900), obs(10, 110, 890), obs(5000, 120, 880)],
                       max_gap_ns=100)
        self.assertEqual(gap["status"], "insufficient_data")
        remount = estimate([obs(0, 100, 900), obs(10, 110, 890),
                            obs(20, 120, 880, mount="m2")])
        self.assertEqual(remount["status"], "insufficient_data")

    def test_exact_reserve_is_already_exhausted(self):
        result = estimate([obs(1, 900, 100)])
        self.assertEqual(result["status"], "already_exhausted")
        self.assertIsNone(result["recent"])

    def test_no_growth_and_insufficient_data_are_distinct(self):
        flat = estimate([obs(0, 100, 900), obs(10, 100, 900)])
        self.assertEqual(flat["status"], "no_observed_growth")
        empty = estimate([])
        self.assertEqual(empty["status"], "insufficient_data")
        changed = estimate([obs(0, 100, 900), obs(10, 200, 800),
                            obs(20, 200, 700)])
        self.assertEqual(changed["status"], "insufficient_data")
        self.assertIsNone(changed["recent"])

    def test_arithmetic_is_exact_for_large_integer_observations(self):
        big = 10**40
        result = estimate([obs(0, big, big * 9), obs(3, big + 2, big * 9 - 2)],
                          reserve_bytes=big)
        self.assertEqual(result["recent"],
                         {"numerator": (big * 8 - 2) * 3, "denominator": 2})

    def test_rejects_bad_schema_and_non_monotonic_time(self):
        with self.assertRaises(ValueError):
            estimate([obs(0, 10, 90), {**obs(1, 11, 89), "extra": 1}])
        with self.assertRaises(ValueError):
            estimate([obs(2, 10, 90), obs(2, 11, 89)])


if __name__ == "__main__":
    unittest.main()
