"""Offline synthetic inventory comparison checks for the T12 rerun planner."""

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts/verification/t12_rerun_impact.py"


def row(requirement, gate, name, **updates):
    value = {
        "requirement": requirement,
        "gate": gate,
        "row": name,
        "candidate": "candidate-a",
        "fixture": "fixture-a",
        "environment": "linux-local",
        "build": "build-a",
        "policy": "policy-a",
        "prerequisites": ["prereq-a"],
        "result": "pass",
        "owner": "Quality Engineering",
        "rerun_entry_point": "python3 -I rerun.py --row " + name,
        "expected_observations": ["accepted", "denied"],
    }
    value.update(updates)
    return value


class RerunImpactTest(unittest.TestCase):
    def report(self, previous, proposed):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            old_path, new_path = base / "previous.json", base / "proposed.json"
            old_path.write_text(json.dumps({"rows": previous}), encoding="utf-8")
            new_path.write_text(json.dumps({"rows": proposed}), encoding="utf-8")
            result = subprocess.run(
                [sys.executable, "-I", str(SCRIPT), "--previous", str(old_path), "--proposed", str(new_path)],
                cwd=ROOT, text=True, capture_output=True, check=False,
            )
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout), result.stdout

    def test_candidate_change_invalidates_every_shared_row(self):
        previous = [row("req-1", "G1", "one"), row("req-2", "G2", "two")]
        proposed = [dict(item, candidate="candidate-b", result="pending") for item in previous]
        report, _ = self.report(previous, proposed)
        self.assertTrue(report["candidate_wide_invalidation"])
        self.assertEqual(report["counts"]["affected_rows"], 2)
        self.assertEqual({entry["invalidation_scope"] for entry in report["affected_rows"]}, {"candidate_wide"})
        self.assertTrue(all(entry["previous"]["result"] == "pass" for entry in report["affected_rows"]))
        self.assertTrue(all(entry["execution_credit"] == "none" for entry in report["affected_rows"]))

    def test_shared_fixture_change_marks_each_dependent_row(self):
        previous = [row("req-1", "G1", "one"), row("req-2", "G1", "two"), row("req-3", "G1", "control")]
        proposed = [dict(item, fixture="fixture-b") if item["row"] in {"one", "two"} else item
                    for item in previous]
        report, _ = self.report(previous, proposed)
        self.assertEqual({entry["key"]["row"] for entry in report["affected_rows"]}, {"one", "two"})
        self.assertEqual(report["counts"]["unchanged_rows"], 1)
        self.assertTrue(all(entry["changed_fields"] == ["fixture"] for entry in report["affected_rows"]))

    def test_unaffected_controls_and_reordered_inventories_are_stable(self):
        previous = [row("req-1", "G1", "one"), row("req-2", "G2", "two")]
        proposed = [dict(previous[1]), dict(previous[0], policy="policy-b")]
        first, bytes_one = self.report(previous, proposed)
        second, bytes_two = self.report(list(reversed(previous)), list(reversed(proposed)))
        self.assertEqual(bytes_one, bytes_two)
        self.assertEqual(first, second)
        self.assertEqual(first["counts"]["unchanged_rows"], 1)
        self.assertEqual(first["affected_rows"][0]["key"]["row"], "one")

    def test_removed_and_new_rows_are_visible_and_missing_metadata_is_listed(self):
        previous = [row("req-1", "G1", "removed"), row("req-2", "G2", "kept")]
        new = row("req-3", "G3", "new", result="pending")
        del new["owner"]
        del new["rerun_entry_point"]
        proposed = [dict(previous[1]), new]
        report, _ = self.report(previous, proposed)
        self.assertEqual({entry["change"] for entry in report["affected_rows"]}, {"removed", "new_required"})
        self.assertEqual(report["counts"]["removed_rows"], 1)
        self.assertEqual(report["counts"]["new_required_rows"], 1)
        self.assertEqual(report["affected_rows"][1]["previous"]["result"], None)
        missing = next(item for item in report["incomplete_metadata"] if item["key"]["row"] == "new")
        self.assertEqual(missing["fields"], ["owner", "rerun_entry_point"])
        self.assertEqual(report["gate_eligibility"], "not_evaluated")

    def test_old_failure_and_pending_attempt_are_both_preserved_without_credit(self):
        previous = row("req-1", "G1", "one", result="fail")
        proposed = dict(previous, build="build-b", result="pending")
        report, _ = self.report([previous], [proposed])
        affected = report["affected_rows"][0]
        self.assertEqual(affected["previous"]["result"], "fail")
        self.assertEqual(affected["proposed"]["result"], "pending")
        self.assertEqual(affected["previous"]["owner"], previous["owner"])
        self.assertEqual(affected["previous"]["rerun_entry_point"], previous["rerun_entry_point"])
        self.assertEqual(affected["previous"]["expected_observations"], previous["expected_observations"])
        self.assertEqual(affected["execution_credit"], "none")

    def test_duplicate_row_identity_and_duplicate_json_key_fail_closed(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            old_path, new_path = base / "previous.json", base / "proposed.json"
            old_path.write_text(json.dumps({"rows": [row("req-1", "G1", "one")]}), encoding="utf-8")
            new_path.write_text(json.dumps({"rows": [row("req-1", "G1", "one"), row("req-1", "G1", "one")]}),
                                encoding="utf-8")
            duplicate_identity = subprocess.run(
                [sys.executable, "-I", str(SCRIPT), "--previous", str(old_path), "--proposed", str(new_path)],
                cwd=ROOT, text=True, capture_output=True, check=False,
            )
            new_path.write_text('{"rows":[],"rows":[]}', encoding="utf-8")
            duplicate_key = subprocess.run(
                [sys.executable, "-I", str(SCRIPT), "--previous", str(old_path), "--proposed", str(new_path)],
                cwd=ROOT, text=True, capture_output=True, check=False,
            )
        self.assertEqual(duplicate_identity.returncode, 2)
        self.assertIn("duplicate row identity", duplicate_identity.stderr)
        self.assertEqual(duplicate_key.returncode, 2)
        self.assertIn("duplicate JSON key", duplicate_key.stderr)


if __name__ == "__main__":
    unittest.main()
