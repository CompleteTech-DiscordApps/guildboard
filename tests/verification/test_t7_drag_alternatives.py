import copy
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from scripts.verification.t7_drag_alternatives import MAX_BYTES, observe

SCRIPT = ROOT / "scripts/verification/t7_drag_alternatives.py"
CONTEXT = {
    "environment_id": "synthetic-room-1",
    "build_id": "build-a",
    "starting_snapshot_id": "snapshot-a",
    "access_state": "editor",
}


def trial(case_id, method, outcome, **fields):
    return {"case_id": case_id, "method": method, "context": dict(CONTEXT),
            "outcome": outcome, **fields}


def document():
    return {
        "context": dict(CONTEXT),
        "tasks": [
            {"case_id": "move-1", "action": "movement", "applicable": True},
            {"case_id": "resize-1", "action": "resizing", "applicable": True},
            {"case_id": "nav-1", "action": "navigation", "applicable": True},
            {"case_id": "not-applicable", "action": "movement", "applicable": False},
        ],
        "trials": [
            trial("move-1", "drag", {"x": 30}),
            trial("move-1", "single_pointer", {"x": 30}),
            trial("move-1", "keyboard", {"x": 30}),
            trial("resize-1", "drag", {"width": 45}),
            trial("resize-1", "single_pointer", {"width": 50}),
            trial("nav-1", "drag", {"page": "next"}),
        ],
    }


class DragAlternativeTests(unittest.TestCase):
    def test_compares_applicable_pairs_and_does_not_count_keyboard(self):
        result = observe(document())
        self.assertEqual(result["applicable"], 3)
        self.assertEqual(result["matched"], ["move-1"])
        self.assertEqual(result["different"], ["resize-1"])
        self.assertEqual(result["missing_alternative"], ["nav-1"])
        self.assertEqual(result["not_applicable"], ["not-applicable"])

    def test_context_mismatch_cancel_and_denial_are_invalid(self):
        data = document()
        for item in data["trials"]:
            if item["case_id"] == "move-1" and item["method"] == "single_pointer":
                item["context"]["build_id"] = "build-b"
            if item["case_id"] == "resize-1" and item["method"] == "drag":
                item["cancelled"] = True
            if item["case_id"] == "resize-1" and item["method"] == "single_pointer":
                item["denied"] = True
        result = observe(data)
        self.assertEqual(result["invalid_trials"], ["move-1", "resize-1"])
        self.assertEqual(result["missing_alternative"], ["move-1", "nav-1", "resize-1"])
        self.assertNotIn("move-1", result["matched"])

    def test_start_snapshot_environment_and_access_state_must_match(self):
        for field in ("starting_snapshot_id", "environment_id", "access_state"):
            with self.subTest(field=field):
                data = document()
                for item in data["trials"]:
                    if item["case_id"] == "move-1" and item["method"] == "single_pointer":
                        item["context"][field] = "other-context"
                result = observe(data)
                self.assertEqual(result["invalid_trials"], ["move-1"])
                self.assertIn("move-1", result["missing_alternative"])
                self.assertNotIn("move-1", result["matched"])

    def test_duplicate_trials_are_rejected(self):
        data = document()
        data["trials"].append(copy.deepcopy(data["trials"][0]))
        result = observe(data)
        self.assertIn("move-1", result["invalid_trials"])
        self.assertNotIn("move-1", result["matched"])

    def test_keyboard_trials_do_not_affect_pointer_pair_validation(self):
        data = document()
        keyboard = trial("move-1", "keyboard", {"x": 30})
        data["trials"].extend([copy.deepcopy(keyboard), copy.deepcopy(keyboard)])
        other_context = trial("move-1", "keyboard", {"x": 30})
        other_context["context"]["build_id"] = "unrelated-build"
        data["trials"].append(other_context)

        result = observe(data)

        self.assertEqual(result["matched"], ["move-1"])
        self.assertNotIn("move-1", result["invalid_trials"])

    def test_reviewed_exception_is_reported_and_unreviewed_is_rejected(self):
        data = document()
        task = data["tasks"][2]
        task["exception"] = {"reviewed": True, "reference": "review-17"}
        result = observe(data)
        self.assertEqual(result["reviewed_exceptions"], ["nav-1"])
        task["exception"] = {"reviewed": False, "reference": "review-17"}
        with self.assertRaisesRegex(ValueError, "reviewed"):
            observe(data)

    def test_malformed_inventory_trials_and_context_fail_closed(self):
        mutations = []
        bad = document()
        bad["context"]["build_id"] = ""
        mutations.append(bad)
        bad = document()
        bad["tasks"][0]["applicable"] = "yes"
        mutations.append(bad)
        bad = document()
        bad["tasks"].append(copy.deepcopy(bad["tasks"][0]))
        mutations.append(bad)
        bad = document()
        bad["trials"][0]["case_id"] = "unknown"
        mutations.append(bad)
        bad = document()
        bad["trials"][0]["outcome"] = float("nan")
        mutations.append(bad)
        for value in mutations:
            with self.subTest(value=value):
                with self.assertRaises(ValueError):
                    observe(value)

    def test_report_contains_case_ids_without_observation_values(self):
        result = observe(document())
        serialized = json.dumps(result)
        for private_value in ("synthetic-room-1", "snapshot-a", "build-a", "width", "page"):
            self.assertNotIn(private_value, serialized)
        self.assertTrue(all(isinstance(case_id, str) for key, values in result.items()
                            if isinstance(values, list) for case_id in values))

    def test_cli_is_read_only_and_bounded(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "observations.json"
            path.write_text(json.dumps(document()), encoding="utf-8")
            before = path.read_bytes()
            result = subprocess.run([sys.executable, "-I", "-B", str(SCRIPT), str(path)],
                                    cwd=directory, text=True, capture_output=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn('"missing_alternative":["nav-1"]', result.stdout)
            self.assertEqual(path.read_bytes(), before)
            path.write_bytes(b" " * (MAX_BYTES + 1))
            result = subprocess.run([sys.executable, "-I", "-B", str(SCRIPT), str(path)],
                                    cwd=directory, text=True, capture_output=True)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn("byte limit", result.stderr)


if __name__ == "__main__":
    unittest.main()
