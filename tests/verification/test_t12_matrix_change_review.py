"""Focused tests for the read-only T12 report comparison CLI."""
import copy
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from scripts.verification import t12_matrix_change_review as review
from scripts.verification import t12_regression_matrix as matrix


SCRIPT = matrix.ROOT / "scripts/verification/t12_matrix_change_review.py"


def row(name="manual-a", environment="discord-win", *, gate="GB-T13.G3", cases=None,
        evidence="real_discord", owner="Quality Engineering", method="manual"):
    return {"id": name, "environment": environment, "class": evidence, "issue": 414,
            "gates": [gate], "cases": cases or ["keyboard", "screen-reader"], "owner": owner,
            "source": "approved-source", "status": "blocked", "limitation": "not evidence",
            "issueId": "GB-T12.04.01.V1", "issueUrl": "not copied", "method": method,
            "environmentSource": "approved-environment",
            "casesByGate": {gate: cases or ["keyboard", "screen-reader"]}}


def reference(item, cases=None):
    return {"row": [item["id"], item["environment"]], "method": item["method"],
            "issue": item["issueUrl"], "cases": cases or item["cases"], "source": item["source"],
            "environmentSource": item["environmentSource"], "status": item["status"]}


def report(rows=None, *, mvp=None, stable=None):
    rows = rows or [row()]
    return {"rows": rows,
            "mvp": mvp if mvp is not None else [{"case": "activity-startup", "behavior": "Activity startup",
                                                  "observations": []}],
            "stableFunctionality": stable if stable is not None else {"accessibility": [reference(rows[0])]} }


def dump(path, value):
    path.write_text(json.dumps(value), encoding="utf-8")


