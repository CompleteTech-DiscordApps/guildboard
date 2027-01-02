"""Execute the dependency-free example published in the fixture guide."""

from pathlib import Path
import json
import os
import re
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[2]
GUIDE = ROOT / "docs/verification/developer-fixture-debugging.md"
BEGIN = "<!-- BEGIN: dependency-free-example -->"
END = "<!-- END: dependency-free-example -->"


def node_binary():
    return os.environ.get("NODE_BINARY") or shutil.which("node") or "node"


def example(markdown):
    if markdown.count(BEGIN) != 1 or markdown.count(END) != 1:
        raise ValueError("Expected exactly one marked dependency-free example")
    section = markdown.split(BEGIN, 1)[1].split(END, 1)[0]
    blocks = re.findall(r"^```javascript\n(.*?)^```$", section, re.M | re.S)
    if len(blocks) != 1 or not blocks[0].strip():
        raise ValueError("Expected one nonempty fenced JavaScript example")
    return blocks[0]


class DeveloperFixtureDebuggingTests(unittest.TestCase):
    def test_node_resolution_uses_configuration_then_path(self):
        with patch.dict(os.environ, {"NODE_BINARY": "/configured/node"}):
            self.assertEqual(node_binary(), "/configured/node")
        with patch.dict(os.environ, {}, clear=True), patch("shutil.which", return_value="/path/node"):
            self.assertEqual(node_binary(), "/path/node")

    def test_validate_workflow_provisions_node_24(self):
        workflow = (ROOT / ".github/workflows/planning.yml").read_text(encoding="utf-8")
        validate_job = workflow.split("  validate:", 1)[1].split("\n  validate-portable:", 1)[0]
        self.assertRegex(validate_job, r"(?m)^\s+- uses: actions/setup-node@[0-9a-f]{40} # v[0-9.]+$")
        self.assertRegex(validate_job, r"(?m)^\s+node-version: 24$")

    def test_guide_distinguishes_file_isolation(self):
        guide = GUIDE.read_text(encoding="utf-8")
        self.assertIn("separate process for each test file", guide)
        self.assertIn("shared external resources", guide)
        with tempfile.TemporaryDirectory() as directory:
            first = Path(directory) / "a.test.mjs"
            second = Path(directory) / "b.test.mjs"
            first.write_text('globalThis.fixtureLeak = true;\n', encoding="utf-8")
            second.write_text('if (globalThis.fixtureLeak) throw new Error("leaked");\n', encoding="utf-8")
            result = subprocess.run(
                [node_binary(), "--test", "--test-concurrency=1", str(first), str(second)],
                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=15,
            )
            self.assertEqual(result.returncode, 0, result.stdout)

    def test_marked_example_exposes_leak_and_clean_isolated_observations(self):
        source = example(GUIDE.read_text(encoding="utf-8"))
        version = subprocess.run(
            [node_binary(), "--version"], check=True, timeout=5,
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
        ).stdout.strip()
        self.assertRegex(version, r"^v24\.", f"Expected Node 24, got {version}")
        result = subprocess.run(
            [node_binary(), "--input-type=module", "-e", source], cwd=ROOT, env={}, timeout=15,
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
        )
        self.assertEqual(result.returncode, 0, result.stdout)
        lines = [line for line in result.stdout.splitlines() if line.strip()]
        self.assertEqual(len(lines), 1, result.stdout)
        observations = json.loads(lines[0])
        self.assertEqual(set(observations), {"before", "after"})
        self.assertEqual(observations["before"], {
            "pending": 1, "observed": ["case-a"],
        })
        self.assertEqual(observations["after"], {
            "pending": 0, "observed": ["case-a"],
        })


if __name__ == "__main__":
    unittest.main()
