"""Hand-worked virtual queue schedules; no file experiment or capacity claim."""
import importlib.util
from pathlib import Path
import unittest


SCRIPT = Path(__file__).resolve().parents[2] / "scripts/research/t11-baseline.py"
SPEC = importlib.util.spec_from_file_location("t11_baseline_queue", SCRIPT)
BASELINE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(BASELINE)


class QueueLatencyTests(unittest.TestCase):
    def test_two_slots_with_interspersed_rejections_and_drain(self):
        # 2 offers/s, service 0.75 s, offer window [0, 4).
        # Arrival   Admission   Completion   Latency ms
        # 0.0       0.0         0.75         750
        # 0.5       0.5         1.50        1000
        # 1.0       1.0         2.25        1250
        # 1.5       1.5         3.00        1500
        # 2.0       rejected      --           --
        # 2.5       2.5         3.75        1250
        # 3.0       3.0         4.50        1500
        # 3.5       rejected      --           --
        # Sorted: 750, 1000, 1250, 1250, 1500, 1500.
        # Nearest ranks ceil(6 * .50/.95/.99) are 3, 6, 6.
        result = BASELINE.queue_model(2, 4, 750, 2)
        self.assertEqual(result["offered"], 8)
        self.assertEqual(result["accepted_and_eventually_completed"], 6)
        self.assertEqual(result["rejected"], 2)
        self.assertEqual(result["peak_outstanding"], 2)
        self.assertEqual(result["last_completion_virtual_seconds"], 4.5)
        self.assertEqual(result["accepted_virtual_latency_ms"],
                         {"p50": 1250, "p95": 1500, "p99": 1500})

    def test_three_slots_and_nearest_rank_not_interpolation(self):
        # 4 offers/s, service 0.5 s, offer window [0, 2).
        # Arrival   Admission   Completion   Latency ms
        # 0.00      0.00        0.5          500
        # 0.25      0.25        1.0          750
        # 0.50      0.50        1.5         1000
        # 0.75      0.75        2.0         1250
        # 1.00      1.00        2.5         1500
        # 1.25      rejected     --           --
        # 1.50      1.50        3.0         1500
        # 1.75      rejected     --           --
        # Sorted: 500, 750, 1000, 1250, 1500, 1500.
        # Nearest ranks 3, 6, 6: p50=1000, p95=p99=1500.
        # Linear interpolation between the two middle values gives 1125,
        # demonstrating that the median must use nearest rank instead.
        result = BASELINE.queue_model(4, 2, 500, 3)
        self.assertEqual(result["offered"], 8)
        self.assertEqual(result["accepted_and_eventually_completed"], 6)
        self.assertEqual(result["rejected"], 2)
        self.assertEqual(result["peak_outstanding"], 3)
        self.assertEqual(result["last_completion_virtual_seconds"], 3)
        self.assertEqual(result["accepted_virtual_latency_ms"],
                         {"p50": 1000, "p95": 1500, "p99": 1500})

    def test_positive_fractional_offer_produces_empty_result(self):
        # 0.5 offers/s for 1 s produces floor(0.5) = 0 arrivals.
        result = BASELINE.queue_model(0.5, 1, 500, 2)
        self.assertEqual(result["offered"], 0)
        self.assertEqual(result["accepted_and_eventually_completed"], 0)
        self.assertEqual(result["rejected"], 0)
        self.assertEqual(result["peak_outstanding"], 0)
        self.assertEqual(result["last_completion_virtual_seconds"], 0)
        self.assertEqual(result["accepted_virtual_latency_ms"],
                         {"p50": None, "p95": None, "p99": None})


if __name__ == "__main__":
    unittest.main()