class MatrixChangeReviewTests(unittest.TestCase):
    def test_real_report_compares_with_itself(self):
        result = subprocess.run([sys.executable, str(SCRIPT), "--help"], capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        with tempfile.TemporaryDirectory() as directory:
            report_path = Path(directory) / "matrix.json"
            generated = subprocess.run([sys.executable, "-I", str(matrix.ROOT / "scripts/verification/t12_regression_matrix.py"),
                                        "--report"], capture_output=True, text=True, check=True)
            report_path.write_text(generated.stdout, encoding="utf-8")
            compared = subprocess.run([sys.executable, "-I", str(SCRIPT), str(report_path), str(report_path)],
                                      capture_output=True, text=True)
        self.assertEqual(compared.returncode, 0, compared.stderr)
        output = json.loads(compared.stdout)
        self.assertEqual(output["added"], [])
        self.assertEqual(output["removed"], [])
        self.assertEqual(output["changed"], [])
        self.assertEqual(output["scopeChanges"], [])
        self.assertEqual(output["affected"], {"mvp": [], "stableFunctionality": []})

    def test_shuffled_rows_and_case_lists_compare_identically(self):
        items = [row("z", cases=["a", "b"]), row("a", environment="discord-mac", cases=["y", "x"])]
        old = report(items, mvp=[{"case": "launch", "behavior": "Launch",
                                   "observations": [reference(items[0]), reference(items[1])]}],
                     stable={"accessibility": [reference(items[0]), reference(items[1])]})
        new = copy.deepcopy(old)
        new["rows"].reverse()
        for item in new["rows"]:
            item["cases"].reverse()
            for gate_cases in item["casesByGate"].values():
                gate_cases.reverse()
        new["mvp"][0]["observations"].reverse()
        new["stableFunctionality"]["accessibility"].reverse()
        self.assertEqual(review.compare(review.load_report_from_value(old), review.load_report_from_value(new)),
                         {"schema": "t12-matrix-change-review-v1", "added": [], "removed": [],
                          "changed": [], "scopeChanges": [], "affected": {"mvp": [], "stableFunctionality": []}})

    def test_removed_manual_observation_is_reported_and_linked(self):
        manual = row()
        automated = row("integrated", "hosted", evidence="hosted_ci", method="automated", cases=["keyboard"])
        before = report([manual, automated], stable={"accessibility": [reference(manual), reference(automated)]})
        after = report([automated], stable={"accessibility": [reference(automated)]})
        result = review.compare(review.load_report_from_value(before), review.load_report_from_value(after))
        self.assertEqual([(item["id"], item["environment"]) for item in result["removed"]],
                         [("manual-a", "discord-win")])
        self.assertEqual(result["affected"]["stableFunctionality"][0]["behavior"], "accessibility")

    def test_evidence_class_owner_and_method_changes_are_reported(self):
        before_row = row()
        after_row = row(evidence="independent_review", owner="Release Review", method="owned-platform")
        result = review.compare(review.load_report_from_value(report([before_row], stable={})),
                                review.load_report_from_value(report([after_row], stable={})))
        changed = result["changed"][0]["changed"]
        self.assertEqual(changed["class"], {"before": "real_discord", "after": "independent_review"})
        self.assertEqual(changed["owner"], {"before": "Quality Engineering", "after": "Release Review"})
        self.assertEqual(changed["method"], {"before": "manual", "after": "owned-platform"})

    def test_gate_only_changes_and_case_moves_are_visible(self):
        before_row = row(gate="GB-T13.G1", cases=["launch", "keyboard"])
        after_row = row(gate="GB-T13.G3", cases=["launch", "keyboard"])
        before = report([before_row], mvp=[{"case": "launch", "behavior": "Launch",
                                            "observations": [reference(before_row, ["launch"])]}], stable={})
        after = report([after_row], mvp=[{"case": "launch", "behavior": "Launch",
                                          "observations": [reference(after_row, ["launch"])]}], stable={})
        result = review.compare(review.load_report_from_value(before), review.load_report_from_value(after))
        self.assertEqual(result["changed"][0]["gates"],
                         {"added": ["GB-T13.G3"], "removed": ["GB-T13.G1"]})
        self.assertEqual(result["changed"][0]["caseMoves"], [
            {"gate": "GB-T13.G1", "added": [], "removed": ["keyboard"]},
            {"gate": "GB-T13.G3", "added": ["keyboard", "launch"], "removed": []}])

    def test_changed_owner_environment_class_and_method_are_reported_without_arbitrary_fields(self):
        before_row = row()
        after_row = row(environment="discord-mac", evidence="independent_review", owner="QE",
                        method="owned-platform")
        before = report([before_row], stable={})
        after = report([after_row], stable={})
        result = review.compare(review.load_report_from_value(before), review.load_report_from_value(after))
        self.assertEqual(result["scopeChanges"][0]["id"], "manual-a")
        self.assertEqual(result["scopeChanges"][0]["before"][0]["environment"], "discord-win")
        self.assertEqual(result["scopeChanges"][0]["after"][0]["environment"], "discord-mac")
        encoded = json.dumps(result)
        for hidden in ("not evidence", "not copied", "approved-source", "approved-environment"):
            self.assertNotIn(hidden, encoded)

    def test_duplicate_identity_and_incomplete_input_fail_closed(self):
        duplicate = report([row(), row()])
        with self.assertRaisesRegex(review.InvalidReport, "duplicate observation identity"):
            review.load_report_from_value(duplicate)
        with self.assertRaisesRegex(review.InvalidReport, "report.rows: missing list"):
            review.load_report_from_value({"mvp": [], "stableFunctionality": {}})

    def test_cli_rejects_incomplete_report_with_nonzero_status(self):
        with tempfile.TemporaryDirectory() as directory:
            old_path, new_path = Path(directory) / "old.json", Path(directory) / "new.json"
            dump(old_path, {"rows": []})
            dump(new_path, report())
            result = subprocess.run([sys.executable, "-I", str(SCRIPT), str(old_path), str(new_path)],
                                    capture_output=True, text=True)
        self.assertEqual(result.returncode, 2)
        self.assertIn("Invalid T12 matrix report", result.stderr)


if __name__ == "__main__":
    unittest.main()
