"""Synthetic checks for the offline T12 method coverage report."""
import json
import subprocess
import sys
import unittest
from pathlib import Path

from scripts.verification.t12_method_coverage import build_coverage

ROOT = Path(__file__).resolve().parents[2]


def row(name, environment, evidence_class, method, owner, gates):
    return {"id": name, "environment": environment, "class": evidence_class,
            "method": method, "owner": owner, "issue": 41, "source": "fixture-source",
            "status": "pending", "casesByGate": gates}


class MethodCoverageTest(unittest.TestCase):
    def setUp(self):
        self.rows = [
            row("automated", "offline", "fixture", "automated", "QE", {"G1": ["shared", "fixture-only"]}),
            row("manual", "device", "real_discord", "manual", "QE", {"G1": ["shared", "manual-only"]}),
            row("platform", "vps", "real_godaddy", "owned-platform", "Platform", {"G1": ["shared"]}),
            row("also-manual", "review", "independent_review", "manual", "QE",
                {"G2": ["manual-only", "shared"]}),
        ]

    def test_groups_retain_metadata_and_stable_row_references(self):
        report = build_coverage(self.rows)
        groups = [item for item in report["groups"] if item["gate"] == "G1" and item["case"] == "shared"]
        self.assertEqual({item["method"] for item in groups}, {"automated", "manual", "owned-platform"})
        self.assertEqual({item["owner"] for item in groups}, {"QE", "Platform"})
        self.assertEqual({item["evidenceClass"] for item in groups}, {"fixture", "real_discord", "real_godaddy"})
        self.assertEqual({item["rows"][0]["id"] for item in groups}, {"automated", "manual", "platform"})

    def test_shared_cases_and_entirely_manual_or_fixture_cases(self):
        report = build_coverage(self.rows)
        cases = {(item["gate"], item["case"]): item for item in report["cases"]}
        self.assertEqual(cases[("G1", "shared")]["environments"], ["device", "offline", "vps"])
        self.assertTrue(cases[("G1", "manual-only")]["reliesEntirelyOnManual"])
        self.assertTrue(cases[("G1", "fixture-only")]["reliesEntirelyOnFixtureRows"])
        self.assertFalse(cases[("G1", "shared")]["reliesEntirelyOnManual"])
        self.assertEqual(cases[("G2", "shared")]["environments"], ["review"])
        self.assertNotEqual(cases[("G1", "shared")]["environments"], cases[("G2", "shared")]["environments"])

    def test_unavailable_environment_removes_only_its_rows_and_recomputes_coverage(self):
        report = build_coverage(self.rows, ["offline", "device"])
        cases = {(item["gate"], item["case"]): item for item in report["cases"]}
        self.assertEqual(cases[("G1", "shared")]["remainingEnvironments"], ["vps"])
        self.assertTrue(cases[("G1", "fixture-only")]["unavailableWouldRemoveAllCoverage"])
        self.assertFalse(cases[("G1", "manual-only")]["covered"])
        self.assertEqual(cases[("G1", "shared")]["remainingEvidenceClasses"], ["real_godaddy"])
        self.assertEqual(cases[("G1", "shared")]["remainingMethods"], ["owned-platform"])
        # With all environments available, original methods/classes are retained as recorded.
        original = {(item["gate"], item["case"]): item for item in build_coverage(self.rows)["cases"]}
        self.assertEqual(original[("G1", "shared")]["remainingMethods"],
                         ["automated", "manual", "owned-platform"])

    def test_no_class_or_method_is_promoted_when_environment_is_missing(self):
        report = build_coverage(self.rows, ["offline"])
        shared = next(item for item in report["cases"] if item["gate"] == "G1" and item["case"] == "shared")
        self.assertEqual(shared["remainingMethods"], ["manual", "owned-platform"])
        self.assertEqual(shared["remainingEvidenceClasses"], ["real_discord", "real_godaddy"])
        self.assertNotIn("fixture", shared["remainingEvidenceClasses"])

    def test_unknown_unavailable_environment_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "unknown unavailable environments"):
            build_coverage(self.rows, ["missing"])

    def test_permutation_invariance(self):
        expected = build_coverage(self.rows)
        for rows in (list(reversed(self.rows)), [self.rows[2], self.rows[0], self.rows[3], self.rows[1]]):
            self.assertEqual(build_coverage(rows), expected)

    def test_read_only_command_is_deterministic_and_makes_no_execution_claims(self):
        command = [sys.executable, "-I", "scripts/verification/t12_method_coverage.py", "--report"]
        first = subprocess.run(command, cwd=ROOT, check=True, capture_output=True, text=True).stdout
        second = subprocess.run(command, cwd=ROOT, check=True, capture_output=True, text=True).stdout
        self.assertEqual(first, second)
        report = json.loads(first)
        self.assertTrue(report["groups"])
        self.assertTrue(all("status" in ref for group in report["groups"] for ref in group["rows"]))
        self.assertTrue(all(not case["covered"] or case["remainingEnvironments"] for case in report["cases"]))
        self.assertNotIn("executed", first.lower())

    def test_current_matrix_environment_removal_keeps_case_universe_and_shows_loss(self):
        from scripts.verification.t12_regression_matrix import audit, load, MATRIX
        source = audit(ROOT, load(ROOT, MATRIX))["rows"]
        selected = source[0]["environment"]
        full = build_coverage(source)
        reduced = build_coverage(source, [selected])
        self.assertEqual([(item["gate"], item["case"]) for item in full["cases"]],
                         [(item["gate"], item["case"]) for item in reduced["cases"]])
        self.assertIn(selected, reduced["unavailableEnvironments"])
        self.assertTrue(any(selected in item["unavailableEnvironments"] for item in reduced["cases"]))


if __name__ == "__main__":
    unittest.main()
