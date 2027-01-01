"""Focused checks for the offline T12 matrix input CI lane."""

import contextlib
import io
import subprocess
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

from scripts.verification import run_matrix_inputs_ci as runner
from scripts.verification import t12_regression_matrix as matrix


class MatrixInputsCiTests(unittest.TestCase):
    def test_missing_source_and_invalid_matrix_fail_without_report(self):
        missing = Path("/definitely/missing/matrix-input-root")
        with self.assertRaises(FileNotFoundError):
            matrix.load(missing, matrix.MATRIX)
        output, errors = io.StringIO(), io.StringIO()
        with patch.object(matrix, "load", return_value={}), patch.object(sys, "argv", ["matrix"]), \
                contextlib.redirect_stdout(output), contextlib.redirect_stderr(errors):
            self.assertEqual(matrix.main(), 1)
        self.assertEqual(output.getvalue(), "")
        self.assertIn("Invalid regression matrix", errors.getvalue())

    def test_valid_audit_preserves_pending_rows_and_not_release_success(self):
        report = matrix.audit(matrix.ROOT, matrix.load(matrix.ROOT, matrix.MATRIX))
        self.assertTrue(report["rows"])
        self.assertTrue(all(row["status"] in {"pending", "blocked"} for row in report["rows"]))
        self.assertTrue(all(value["status"] == "pending" for value in report["gates"].values()))
        self.assertEqual(report["productionSmoke"]["status"], "blocked")

    def test_workflow_filters_cover_every_audit_input_on_both_events(self):
        workflow = (matrix.ROOT / ".github/workflows/matrix-inputs-ci.yml").read_text(encoding="utf-8")
        paths = {
            matrix.MATRIX, matrix.MVP, matrix.TRACE, matrix.BACKLOG, matrix.T9,
            matrix.T12, matrix.T13, matrix.HANDOFF, matrix.PLATFORMS, matrix.REQUIREMENTS,
        }
        pull_request = workflow.split("  pull_request:", 1)[1].split("  push:", 1)[0]
        push = workflow.split("  push:", 1)[1].split("  workflow_dispatch:", 1)[0]
        for source in paths:
            with self.subTest(source=source):
                self.assertIn(f"'{source}'", pull_request)
                self.assertIn(f"'{source}'", push)

    def test_runner_propagates_child_failure(self):
        with patch.object(runner.subprocess, "run", return_value=subprocess.CompletedProcess([], 7)) as run:
            self.assertEqual(runner.run_selected(["audit"], python="python3.12"), 7)
        self.assertEqual(run.call_args.args[0][0], "python3.12")

    def test_explicit_empty_selection_runs_nothing(self):
        output = io.StringIO()
        with patch.object(runner, "run_selected") as run, contextlib.redirect_stdout(output):
            self.assertEqual(runner.main(["--select"]), 0)
        run.assert_not_called()
        self.assertIn("No matrix input checks selected", output.getvalue())


if __name__ == "__main__":
    unittest.main()
