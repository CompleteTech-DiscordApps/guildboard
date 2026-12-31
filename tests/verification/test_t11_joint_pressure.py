import sys
from pathlib import Path
import unittest


ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/verification"))
from t11_capacity_exposure import compute_capacity_exposure
from t11_joint_pressure import compute_joint_pressure_exposure


RATIOS = {"cpu": (4, 5), "memory": (4, 5), "disk": (4, 5)}
RESOURCES = ("cpu", "memory", "disk")


def sample(resource, timestamp, used, available=100, *, component="api", process="p1"):
    return {
        "resource": resource,
        "component": component,
        "timestamp": timestamp,
        "used": used,
        "available": available,
        "process_id": process,
    }


def duration(component, above=(), at=(), unknown=()):
    return (component, tuple(above), tuple(at), tuple(unknown))


class JointPressureTests(unittest.TestCase):
    def pressure(self, rows, start=0, end=8, age=10):
        return compute_joint_pressure_exposure(rows, start, end, RATIOS, age)

    def test_asynchronous_samples_sweep_one_common_interval_at_exact_threshold(self):
        result = self.pressure([
            sample("cpu", 0, 80), sample("cpu", 5, 79),
            sample("memory", 2, 80), sample("disk", 3, 80),
        ])
        self.assertEqual(result, {
            duration("api", at=("cpu",), unknown=("memory", "disk")): 2,
            duration("api", at=("cpu", "memory"), unknown=("disk",)): 1,
            duration("api", at=("cpu", "memory", "disk")): 2,
            duration("api", at=("memory", "disk")): 3,
        })

    def test_simultaneous_expiration_and_absent_resource_are_unknown(self):
        result = self.pressure([
            sample("cpu", 0, 80), sample("memory", 0, 79),
        ], end=7, age=4)
        self.assertEqual(result, {
            duration("api", at=("cpu",), unknown=("disk",)): 4,
            duration("api", unknown=("cpu", "memory", "disk")): 3,
        })

    def test_reset_and_stale_gap_preserve_partial_known_coverage(self):
        result = self.pressure([
            sample("cpu", 0, 90, process="old"),
            sample("cpu", 6, 20, process="new"),
            sample("memory", 0, 90), sample("memory", 3, 10),
            sample("disk", 0, 10),
        ], end=10, age=4)
        self.assertEqual(result, {
            duration("api", ("cpu", "memory")): 3,
            duration("api", ("cpu",)): 1,
            duration("api", unknown=("cpu", "disk")): 2,
            duration("api", unknown=("disk",)): 1,
            duration("api", unknown=("memory", "disk")): 3,
        })

    def test_marginals_match_capacity_exposure_for_complete_inputs(self):
        rows = [
            sample("cpu", 0, 90), sample("cpu", 4, 20),
            sample("memory", 0, 80), sample("memory", 5, 90),
            sample("disk", 0, 10), sample("disk", 3, 80),
        ]
        joint = self.pressure(rows, end=8)
        marginals = {resource: {"above": 0, "at": 0, "below": 0, "unknown": 0}
                     for resource in RESOURCES}
        for (_component, above, at, unknown), ticks in joint.items():
            for resource in RESOURCES:
                if resource in unknown:
                    marginals[resource]["unknown"] += ticks
                elif resource in above:
                    marginals[resource]["above"] += ticks
                elif resource in at:
                    marginals[resource]["at"] += ticks
                else:
                    marginals[resource]["below"] += ticks
        for resource in RESOURCES:
            expected = compute_capacity_exposure(
                [row for row in rows if row["resource"] == resource],
                0, 8, RATIOS[resource], 10,
            )[(resource, "api")]
            self.assertEqual(marginals[resource], expected)

    def test_same_individual_totals_can_have_different_overlap(self):
        aligned = self.pressure([
            sample("cpu", 0, 90), sample("cpu", 4, 10),
            sample("memory", 0, 90), sample("memory", 4, 10),
            sample("disk", 0, 10),
        ], end=8)
        staggered = self.pressure([
            sample("cpu", 0, 90), sample("cpu", 4, 10),
            sample("memory", 0, 10), sample("memory", 4, 90),
            sample("disk", 0, 10),
        ], end=8)
        def high_time(result, resource):
            return sum(ticks for (_component, above, at, _unknown), ticks in result.items()
                       if resource in above or resource in at)
        self.assertEqual([high_time(aligned, r) for r in RESOURCES],
                         [high_time(staggered, r) for r in RESOURCES])
        self.assertNotEqual(aligned, staggered)
        self.assertEqual(aligned.get(duration("api", ("cpu", "memory"))), 4)
        self.assertIsNone(staggered.get(duration("api", ("cpu", "memory"))))

    def test_invalid_inputs_are_rejected(self):
        for rows, start, end, ratios, age in (
            ([sample("cpu", 0, 1)], 0, 0, RATIOS, 2),
            ([sample("cpu", 0, True)], 0, 2, RATIOS, 2),
            ([sample("cpu", 0, 1)], 0, 2, {"cpu": (0, 1), "memory": (4, 5), "disk": (4, 5)}, 2),
        ):
            with self.subTest(rows=rows, start=start, end=end), self.assertRaises(ValueError):
                compute_joint_pressure_exposure(rows, start, end, ratios, age)


if __name__ == "__main__":
    unittest.main()
