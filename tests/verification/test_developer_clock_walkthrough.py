"""Replay the marked deterministic-clock contributor example offline."""

import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[2]
GUIDE = ROOT / "docs/verification/developer-clock-walkthrough.md"
MARKER = "<!-- developer-clock -->"
NODE24 = Path.home() / "tools/node_modules/.bin/node"


def example(markdown):
    match = re.search(rf"^{re.escape(MARKER)}\n```js\n(.*?)\n```", markdown, re.M | re.S)
    if markdown.count(MARKER) != 1 or match is None:
        raise ValueError("Expected one marked standalone Node clock example")
    return match.group(1)


class DeveloperClockWalkthroughTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.markdown = GUIDE.read_text(encoding="utf-8")
        cls.source = example(cls.markdown)

    def test_marked_example_and_local_references(self):
        self.assertIn("../support/index.mjs", self.source)
        self.assertIn("createTestSupport", self.source)
        self.assertIn("advanceByAsync", self.source)
        for path in (
            ROOT / "tests/support/clock.mjs",
            ROOT / "tests/support/ids.mjs",
            ROOT / "tests/engineering/t12-test-clock-ids.test.mjs",
            ROOT / "tests/support/README.md",
        ):
            relative = path.relative_to(ROOT).as_posix()
            self.assertTrue(path.is_file(), f"Missing local reference: {relative}")
            self.assertEqual(path.resolve(), path, f"Unexpected symlink: {relative}")
            self.assertIn(relative, self.markdown)
        self.assertTrue((ROOT / "tests/support/index.mjs").is_file())
        other = "\n```sh\necho unrelated\n```\n"
        self.assertEqual(example(other + self.markdown + other), self.source)
        for invalid in (
            self.markdown.replace(MARKER, ""),
            self.markdown * 2,
            self.markdown.replace(MARKER, "<!-- changed -->"),
        ):
            with self.assertRaises(ValueError):
                example(invalid)

    def test_replay_with_installed_node_24(self):
        node = NODE24 if NODE24.is_file() else None
        if node is None and shutil.which("node"):
            node = Path(shutil.which("node"))
        if node is None:
            self.skipTest("Node 24 is unavailable; local reference checks still ran")
        version = subprocess.run(
            [str(node), "--version"], check=True, capture_output=True, text=True, timeout=10
        ).stdout.strip()
        if not re.fullmatch(r"v24\.\d+\.\d+", version):
            self.skipTest(f"Node 24 is unavailable (found {version})")

        with tempfile.TemporaryDirectory() as directory:
            temp = Path(directory)
            support = temp / "tests/support"
            suite = temp / "tests/verification"
            support.mkdir(parents=True)
            suite.mkdir(parents=True)
            for source in (ROOT / "tests/support").glob("*.mjs"):
                shutil.copyfile(source, support / source.name)
            target = suite / "developer-clock-walkthrough.test.mjs"
            target.write_text(self.source, encoding="utf-8")
            result = subprocess.run(
                [str(node), "--test", str(target)], cwd=temp, env={},
                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=30,
            )
            self.assertEqual(result.returncode, 0, result.stdout)
            trace_line = next(
                (line for line in result.stdout.splitlines() if line.startswith('{"sync":')),
                None,
            )
            self.assertIsNotNone(trace_line, result.stdout)
            trace = json.loads(trace_line)
            self.assertEqual([item["event"] for item in trace["sync"]], [
                "seeded-action", "first", "peer", "continuation", "continuation-timer"
            ])
            self.assertEqual([item["at"] for item in trace["sync"][1:]], [10, 10, 20, 25])
            self.assertEqual([item["event"] for item in trace["async"]], [
                "seeded-action", "first", "continuation", "peer", "continuation-timer"
            ])
            self.assertEqual([item["at"] for item in trace["async"][1:]], [10, 10, 10, 15])
            self.assertEqual(trace["sync"][0]["seed"], 42)
            self.assertEqual(trace["sync"][0]["id"], trace["async"][0]["id"])


if __name__ == "__main__":
    unittest.main()
