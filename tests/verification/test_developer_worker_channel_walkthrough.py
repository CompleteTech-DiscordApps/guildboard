"""Replay the developer worker-channel example with bounded Node subprocesses."""

import json
import os
from pathlib import Path
import subprocess
import unittest


ROOT = Path(__file__).resolve().parents[2]
GUIDE = ROOT / "docs/verification/developer-worker-channel-walkthrough.md"
MARKER = "<!-- worker-channel-example -->"


def extract_example(markdown):
    prefix = f"{MARKER}\n```js\n"
    before, opening, rest = markdown.partition(prefix)
    body, closing, _ = rest.partition("\n```")
    if markdown.count(MARKER) != 1 or not opening or not closing or before.count(MARKER):
        raise ValueError("Expected one complete marked Node example")
    return body + "\n"


class WorkerChannelWalkthroughTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.markdown = GUIDE.read_text(encoding="utf-8")
        cls.source = extract_example(cls.markdown)
        cls.node = Path(os.environ["HOME"]) / "tools/node_modules/.bin/node"

    def test_local_source_link_exists(self):
        target = ROOT / "tests/support/fixture-worker-channel.mjs"
        self.assertTrue(target.is_file())
        self.assertIn("../../tests/support/fixture-worker-channel.mjs", self.markdown)

    def test_example_matches_independent_observations(self):
        version = subprocess.run(
            [str(self.node), "--version"], capture_output=True, text=True, timeout=10
        )
        self.assertEqual(version.returncode, 0, version.stderr)
        self.assertRegex(version.stdout.strip(), r"^v24\.")
        run = subprocess.run(
            [str(self.node), "--input-type=module", "-"],
            cwd=ROOT,
            input=self.source,
            capture_output=True,
            text=True,
            timeout=10,
        )
        self.assertEqual(run.returncode, 0, run.stderr)
        actual = json.loads(run.stdout)
        expected = {
            "posted": {"senderBytes": 0, "queued": 1, "events": []},
            "started": {"delivered": False, "events": []},
            "delivery": {
                "delivered": True,
                "received": {"label": "before post", "bytes": [4, 5, 6]},
                "events": ["received"],
                "queued": 0,
            },
            "fullQueue": {
                "overflowRejected": True,
                "rejectedSenderBytes": 4,
                "queuedBeforeDelivery": 2,
                "first": True,
                "second": True,
                "third": False,
                "order": ["first", "second"],
            },
            "closedPeer": {
                "senderClosed": True,
                "otherEndpointClosed": False,
                "postRejected": True,
            },
            "cleanup": {
                "closedQueue": 0,
                "fullQueue": 0,
                "closedEndpoints": [True, True],
                "fullEndpoints": [True, True],
            },
        }
        self.assertEqual(actual, expected)

    def test_example_marker_rejects_missing_or_duplicate_marker(self):
        for invalid in (
            self.markdown.replace(MARKER, ""),
            self.markdown + "\n" + self.markdown,
        ):
            with self.subTest(markers=invalid.count(MARKER)):
                with self.assertRaises(ValueError):
                    extract_example(invalid)


if __name__ == "__main__":
    unittest.main()
