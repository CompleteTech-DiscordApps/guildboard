"""Replay only the explicitly marked offline canvas examples."""

from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[2]
GUIDE = ROOT / "docs/verification/developer-offline-canvas.md"
CANVAS = Path("research-fixtures/canvas")
SUITES = (
    "preserve-ids.test.mjs",
    "hydration-observer.test.mjs",
    "hydration-sequences.test.mjs",
    "record-change.test.mjs",
)
SUPPORT = (
    "package.json",
    "preserve-ids.mjs",
    "hydration-observer.js",
    "hydration-sequences.mjs",
    "record-change.mjs",
)
MARKER = "<!-- offline-canvas -->"


def examples(markdown):
    blocks = re.findall(rf"^{MARKER}\n```sh\nnode --test ([^\n]+)\n```$", markdown, re.M)
    expected = [(CANVAS / name).as_posix() for name in SUITES]
    if markdown.count(MARKER) != len(SUITES) or blocks != expected:
        raise ValueError(f"Expected one marked node --test command per suite in order: {expected}")
    return blocks


class OfflineCanvasTests(unittest.TestCase):
    def test_only_explicit_allowlisted_commands(self):
        guide = GUIDE.read_text(encoding="utf-8")
        extra = "\n```sh\nnode --test other.test.mjs\n```\n"
        self.assertEqual(examples(guide + extra), examples(guide))
        for invalid in ("../other.test.mjs", "*.test.mjs", "--help", "probe.mjs",
                        "other.test.mjs", SUITES[0] + " && echo extra", SUITES[1]):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                examples(guide.replace(SUITES[0], invalid))
        with self.assertRaises(ValueError):
            examples(guide.replace(MARKER, "", 1))

    def test_replay_without_installed_packages(self):
        guide = GUIDE.read_text(encoding="utf-8")
        paths = examples(guide)
        node = shutil.which("node")
        self.assertIsNotNone(node, "Select Node 24 on PATH before running the examples")
        with tempfile.TemporaryDirectory() as tmp:
            fixture = Path(tmp) / CANVAS
            fixture.mkdir(parents=True)
            for name in SUITES + SUPPORT:
                source = ROOT / CANVAS / name
                self.assertTrue(source.is_file(), f"Missing fixture file: {name}")
                self.assertEqual(source.resolve(), source, f"Unexpected symlink: {name}")
                shutil.copyfile(source, fixture / name)

            def run(path):
                return subprocess.run(
                    [node, "--test", path], cwd=tmp, env={}, timeout=30,
                    stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                )

            for path in paths:
                with self.subTest(path=path):
                    result = run(path)
                    self.assertEqual(result.returncode, 0, result.stdout)
            self.assertFalse((fixture / "node_modules").exists())

            (fixture / "hydration-observer.js").unlink()
            missing = run(paths[1])
            self.assertNotEqual(missing.returncode, 0)
            self.assertIn("ERR_MODULE_NOT_FOUND", guide)
            self.assertIn("ERR_MODULE_NOT_FOUND", missing.stdout)
            self.assertIn("hydration-observer.js", missing.stdout)

            (fixture / SUITES[0]).unlink()
            absent = run(paths[0])
            self.assertNotEqual(absent.returncode, 0)
            self.assertIn("Could not find", guide)
            self.assertIn("Could not find", absent.stdout)
            self.assertIn(SUITES[0], absent.stdout)
            self.assertNotIn("ERR_MODULE_NOT_FOUND", absent.stdout)


if __name__ == "__main__":
    unittest.main()
