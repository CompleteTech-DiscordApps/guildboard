"""Focused synthetic checks for peer visibility clock correction."""

import importlib.util
import pathlib
import unittest


ROOT = pathlib.Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location(
    "t12_peer_clock", ROOT / "scripts/verification/t12_peer_clock.py"
)
clock = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(clock)


def calibration(scope, clock_id, offset=0, uncertainty=0, start=0, end=1000):
    return {
        "scope": scope,
        "clock_id": clock_id,
        "offset_ms": offset,
        "uncertainty_ms": uncertainty,
        "valid_from_ms": start,
        "valid_until_ms": end,
    }


def source(scope, operation, at=100, clock_id="source"):
    return {"scope": scope, "operation_id": operation, "time_ms": at,
            "clock_id": clock_id}


def projection(scope, operation, peer, at=160, clock_id="peer"):
    return {"scope": scope, "operation_id": operation, "peer_id": peer,
            "time_ms": at, "clock_id": clock_id}


class PeerClockTests(unittest.TestCase):
    def test_known_clock_skew_is_removed_without_subtracting_transport(self):
        result = clock.analyze({
            "threshold_ms": None,
            "sources": [source("board-a", "op-1")],
            "projections": [projection("board-a", "op-1", "peer-a", at=270)],
            "calibrations": [calibration("board-a", "source", offset=20),
                             calibration("board-a", "peer", offset=-30)],
        })
        sample = result["samples"][0]
        self.assertEqual(sample["elapsed_ms"], 120)
        self.assertEqual(sample["elapsed_bounds_ms"], {"lower": 120, "upper": 120})
        self.assertEqual(sample["uncertainty_ms"], 0)
        self.assertEqual(sample["status"], "measured")

    def test_uncertainty_straddles_threshold_visibly(self):
        result = clock.analyze({
            "threshold_ms": 100,
            "sources": [source("board-a", "op-1")],
            "projections": [projection("board-a", "op-1", "peer-a", at=190)],
            "calibrations": [calibration("board-a", "source", uncertainty=8),
                             calibration("board-a", "peer", uncertainty=8)],
        })
        sample = result["samples"][0]
        self.assertEqual(sample["elapsed_bounds_ms"], {"lower": 74, "upper": 106})
        self.assertEqual(sample["threshold_result"], "straddles")

    def test_colliding_operation_ids_pair_only_inside_scope(self):
        result = clock.analyze({
            "threshold_ms": None,
            "sources": [source("board-a", "same"), source("board-b", "same")],
            "projections": [projection("board-b", "same", "peer-b")],
            "calibrations": [calibration("board-a", "source"),
                             calibration("board-b", "source"),
                             calibration("board-b", "peer")],
        })
        self.assertEqual(len(result["samples"]), 1)
        self.assertEqual(result["samples"][0]["scope"], "board-b")
        self.assertEqual(result["unmatched_sources"], [
            {"scope": "board-a", "operation_id": "same", "reason": "no_projection"}
        ])

    def test_stale_calibration_is_reported_without_zero_substitution(self):
        result = clock.analyze({
            "threshold_ms": None,
            "sources": [source("board-a", "op-1", at=101)],
            "projections": [projection("board-a", "op-1", "peer-a", at=160)],
            "calibrations": [calibration("board-a", "source", end=100),
                             calibration("board-a", "peer")],
        })
        sample = result["samples"][0]
        self.assertEqual(sample["status"], "calibration_expired")
        self.assertIsNone(sample["elapsed_ms"])
        self.assertIsNone(sample["elapsed_bounds_ms"])
        self.assertIn({"clock_id": "source", "reason": "expired"},
                      sample["calibration_issues"])

    def test_missing_calibration_is_reported(self):
        result = clock.analyze({
            "threshold_ms": None,
            "sources": [source("board-a", "op-1")],
            "projections": [projection("board-a", "op-1", "peer-a")],
            "calibrations": [calibration("board-a", "peer")],
        })
        sample = result["samples"][0]
        self.assertEqual(sample["status"], "calibration_missing")
        self.assertIsNone(sample["elapsed_ms"])
        self.assertIn({"clock_id": "source", "reason": "missing_or_ambiguous"},
                      sample["calibration_issues"])

    def test_reordered_inputs_are_deterministic_and_negative_order_is_visible(self):
        data = {
            "threshold_ms": None,
            "sources": [source("board-a", "op-1", at=200),
                        source("board-a", "op-2", at=100)],
            "projections": [projection("board-a", "op-2", "peer-z", at=90),
                            projection("board-a", "op-1", "peer-a", at=190)],
            "calibrations": [calibration("board-a", "peer"),
                             calibration("board-a", "source")],
        }
        first = clock.analyze(data)
        second = clock.analyze({key: list(reversed(value)) if isinstance(value, list) else value
                                for key, value in data.items()})
        self.assertEqual(first, second)
        self.assertEqual(first["samples"][0]["status"], "contradictory_order")
        self.assertEqual(first["samples"][0]["elapsed_bounds_ms"],
                         {"lower": -10, "upper": -10})

    def test_missing_projection_is_reported(self):
        result = clock.analyze({"threshold_ms": None,
                                "sources": [source("board-a", "op-1")],
                                "projections": [], "calibrations": []})
        self.assertEqual(result["samples"], [])
        self.assertEqual(result["unmatched_sources"][0]["reason"], "no_projection")

    def test_projection_without_source_is_reported(self):
        result = clock.analyze({"threshold_ms": None, "sources": [],
                                "projections": [projection("board-a", "op-1", "peer-a")],
                                "calibrations": []})
        self.assertEqual(result["unmatched_projections"], [{
            "scope": "board-a", "operation_id": "op-1", "peer_id": "peer-a",
            "reason": "no_source"
        }])

    def test_duplicate_scoped_source_is_ambiguous(self):
        result = clock.analyze({
            "threshold_ms": None,
            "sources": [source("board-a", "op-1"), source("board-a", "op-1", at=101)],
            "projections": [projection("board-a", "op-1", "peer-a")],
            "calibrations": [calibration("board-a", "source"),
                             calibration("board-a", "peer")],
        })
        self.assertEqual(result["samples"][0]["status"], "ambiguous_source")
        self.assertIsNone(result["samples"][0]["elapsed_ms"])


if __name__ == "__main__":
    unittest.main()
