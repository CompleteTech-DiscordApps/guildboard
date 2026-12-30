"""Exercise the optimized fixture lane without launching the harness."""

import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest import mock

from scripts.verification import run_offline_fixtures


class OfflineFixturesLaneTests(unittest.TestCase):
    def test_launcher_runs_both_suites_from_checkout_and_propagates_failures(self):
        root = Path(__file__).resolve().parents[2]
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            launcher = tmp_path / "python-fake"
            result = tmp_path / "invocation.json"
            launcher.write_text(
                "#!/usr/bin/env python3\n"
                "import json, os, sys\n"
                "from pathlib import Path\n"
                "path = Path(os.environ['FAKE_RESULT'])\n"
                "items = json.loads(path.read_text()) if path.exists() else []\n"
                "items.append({'args': sys.argv[1:], 'cwd': os.getcwd()})\n"
                "path.write_text(json.dumps(items))\n"
                "statuses = json.loads(os.environ['FAKE_STATUSES'])\n"
                "sys.exit(statuses[len(items) - 1])\n"
            )
            launcher.chmod(0o755)
            expected_patterns = [
                'test_t12_fixture_harness.py',
                'test_t12_worker_overlap.py',
            ]
            expected_args = [
                ['-O', '-m', 'unittest', 'discover', '-s', 'tests/verification',
                 '-p', pattern, '-v']
                for pattern in expected_patterns
            ]
            for statuses, expected_status in (((0, 0), 0), ((7, 0), 7), ((0, 9), 9)):
                with self.subTest(statuses=statuses), mock.patch.object(
                    run_offline_fixtures.sys, "executable", str(launcher)
                ), mock.patch.dict(os.environ, FAKE_RESULT=str(result), FAKE_STATUSES=json.dumps(statuses)):
                    previous = Path.cwd()
                    try:
                        os.chdir(tmp_path)
                        result.unlink(missing_ok=True)
                        self.assertEqual(run_offline_fixtures.main(), expected_status)
                    finally:
                        os.chdir(previous)
                    invocations = json.loads(result.read_text())
                    self.assertEqual([item['cwd'] for item in invocations], [str(root)] * 2)
                    self.assertEqual([item['args'] for item in invocations], expected_args)


if __name__ == '__main__':
    unittest.main()
