import subprocess
import sys
import time
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from scripts.verification.t12_worker_output import WorkerOutputError, collect_worker_output


@unittest.skipUnless(sys.platform == "linux", "local pipe fixture")
class WorkerOutputTests(unittest.TestCase):
    def launch(self, source):
        child = subprocess.Popen(
            [sys.executable, "-I", "-S", "-c", source],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            cwd=Path(__file__).resolve().parents[2],
            env={},
        )
        self.addCleanup(self.reap, child)
        return child

    def reap(self, child):
        if child.poll() is None:
            child.kill()
        child.wait(timeout=5)
        self.assertIsNotNone(child.returncode)

    def collect(self, child, expected, seconds=5):
        return collect_worker_output(
            child,
            deadline=time.monotonic() + seconds,
            expected_records=expected,
            max_records=max(128, sum(expected.values())),
        )

    def test_concurrent_interleaved_output_exceeding_pipe_capacity(self):
        rows = 4096
        source = (
            "import os\n"
            f"n={rows}\n"
            "for i in range(n):\n"
            " os.write(1, b'{\\\"kind\\\":\\\"out\\\",\\\"value\\\":\\\"row\\\"}\\n')\n"
            " os.write(2, b'{\\\"kind\\\":\\\"err\\\",\\\"value\\\":\\\"row\\\"}\\n')\n"
        )
        child = self.launch(source)
        result = self.collect(child, {"stdout": rows, "stderr": rows})
        self.assertEqual(len(result.observations), rows * 2)
        self.assertEqual(result.stdout_bytes, rows * len(b'{"kind":"out","value":"row"}\n'))
        self.assertEqual(result.stderr_bytes, rows * len(b'{"kind":"err","value":"row"}\n'))
        self.assertEqual({item.stream for item in result.observations}, {"stdout", "stderr"})
        self.assertIn(("stdout", "out", "row"), {
            (item.stream, item.kind, item.value) for item in result.observations
        })
        self.assertEqual(child.wait(timeout=5), 0)

    def test_argument_validation_failure_closes_both_pipes(self):
        child = self.launch("import time; time.sleep(10)")
        with self.assertRaisesRegex(ValueError, "^deadline$"):
            collect_worker_output(
                child,
                deadline=-1,
                expected_records={"stdout": 0, "stderr": 0},
            )
        self.assertTrue(child.stdout.closed)
        self.assertTrue(child.stderr.closed)

    def test_missing_stream_failure_closes_available_pipe(self):
        child = self.launch("import time; time.sleep(10)")
        lost_stdout = child.stdout
        child.stdout = None
        with self.assertRaisesRegex(ValueError, "^streams$"):
            collect_worker_output(
                child,
                deadline=time.monotonic() + 5,
                expected_records={"stdout": 0, "stderr": 0},
            )
        self.assertTrue(child.stderr.closed)
        self.assertFalse(lost_stdout.closed)
        lost_stdout.close()

    def test_final_fragment_is_truncated_and_error_hides_bytes(self):
        secret = "synthetic-secret-marker"
        child = self.launch(f"import os; os.write(1, b'{secret}')")
        with self.assertRaises(WorkerOutputError) as caught:
            self.collect(child, {"stdout": 1, "stderr": 0})
        self.assertEqual(caught.exception.code, "truncated_record")
        self.assertNotIn(secret, str(caught.exception))

    def test_malformed_record_is_rejected_without_echo(self):
        secret = "synthetic-secret-marker"
        payload = ("not-json-" + secret + "\n").encode()
        child = self.launch(f"import os; os.write(2, {payload!r})")
        with self.assertRaises(WorkerOutputError) as caught:
            self.collect(child, {"stdout": 0, "stderr": 1})
        self.assertEqual(caught.exception.code, "malformed_record")
        self.assertNotIn(secret, str(caught.exception))

    def test_early_exit_is_detected_by_expected_counts(self):
        child = self.launch("pass")
        with self.assertRaises(WorkerOutputError) as caught:
            self.collect(child, {"stdout": 1, "stderr": 0})
        self.assertEqual(caught.exception.code, "early_exit")
        self.assertEqual(child.wait(timeout=5), 0)

    def test_writer_that_does_not_close_hits_deadline_without_reaping(self):
        child = self.launch("import time; time.sleep(10)")
        with self.assertRaises(WorkerOutputError) as caught:
            self.collect(child, {"stdout": 0, "stderr": 0}, seconds=0.15)
        self.assertEqual(caught.exception.code, "deadline")
        self.assertIsNone(child.poll())
        self.assertTrue(child.stdout.closed)
        self.assertTrue(child.stderr.closed)

    def test_cancellation_closes_pipes_but_leaves_reaping_to_caller(self):
        child = self.launch("import time; time.sleep(10)")
        with patch("scripts.verification.t12_worker_output.selectors.DefaultSelector") as factory:
            selector = factory.return_value
            selector.get_map.return_value = {1: object(), 2: object()}
            selector.select.side_effect = KeyboardInterrupt
            with self.assertRaises(KeyboardInterrupt):
                self.collect(child, {"stdout": 0, "stderr": 0})
        self.assertIsNone(child.poll())
        self.assertTrue(child.stdout.closed)
        self.assertTrue(child.stderr.closed)
        child.kill()
        child.wait(timeout=5)
        self.assertIsNotNone(child.returncode)

    def test_duplicate_json_keys_are_not_accepted(self):
        child = self.launch("import os; os.write(1, b'{\\\"kind\\\":\\\"a\\\",\\\"kind\\\":\\\"b\\\",\\\"value\\\":\\\"c\\\"}\\n')")
        with self.assertRaises(WorkerOutputError) as caught:
            self.collect(child, {"stdout": 1, "stderr": 0})
        self.assertEqual(caught.exception.code, "malformed_record")


if __name__ == "__main__":
    unittest.main()
