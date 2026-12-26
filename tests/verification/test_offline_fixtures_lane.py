"""Exercise the optimized fixture lane without launching the harness."""

import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest import mock

from scripts.verification import run_offline_fixtures


class OfflineFixturesLaneTests(unittest.TestCase):
    def test_launcher_command_directory_and_status(self):
        root = Path(__file__).resolve().parents[2]
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            launcher = tmp_path / "python-fake"
            result = tmp_path / "invocation.json"
            launcher.write_text(
                "#!/usr/bin/env python3\n"
                "import json, os, sys\n"
                "from pathlib import Path\n"
                "Path(os.environ['FAKE_RESULT']).write_text(json.dumps("
                "{'args': sys.argv[1:], 'cwd': os.getcwd()}))\n"
                "sys.exit(int(os.environ['FAKE_STATUS']))\n"
            )
            launcher.chmod(0o755)
            for status in (0, 7):
                with self.subTest(status=status), mock.patch.object(
                    run_offline_fixtures.sys, "executable", str(launcher)
                ), mock.patch.dict(os.environ, FAKE_RESULT=str(result), FAKE_STATUS=str(status)):
                    previous = Path.cwd()
                    try:
                        os.chdir(tmp_path)
                        self.assertEqual(run_offline_fixtures.main(), status)
                    finally:
                        os.chdir(previous)
                    invocation = json.loads(result.read_text())
                    self.assertEqual(invocation['cwd'], str(root))
                    self.assertEqual(invocation['args'], [
                        '-O', '-m', 'unittest', 'discover', '-s', 'tests/verification',
                        '-p', 'test_t12_fixture_harness.py', '-v',
                    ])


if __name__ == '__main__':
    unittest.main()
