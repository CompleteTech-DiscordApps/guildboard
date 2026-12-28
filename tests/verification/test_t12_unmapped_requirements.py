"""Offline checks for the unmapped clause report."""
import io
import json
import subprocess
import sys
import unittest
from collections import Counter
from contextlib import redirect_stderr, redirect_stdout
from unittest.mock import patch

from scripts.verification import t12_regression_matrix as matrix
from scripts.verification import t12_unmapped_requirements as cli


class UnmappedRequirementsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.audit = matrix.audit(matrix.ROOT, matrix.load(matrix.ROOT, matrix.MATRIX))

    def run_cli(self, *args):
        return subprocess.run(
            [sys.executable, "-B", "scripts/verification/t12_unmapped_requirements.py", *args],
            cwd=matrix.ROOT, capture_output=True, text=True,
        )

    def groups(self, *args):
        result = self.run_cli(*args)
        self.assertEqual(result.returncode, 0, result.stderr)
        return json.loads(result.stdout)["groups"]

    def test_unfiltered_output_matches_each_unmapped_audit_source_once(self):
        expected = {r["source"]: r for r in self.audit["requirements"]
                    if r["scopeMappingStatus"] == "unmapped"}
        groups = self.groups()
        sources = []
        kinds = set()
        for group in groups:
            for row in group["requirements"]:
                source = row["source"]
                sources.append(source)
                original = expected[source]
                self.assertEqual((group["gate"], group["workstream"]),
                                 (original["gate"], original["workstream"]))
                kind = "issue-level" if original["issueLevelObservationLinks"] else "none"
                kinds.add(kind)
                self.assertEqual(row, {
                    "source": source, "feature": original["feature"], "text": original["text"],
                    "verification": original["verification"],
                    "handoffIssue": {k: original["handoffIssue"][k] for k in ("id", "url")},
                    "observationLinks": kind, "scopeEvidenceStatus": "pending",
                })
        self.assertCountEqual(sources, list(expected))
        self.assertEqual(kinds, {"issue-level", "none"})

    def test_repeated_text_distinct_sources_and_input_order(self):
        requirements = self.audit["requirements"]
        original = next(r for r in requirements if r["scopeMappingStatus"] == "unmapped")
        repeated = dict(original, source="planning/traceability.json#/10000", feature="GB-T0.99.01")
        rows = [*requirements, repeated]
        report = cli.group_requirements({**self.audit, "requirements": rows})
        self.assertEqual(report, cli.group_requirements({**self.audit, "requirements": rows[::-1]}))
        groups = report["groups"]
        keys = [(g["gate"], g["workstream"]) for g in groups]
        self.assertEqual(keys, sorted(set(keys)))
        for group in groups:
            indices = [int(r["source"].rsplit("/", 1)[1]) for r in group["requirements"]]
            self.assertEqual(indices, sorted(indices))
        copies = [(r["source"], r["feature"]) for g in groups for r in g["requirements"]
                  if r["text"] == original["text"]]
        baseline = Counter((r["source"], r["feature"]) for r in requirements
                           if r["scopeMappingStatus"] == "unmapped" and r["text"] == original["text"])
        baseline[(repeated["source"], repeated["feature"])] += 1
        self.assertEqual(Counter(copies), baseline)

    def test_exact_filters_individually_and_together(self):
        groups = self.groups()
        for args, expected in (
            (["--gate", matrix.G1], [g for g in groups if g["gate"] == matrix.G1]),
            (["--workstream", "T1"], [g for g in groups if g["workstream"] == "T1"]),
            (["--gate", matrix.G1, "--workstream", "T1"],
             [g for g in groups if (g["gate"], g["workstream"]) == (matrix.G1, "T1")]),
        ):
            with self.subTest(args=args):
                self.assertTrue(expected)
                self.assertEqual(self.groups(*args), expected)

    def test_valid_empty_selection(self):
        self.assertEqual(self.groups("--gate", matrix.G2, "--workstream", "T12"), [])

    def test_invalid_filters_fail_without_output(self):
        for flag, value in (("--gate", "G1"), ("--workstream", "t1"), ("--workstream", "")):
            with self.subTest(flag=flag, value=value):
                result = self.run_cli(flag, value)
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(result.stdout, "")
                self.assertIn(flag, result.stderr)

    def test_audit_failure_suppresses_even_empty_report(self):
        stdout, stderr = io.StringIO(), io.StringIO()
        with patch.object(matrix, "audit", side_effect=ValueError("missing required evidence rows")), \
                redirect_stdout(stdout), redirect_stderr(stderr):
            self.assertNotEqual(cli.main(["--gate", matrix.G2]), 0)
        self.assertEqual(stdout.getvalue(), "")
        self.assertIn("missing required evidence rows", stderr.getvalue())


if __name__ == "__main__":
    unittest.main()
