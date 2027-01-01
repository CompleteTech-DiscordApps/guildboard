"""Execute the dependency-free example published in the fixture guide."""

from pathlib import Path
import json
import re
import subprocess
import unittest


ROOT = Path(__file__).resolve().parents[2]
GUIDE = ROOT / "docs/verification/developer-fixture-debugging.md"
NODE = Path.home() / "tools/node_modules/.bin/node"
BEGIN = "<!-- BEGIN: dependency-free-example -->"
END = "<!-- END: dependency-free-example -->"


def example(markdown):
    if markdown.count(BEGIN) != 1 or markdown.count(END) != 1:
        raise ValueError("Expected exactly one marked dependency-free example")
    section = markdown.split(BEGIN, 1)[1].split(END, 1)[0]
    blocks = re.findall(r"^```javascript\n(.*?)^```$", section, re.M | re.S)
    if len(blocks) != 1 or not blocks[0].strip():
        raise ValueError("Expected one nonempty fenced JavaScript example")
    return blocks[0]


class DeveloperFixtureDebuggingTests(unittest.TestCase):
    def test_marked_example_exposes_leak_and_clean_isolated_observations(self):
        source = example(GUIDE.read_text(encoding="utf-8"))
        version = subprocess.run(
            [str(NODE), "--version"], check=True, timeout=5,
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
        ).stdout.strip()
        self.assertRegex(version, r"^v24\.", f"Expected Node 24, got {version}")
        result = subprocess.run(
            [str(NODE), "--input-type=module", "-e", source], cwd=ROOT, env={}, timeout=15,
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
