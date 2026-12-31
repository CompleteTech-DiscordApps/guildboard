"""Replay the contributor's marked T12 example with the repository helpers."""

import json
from pathlib import Path
import subprocess
import sys
import unittest


ROOT = Path(__file__).resolve().parents[2]
GUIDE = ROOT / "docs/verification/developer-load-walkthrough.md"
MARKER = "<!-- offline-load -->"


def extract_example(markdown):
    """Read one Python here-document without running any shell commands."""
    _, opening, rest = markdown.partition(f"{MARKER}\n```sh\npython3 -I -B - 500 <<'PY'\n")
    body, closing, _ = rest.partition("\n```")
    if markdown.count(MARKER) != 1 or not opening or not closing:
        raise ValueError("Expected one complete marked offline load example")
    if not body.endswith("\nPY") or "\nPY\n" in body:
        raise ValueError("Expected the here-document to end with the code block")
    return body.removesuffix("PY")


class LoadWalkthroughTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.guide = GUIDE.read_text(encoding="utf-8")
        cls.source = extract_example(cls.guide)

    def replay(self, warmup_ms):
        return subprocess.run(
            [sys.executable, "-I", "-B", "-", str(warmup_ms)],
            cwd=ROOT, input=self.source, text=True, capture_output=True, timeout=10,
        )

    def test_only_one_complete_marked_example(self):
        other = "\n```sh\nexit 1\n```\n"
        self.assertEqual(extract_example(other + self.guide + other), self.source)
        for invalid in (
            self.guide.replace(MARKER, ""),
            self.guide * 2,
            self.guide.replace("\nPY\n", "\nPY\nexit 1\n"),
        ):
            with self.assertRaises(ValueError):
                extract_example(invalid)

    def test_published_run_and_changed_warmup(self):
        # Including the slow warmup attempt changes both nearest ranks.
        for warmup, offered, samples, p95, p99, carryover in (
            (500, 24, 20, 190, 410, 1),
            (0, 25, 21, 410, 800, 0),
        ):
            with self.subTest(warmup_ms=warmup):
                result = self.replay(warmup)
                self.assertEqual(result.returncode, 0, result.stderr)
                run = json.loads(result.stdout)
                self.assertEqual(run["offered"], offered)
                self.assertEqual(run["started"], offered - 1)
                self.assertEqual(run["completed"], offered - 2)
                self.assertEqual(run["not_started"], 1)
                self.assertEqual(run["outstanding"], 1)
                profile = run["inflight_profile"]
                self.assertEqual(profile["steady_interval_seconds"], 6.5 - warmup / 1000)
                self.assertEqual(profile["carryover_at_start"], carryover)
                self.assertEqual(run["outcomes"], {
                    "success": samples + 1, "timeout": 1, "loss": 0,
                    "conflict": 0, "rejection": 0, "throttle": 0,
                })
                self.assertEqual(run["metrics"]["commit-ack"], {
                    "sample_count": samples, "missing_count": 1,
                    "p95_ms": p95, "p99_ms": p99,
                })
                self.assertEqual(run["scheduling_lag_ms"], {
                    "sample_count": offered - 1, "p95": 23, "p99": 24,
                })

    def test_invalid_window_produces_no_summary(self):
        result = self.replay(-1)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("run timestamps", result.stderr)
        self.assertEqual(result.stdout, "")


if __name__ == "__main__":
    unittest.main()
