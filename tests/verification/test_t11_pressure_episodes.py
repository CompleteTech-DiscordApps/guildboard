import sys
from pathlib import Path
import unittest


ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/verification"))
from t11_pressure_episodes import compute_joint_pressure_episodes
from t11_joint_pressure import compute_joint_pressure_exposure


RATIOS = {"cpu": (4, 5), "memory": (4, 5), "disk": (4, 5)}


def sample(resource, timestamp, used, available=100, *, component="api", process="p1"):
    return {
        "resource": resource,
        "component": component,
        "timestamp": timestamp,
        "used": used,
        "available": available,
        "process_id": process,
    }


def episode(start, end, *, left=False, right=False):
    return {
        "start": start,
        "end": end,
        "duration": end - start,
        "left_censored": left,
        "right_censored": right,
    }


class PressureEpisodeTests(unittest.TestCase):
    def report(self, rows, *, start=0, end=12, age=20, resources=("cpu", "memory")):
        return compute_joint_pressure_episodes(rows, start, end, RATIOS, age, resources)

    def test_adjacent_high_samples_are_one_censored_episode(self):
        result = self.report([
            sample("cpu", 0, 90), sample("cpu", 5, 95),
            sample("memory", 0, 85), sample("memory", 7, 90),
        ], end=10)
        self.assertEqual(result["api"]["episodes"], [episode(0, 10, left=True, right=True)])
        self.assertEqual(result["api"]["longest"], episode(0, 10, left=True, right=True))
        self.assertEqual(result["api"]["known_high_duration"], 10)

    def test_staggered_expiry_ends_episode_when_first_signal_expires(self):
        result = self.report([
            sample("cpu", 1, 90), sample("memory", 3, 90),
        ], start=0, end=10, age=5)
        self.assertEqual(result["api"]["episodes"], [episode(3, 6)])
        self.assertEqual(result["api"]["known_high_duration"], 3)

    def test_changing_capacity_uses_each_observations_ratio(self):
        result = self.report([
            sample("cpu", 0, 90, available=100),
            sample("cpu", 4, 90, available=120),
            sample("memory", 0, 90),
        ], end=8)
        self.assertEqual(result["api"]["episodes"], [episode(0, 4, left=True)])

    def test_unrelated_resource_changes_do_not_interrupt_combination(self):
        rows = [
            sample("cpu", 0, 90), sample("memory", 0, 90),
            sample("disk", 2, 95), sample("disk", 4, 1), sample("disk", 6, 99),
        ]
        result = self.report(rows, end=8)
        self.assertEqual(result["api"]["episodes"], [episode(0, 8, left=True, right=True)])

    def test_reset_observation_at_threshold_breaks_run(self):
        result = self.report([
            sample("cpu", 0, 90), sample("cpu", 4, 80, process="p2"),
            sample("cpu", 6, 90, process="p2"), sample("memory", 0, 90),
        ], end=9)
        self.assertEqual(result["api"]["episodes"], [
            episode(0, 4, left=True), episode(6, 9, right=True),
        ])

    def test_high_reset_splits_run_and_preserves_aggregate_duration(self):
        rows = [
            sample("cpu", 0, 90, process="old"),
            sample("cpu", 5, 90, process="new"),
            sample("memory", 0, 90, process="old"),
            sample("memory", 5, 90, process="new"),
        ]
        result = self.report(rows, end=10)
        self.assertEqual(result["api"]["episodes"], [
            episode(0, 5, left=True), episode(5, 10, right=True),
        ])
        self.assertEqual(result["api"]["longest"], episode(0, 5, left=True))
        self.assertEqual(result["api"]["known_high_duration"], 10)
        joint = compute_joint_pressure_exposure(rows, 0, 10, RATIOS, 20)
        aggregate = sum(
            ticks for (_component, above, _at, _unknown), ticks in joint.items()
            if all(resource in above for resource in ("cpu", "memory"))
        )
        self.assertEqual(result["api"]["known_high_duration"], aggregate)

    def test_equal_high_totals_can_have_different_longest_runs(self):
        long_run = self.report([
            sample("cpu", 0, 90), sample("cpu", 4, 10),
            sample("memory", 0, 90), sample("memory", 4, 10),
        ], end=8)
        split_runs = self.report([
            sample("cpu", 0, 90), sample("cpu", 2, 10), sample("cpu", 4, 90),
            sample("cpu", 6, 10), sample("memory", 0, 90), sample("memory", 2, 10),
            sample("memory", 4, 90), sample("memory", 6, 10),
        ], end=8)
        self.assertEqual(long_run["api"]["known_high_duration"],
                         split_runs["api"]["known_high_duration"])
        self.assertEqual(long_run["api"]["longest"]["duration"], 4)
        self.assertEqual(split_runs["api"]["longest"]["duration"], 2)

    def test_absent_resource_observation_yields_no_episode(self):
        result = self.report([sample("cpu", 0, 99)], end=8)
        self.assertEqual(result["api"], {
            "episodes": [], "longest": None, "known_high_duration": 0,
        })
        self.assertEqual(self.report([], end=8), {})

    def test_unordered_combination_and_validation(self):
        rows = [sample("cpu", 0, 90), sample("memory", 0, 90)]
        self.assertEqual(self.report(rows, resources=("memory", "cpu"))["api"]["known_high_duration"], 12)
        for resources in ((), ("cpu", "cpu"), ("network",), ([],)):
            with self.subTest(resources=resources), self.assertRaises(ValueError):
                self.report(rows, resources=resources)

    def test_episode_total_matches_existing_joint_pressure_aggregate(self):
        rows = [
            sample("cpu", 0, 90), sample("cpu", 5, 10),
            sample("memory", 2, 90), sample("memory", 7, 10),
            sample("disk", 0, 99),
        ]
        report = self.report(rows, end=10, resources=("cpu", "memory"))
        joint = compute_joint_pressure_exposure(rows, 0, 10, RATIOS, 20)
        aggregate = sum(
            ticks for (_component, above, _at, _unknown), ticks in joint.items()
            if all(resource in above for resource in ("cpu", "memory"))
        )
        self.assertEqual(report["api"]["known_high_duration"], aggregate)


if __name__ == "__main__":
    unittest.main()
