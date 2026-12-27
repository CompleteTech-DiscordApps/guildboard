import contextlib
import importlib.util
import io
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
