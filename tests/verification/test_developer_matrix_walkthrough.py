"""Replay the contributor's synthetic T12 matrix accounting example."""

import json
from pathlib import Path
import subprocess
import sys
import unittest


ROOT = Path(__file__).resolve().parents[2]
GUIDE = ROOT / "docs/verification/developer-matrix-walkthrough.md"


def extract_example(markdown):
    marker = "```sh\npython3 -I -B - <<'PY'\n"
    if markdown.count(marker) != 1:
        raise ValueError("Expected one marked offline matrix example")
    _, opening, rest = markdown.partition(marker)
    body, closing, _ = rest.partition("\nPY\n```")
    if not opening or not closing:
        raise ValueError("Expected one complete Python here-document")
    return body


class MatrixWalkthroughTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.guide = GUIDE.read_text(encoding="utf-8")
        cls.source = extract_example(cls.guide)

    def test_example_resolves_current_audited_keys_and_transitions(self):
        result = subprocess.run(
            [sys.executable, "-I", "-B", "-"], cwd=ROOT,
            input=self.source, text=True, capture_output=True, timeout=20,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        output = json.loads(result.stdout)
        self.assertEqual(output["evidence"], "synthetic")
        self.assertEqual(output["keys"], [
            {"row": "discord-startup", "environment": "discord-web-chromium",
             "gate": "GB-T13.G1", "case": "activity-startup"},
            {"row": "discord-startup", "environment": "discord-web-chromium",
             "gate": "GB-T13.G3", "case": "activity-startup"},
        ])
        self.assertEqual(output["firstRun"], {"G1": "missing", "G3": "passed"})
        self.assertEqual(output["secondRun"], {"G1": "failed", "G3": "passed"})
        self.assertEqual(output["G1Transition"], "missing -> failed")

    def test_guide_labels_synthetic_results_and_explains_exact_key_isolation(self):
        self.assertIn("cannot fill the first run's missing G1 observation", self.guide)
        self.assertIn("no Discord or release-gate evidence", self.guide)
        self.assertIn("GB-T13.G1", self.guide)
        self.assertIn("GB-T13.G3", self.guide)

    def test_example_extractor_rejects_missing_or_duplicate_command_blocks(self):
        with self.assertRaises(ValueError):
            extract_example(self.guide.replace("python3 -I -B - <<'PY'", "python3 - <<'PY'"))
        with self.assertRaises(ValueError):
            extract_example(self.guide + "\n" + self.guide)


if __name__ == "__main__":
    unittest.main()
