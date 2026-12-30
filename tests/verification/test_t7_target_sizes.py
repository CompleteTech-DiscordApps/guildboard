"""Offline checks for recorded T7 outer control target measurements."""

import json
import math
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from scripts.verification.t7_target_sizes import inspect

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts/verification/t7_target_sizes.py"


def observation(control="board", width=44, height=44, x=0, y=0, zoom=1):
    return {"control": control, "x": x, "y": y, "width": width,
            "height": height, "zoom": zoom}


def scenario(run="editor", viewport="wide", required=None, observations=None):
    return {"run": run, "viewport": viewport,
            "required_controls": ["board"] if required is None else required,
            "observations": [observation()] if observations is None else observations}


def evidence(*scenarios):
    return {"scenarios": list(scenarios)}


class TargetSizesTests(unittest.TestCase):
    def test_exact_fit_and_fractional_undersize_on_either_axis(self):
        good = inspect(evidence(scenario()))
        self.assertFalse(good["undersized"])
        self.assertFalse(good["missing"])
        for width, height in ((43.999, 44), (44, 43.999)):
            with self.subTest(width=width, height=height):
                result = inspect(evidence(scenario(
                    observations=[observation(width=width, height=height)])))
                self.assertEqual(len(result["undersized"]), 1)
                self.assertFalse(result["missing"])

    def test_zoom_metadata_does_not_change_css_geometry_or_grouping(self):
        result = inspect(evidence(scenario(observations=[
            observation(width=44.25, height=44.5, zoom=0.5),
            observation(width=44.25, height=44.5, zoom=3),
        ])))
        self.assertFalse(result["undersized"])
        self.assertFalse(result["missing"])
        self.assertFalse(result["conflicting_duplicates"])

    def test_each_scenario_supplies_its_own_required_inventory(self):
        editor = scenario(run="editor", required=["board", "undo"], observations=[
            observation("board"), observation("undo")])
        viewer = scenario(run="viewer", required=["board"], observations=[observation("board")])
        result = inspect(evidence(editor, viewer))
        self.assertFalse(result["missing"])
        editor["observations"].pop()
        result = inspect(evidence(editor, viewer))
        self.assertEqual(len(result["missing"]), 1)
        self.assertIn("undo", str(result["missing"][0]))

    def test_identical_duplicate_is_not_conflicting_but_disagreement_is(self):
        same = inspect(evidence(scenario(observations=[
            observation(width=45, height=46, zoom=1),
            observation(width=45, height=46, zoom=2),
        ])))
        self.assertFalse(same["conflicting_duplicates"])
        conflict = inspect(evidence(scenario(observations=[
            observation(width=45, height=46), observation(width=45.5, height=46),
        ])))
        self.assertEqual(len(conflict["conflicting_duplicates"]), 1)
        self.assertFalse(conflict["undersized"])
        self.assertFalse(conflict["missing"])

    def test_nonfinite_coordinates_are_invalid_and_do_not_satisfy_control(self):
        for value in (math.nan, math.inf, -math.inf):
            with self.subTest(value=value):
                result = inspect(evidence(scenario(observations=[observation(x=value)])))
                self.assertTrue(result["invalid"])
                self.assertEqual(len(result["missing"]), 1)
                self.assertFalse(result["undersized"])

    def test_cli_success_findings_bad_input_and_read_only(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "evidence.json"
            command = [sys.executable, "-I", str(SCRIPT), str(path)]
            contents = json.dumps(evidence(scenario()))
            path.write_text(contents)
            good = subprocess.run(command, cwd=directory, capture_output=True, text=True)
            self.assertEqual(good.returncode, 0, good.stderr)
            self.assertEqual(path.read_text(), contents)

            contents = json.dumps(evidence(scenario(observations=[observation(width=43.5)])))
            path.write_text(contents)
            bad = subprocess.run(command, cwd=directory, capture_output=True, text=True)
            self.assertEqual(bad.returncode, 1, bad.stderr)
            self.assertIn("undersized", bad.stdout.lower())
            self.assertEqual(path.read_text(), contents)

            path.write_text("{invalid json")
            unreadable = subprocess.run(command, cwd=directory, capture_output=True, text=True)
            self.assertEqual(unreadable.returncode, 2)
            self.assertTrue(unreadable.stderr)


if __name__ == "__main__":
    unittest.main()
