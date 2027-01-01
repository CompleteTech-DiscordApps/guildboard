"""Replay the marked deterministic-clock contributor example offline."""

import json
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[2]
GUIDE = ROOT / "docs/verification/developer-clock-walkthrough.md"
MARKER = "<!-- developer-clock -->"
NODE24 = Path.home() / "tools/node_modules/.bin/node"


def node24(candidates):
    seen = set()
    for candidate in candidates:
        if candidate is None:
            continue
        candidate = Path(candidate)
        key = str(candidate)
        if key in seen or not candidate.is_file():
            continue
        seen.add(key)
        try:
            version = subprocess.run(
                [key, "--version"], check=True, capture_output=True, text=True, timeout=10
            ).stdout.strip()
        except (OSError, subprocess.SubprocessError):
            continue
        if re.fullmatch(r"v24\.\d+\.\d+", version):
            return candidate, version
    return None, None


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

    def test_node24_search_continues_after_old_preferred_executable(self):
        preferred = Path("/synthetic/preferred-node")
        path_node = Path("/synthetic/path-node")
        responses = iter(("v18.20.0", "v24.24.0"))
        with patch.object(Path, "is_file", return_value=True), patch(
            "subprocess.run",
            side_effect=lambda *args, **kwargs: type(
                "Result", (), {"stdout": next(responses)}
            )(),
        ) as run:
            selected, version = node24((preferred, path_node))
        self.assertEqual((selected, version), (path_node, "v24.24.0"))
        self.assertEqual(run.call_count, 2)

    def test_replay_with_installed_node_24(self):
        path_node = shutil.which("node")
        node, version = node24((NODE24, path_node))
        if node is None:
            self.skipTest("Node 24 is unavailable in the preferred or PATH locations")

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
                [str(node), "--test-reporter=spec", str(target)], cwd=temp, env={},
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
