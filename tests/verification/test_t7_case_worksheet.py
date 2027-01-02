import contextlib
import importlib.util
import io
import re
import subprocess
import sys
import tempfile
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location(
    "worksheet", ROOT / "scripts/verification/t7_case_worksheet.py"
)
worksheet = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(worksheet)
SOURCE = (ROOT / "docs/verification/t7-accessibility-scenarios.md").read_text()


class WorksheetTests(unittest.TestCase):
    def test_current_document_order_and_complete_instructions(self):
        trials, setup, template = worksheet.parse_document(SOURCE)
        self.assertEqual([t[0] for t in trials], [
            "K1", "P1", "K2", "SR2", "K3", "SR3", "P3", "SR4",
            "K5", "SR5", "K6", "SR6", "K7", "K8", "P8",
        ])
        output = worksheet.render(SOURCE)
        for trial_id, label, instructions in trials:
            self.assertEqual(output.count(f"## {trial_id} —"), 1)
            self.assertIn(instructions, output)
            self.assertIn(label, output)
        self.assertEqual(output.count(template), len(trials))
        self.assertEqual(output.count(setup), len(trials))
        self.assertIn("Outcome: PASS / FAIL / BLOCKED / NOT RUN", template)
        self.assertIn("Observed focus, name, exact announcement and accepted state:", template)
        self.assertIn("Defect link, severity, owner and reproduction evidence (redacted):", template)
        self.assertEqual(output, worksheet.render(SOURCE))

    def test_indented_rows_keep_all_trials(self):
        source = SOURCE.replace("| K2 / SR2:", "  | K2 / SR2:", 1)
        self.assertEqual(worksheet.parse_document(source)[0],
                         worksheet.parse_document(SOURCE)[0])

    def test_cli_rejects_interrupted_and_malformed_tables_without_output(self):
        cases = [
            SOURCE.replace("| K2 / SR2:", "  | K1 / SR2:", 1),
            SOURCE.replace("| K2 / SR2:", "\nInterruption\n| K2 / SR2:", 1),
            SOURCE.replace("| K2 / SR2:", "K2 / SR2:", 1),
            SOURCE.replace("| K2 / SR2:", "\n| K2 / SR2:", 1),
        ]
        with tempfile.TemporaryDirectory() as directory:
            source_path = Path(directory) / "scenario.md"
            for source in cases:
                with self.subTest(source=source):
                    source_path.write_text(source, encoding="utf-8")
                    result = subprocess.run(
                        [sys.executable, str(ROOT / "scripts/verification/t7_case_worksheet.py"),
                         str(source_path)], capture_output=True, text=True, check=False)
                    self.assertNotEqual(result.returncode, 0)
                    self.assertEqual(result.stdout, "")
                    self.assertIn("Cannot generate worksheets:", result.stderr)

    def test_documented_output_location_resolves_fixture_link(self):
        command = worksheet.__doc__.split("From the repository root: ")[1].splitlines()[0]
        output_path = ROOT / command.split("> ")[1]
        output = worksheet.render(SOURCE)
        link = re.search(r"\[shell index.html\]\(([^)]+)\)", output).group(1)
        self.assertEqual((output_path.parent / link).resolve(),
                         (ROOT / "research-fixtures/t7-shell/index.html").resolve())
        self.assertTrue((output_path.parent / link).is_file())

    def test_bad_documents_fail_before_stdout(self):
        cases = [
            SOURCE.replace("K1 / P1:", "K1 / K1:", 1),
            SOURCE.replace("K2 / SR2:", "K1 / SR2:", 1),
            SOURCE.replace("K1 / P1:", "K1 / X1:", 1),
            SOURCE.replace("K1 / P1:", "K1 / SR0:", 1),
            SOURCE.replace("Fresh editor. Tab to **Skip to note editor**", "", 1).replace(
                "| K1 / P1: edit without dragging |", "| K1 / P1: edit without dragging | |", 1),
            SOURCE.replace("## Evidence form", "## Missing form", 1),
            SOURCE.replace("```text\nCase ID / input method:", "```text\nCase ID / input method missing", 1),
            SOURCE.replace("## Tasks and expected results", "## Missing tasks", 1),
        ]
        for source in cases:
            with self.subTest(source=cases.index(source)):
                output = io.StringIO()
                with contextlib.redirect_stdout(output), self.assertRaises(ValueError):
                    print(worksheet.render(source))
                self.assertEqual(output.getvalue(), "")


if __name__ == "__main__":
    unittest.main()
