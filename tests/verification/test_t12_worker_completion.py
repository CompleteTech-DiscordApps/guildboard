"""Linux process fixtures for GB-T12.01.01.T1, with a separate control channel."""

import io
import os
import select
import signal
import subprocess
import sys
import unittest
from contextlib import ExitStack, redirect_stderr, redirect_stdout
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, patch

from scripts.verification import t12_worker_completion as runner
from scripts.verification.t12_fixture_harness import HarnessConfig, fixture_run


EXPECTED = {"stdout": 1, "stderr": 1}
VALID = r"""
os.write(1, b'{"kind":"event","value":"synthetic_marker"}\n')
os.write(2, b'{"kind":"state","value":"done"}\n')
"""
EOF = "os.close(1)\nos.close(2)\n"


def read_control(fd):
    if not select.select([fd], [], [], 5)[0]:
        raise AssertionError("fixture handshake timed out")
    return os.read(fd, 1)


def guard_child(child):
    """Bypass any instance-level stop and wait faults injected by a test."""
    try:
        if child.poll() is None:
            subprocess.Popen.kill(child)
        subprocess.Popen.wait(child, timeout=5)
    finally:
        for pipe in (child.stdin, child.stdout, child.stderr):
            if pipe is not None and not pipe.closed:
                pipe.close()


@unittest.skipUnless(sys.platform == "linux", "Linux process fixtures")
class WorkerCompletionTests(unittest.TestCase):
    def exercise(self, body, *, hold=False, release_after_eof=False, status=0, at_barrier=None):
        # Separate ready/release pipes keep synchronization out of both records
        # and out of the runner API. The child cannot exit normally before release.
        with ExitStack() as stack:
            ready, notify = os.pipe()
            stack.callback(os.close, ready)
            stack.callback(os.close, notify)
            gate, release = os.pipe()
            stack.callback(os.close, gate)
            stack.callback(os.close, release)
            source = f"""
import os, select
{body}
os.write({notify}, b'R')
if not select.select([{gate}], [], [], 10)[0] or os.read({gate}, 1) != b'G':
    os._exit(99)
os._exit({status})
"""
            popen = subprocess.Popen

            def start(*args, **kwargs):
                child = popen(*args, pass_fds=(notify, gate), **kwargs)
                self.addCleanup(guard_child, child)
                self.child = child
                self.assertEqual(read_control(ready), b"R")
                self.assertIsNone(child.poll())
                child.wait = Mock(wraps=child.wait)
                if at_barrier:
                    at_barrier(child)
                if not hold and not release_after_eof:
                    os.write(release, b"G")
                return child

            if release_after_eof:
                collect = runner.collect_worker_output

                def release_worker(child, **kwargs):
                    output = collect(child, **kwargs)
                    self.assertIsNone(child.poll())
                    os.write(release, b"G")
                    return output

                stack.enter_context(patch.object(runner, "collect_worker_output", release_worker))
            with patch.object(subprocess, "Popen", side_effect=start):
                return runner.run_worker(source, expected_records=EXPECTED, timeout_seconds=5)

    def assert_reaped(self):
        self.assertTrue(self.child.stdout.closed)
        self.assertTrue(self.child.stderr.closed)
        self.assertIsNotNone(self.child.returncode)
        with self.assertRaises(ChildProcessError):
            os.waitpid(self.child.pid, os.WNOHANG)

    def test_valid_streams_need_a_zero_exit(self):
        for status in (0, 17):
            with self.subTest(status=status):
                result = self.exercise(VALID + EOF, release_after_eof=True, status=status)
                self.assertTrue(result.streams_complete)
                self.assertEqual(result.returncode, status)
                self.assertEqual(result.cleanup, "confirmed")
                self.assertEqual(result.error, None if status == 0 else "nonzero_exit")
                self.assertEqual(result.ok, status == 0)
                self.assertNotIn("synthetic_marker", repr(result))
                self.assert_reaped()

    def test_early_exit_does_not_supply_missing_records(self):
        result = self.exercise("")
        self.assertEqual(result.error, "early_exit")
        self.assertEqual(result.returncode, 0)
        self.assertFalse(result.streams_complete)
        self.assertFalse(result.ok)
        self.assertEqual(result.cleanup, "confirmed")
        self.assert_reaped()

    def test_malformed_record_never_echoes_child_output(self):
        capture = io.StringIO()
        with redirect_stdout(capture), redirect_stderr(capture):
            result = self.exercise(r"os.write(2, b'private_marker\n')", hold=True)
        self.assertEqual(result.error, "malformed_record")
        self.assertFalse(result.streams_complete)
        self.assertFalse(result.ok)
        self.assertEqual(result.cleanup, "confirmed")
        self.assertNotIn("private_marker", repr(result) + capture.getvalue())
        self.assert_reaped()

    def test_timeout_and_launch_interrupt_preserve_sentinel_and_namespace(self):
        # A second, unrelated process acknowledges a ping before and after cleanup.
        sentinel = subprocess.Popen(
            [sys.executable, "-I", "-S", "-c",
             "import os\nwhile os.read(0, 1): os.write(1, b'P')"],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env={},
        )
        self.addCleanup(guard_child, sentinel)

        def ping():
            os.write(sentinel.stdin.fileno(), b"?")
            self.assertEqual(read_control(sentinel.stdout.fileno()), b"P")
            self.assertIsNone(sentinel.poll())

        with TemporaryDirectory() as root, fixture_run(HarnessConfig(Path(root))) as run:
            identity = run.namespace.stat()
            ping()
            clock = Mock(return_value=10.0)
            with patch.object(runner, "monotonic", clock):
                result = self.exercise(
                    VALID, hold=True, at_barrier=lambda _: setattr(clock, "return_value", 15.0)
                )
            self.assertEqual(result.error, "deadline")
            self.assertFalse(result.streams_complete)
            self.assertFalse(result.ok)
            self.assertEqual(result.cleanup, "confirmed")
            self.assertEqual(result.returncode, -signal.SIGKILL)
            self.assert_reaped()
            ping()
            with self.assertRaises(KeyboardInterrupt):
                self.exercise("", hold=True, at_barrier=lambda _: signal.raise_signal(signal.SIGINT))
            self.assert_reaped()
            ping()
            self.assertTrue(os.path.samestat(identity, run.namespace.stat()))
            self.assertEqual(list(run.namespace.iterdir()), [])

    def test_eof_while_alive_uses_only_remaining_time_for_exit(self):
        collect = runner.collect_worker_output
        clock = Mock(return_value=100.0)

        def observe(child, **kwargs):
            self.assertEqual(kwargs["deadline"], 105.0)
            output = collect(child, **kwargs)
            self.assertIsNone(child.poll())
            clock.return_value = 104.875
            return output

        with patch.object(runner, "monotonic", clock), patch.object(runner, "collect_worker_output", observe):
            result = self.exercise(VALID + EOF, hold=True)
        self.assertEqual(self.child.wait.call_args_list[0].kwargs["timeout"], 0.125)
        self.assertTrue(result.streams_complete)
        self.assertEqual(result.error, "exit_deadline")
        self.assertFalse(result.ok)
        self.assertEqual(result.returncode, -signal.SIGKILL)
        self.assertEqual(result.cleanup, "confirmed")
        self.assert_reaped()

    def test_zero_exit_observed_too_late_is_not_success(self):
        clock = Mock(return_value=10.0)
        wait = subprocess.Popen.wait

        def delay_observation(child):
            def late_wait(timeout):
                status = wait(child, timeout=timeout)
                clock.return_value = 15.0
                return status

            child.wait.side_effect = late_wait

        with patch.object(runner, "monotonic", clock):
            result = self.exercise(VALID + EOF, at_barrier=delay_observation)
        self.assertTrue(result.streams_complete)
        self.assertEqual(result.returncode, 0)
        self.assertEqual(result.error, "exit_deadline")
        self.assertFalse(result.ok)
        self.assert_reaped()

    def test_termination_during_collection_reaps_child_and_restores_signals(self):
        previous = signal.getsignal(signal.SIGTERM)
        self.addCleanup(signal.signal, signal.SIGTERM, previous)
        signal.signal(signal.SIGTERM, signal.SIG_DFL)
        mask = signal.pthread_sigmask(signal.SIG_BLOCK, set())

        def terminate(timeout):
            self.assertTrue(callable(signal.getsignal(signal.SIGTERM)))
            signal.raise_signal(signal.SIGTERM)

        with patch("scripts.verification.t12_worker_output.selectors.DefaultSelector") as factory:
            factory.return_value.select.side_effect = terminate
            with self.assertRaises(SystemExit) as caught:
                self.exercise("", hold=True)
        self.assertEqual(caught.exception.code, 128 + signal.SIGTERM)
        self.assertIn("worker cleanup confirmed", caught.exception.__notes__)
        self.assertEqual(signal.getsignal(signal.SIGTERM), signal.SIG_DFL)
        self.assertEqual(signal.pthread_sigmask(signal.SIG_BLOCK, set()), mask)
        self.assert_reaped()

    def test_interruption_after_eof_preserves_original_cancellation(self):
        cancellation = SystemExit(23)

        def interrupt_wait(child):
            def first_wait(timeout):
                child.wait.side_effect = None
                raise cancellation

            child.wait.side_effect = first_wait

        with self.assertRaises(SystemExit) as caught:
            self.exercise(VALID + EOF, hold=True, at_barrier=interrupt_wait)
        self.assertIs(caught.exception, cancellation)
        self.assert_reaped()

    def test_reap_timeout_keeps_primary_error_and_unknown_cleanup(self):
        def fail_wait(child):
            child.wait.side_effect = subprocess.TimeoutExpired("private_marker", 1)

        result = self.exercise(r"os.write(1, b'bad\n')", hold=True, at_barrier=fail_wait)
        self.assertFalse(result.ok)
        self.assertEqual(result.error, "malformed_record")
        self.assertEqual(result.cleanup, "unknown")
        self.assertIsNone(result.returncode)
        self.assertNotIn("private_marker", repr(result))
        self.child.wait.assert_called_once()
        self.assertGreater(self.child.wait.call_args.kwargs["timeout"], 0)
        self.assertLessEqual(self.child.wait.call_args.kwargs["timeout"], 5)

    def test_exit_timeout_with_no_reap_confirmation_stays_unknown(self):
        def fail_wait(child):
            child.wait.side_effect = [subprocess.TimeoutExpired("private_marker", 5), None]

        result = self.exercise(VALID + EOF, hold=True, at_barrier=fail_wait)
        self.assertTrue(result.streams_complete)
        self.assertFalse(result.ok)
        self.assertEqual(result.error, "exit_deadline")
        self.assertIsNone(result.returncode)
        self.assertEqual(result.cleanup, "unknown")
        self.assertEqual(self.child.wait.call_count, 2)

    def test_failed_stop_still_attempts_a_bounded_reap(self):
        def fail_stop(child):
            child.kill = Mock(side_effect=OSError("private_marker"))
            child.wait.side_effect = subprocess.TimeoutExpired("private_marker", 1)

        result = self.exercise(r"os.write(2, b'bad\n')", hold=True, at_barrier=fail_stop)
        self.child.kill.assert_called_once_with()
        self.child.wait.assert_called_once()
        self.assertGreater(self.child.wait.call_args.kwargs["timeout"], 0)
        self.assertLessEqual(self.child.wait.call_args.kwargs["timeout"], 5)
        self.assertEqual(result.error, "malformed_record")
        self.assertEqual(result.cleanup, "unknown")
        self.assertIsNone(result.returncode)
        self.assertFalse(result.ok)
        self.assertNotIn("private_marker", repr(result))

    def test_interruption_with_failed_reap_retains_uncertainty(self):
        cancellation = KeyboardInterrupt()

        def fail_wait(child):
            child.wait.side_effect = OSError("private_marker")

        with patch("scripts.verification.t12_worker_output.selectors.DefaultSelector") as factory:
            factory.return_value.select.side_effect = cancellation
            with self.assertRaises(KeyboardInterrupt) as caught:
                self.exercise("", hold=True, at_barrier=fail_wait)
        self.assertIs(caught.exception, cancellation)
        self.assertIn("cleanup unknown", " ".join(cancellation.__notes__))
        self.assertNotIn("private_marker", " ".join(cancellation.__notes__))
        self.assertTrue(self.child.stdout.closed)
        self.assertTrue(self.child.stderr.closed)
        self.child.wait.assert_called_once()

    def test_missing_launch_handle_never_proves_cleanup(self):
        with patch.object(subprocess, "Popen", side_effect=OSError("private_marker")):
            result = runner.run_worker("pass", expected_records=EXPECTED)
        self.assertFalse(result.ok)
        self.assertFalse(result.streams_complete)
        self.assertIsNone(result.returncode)
        self.assertEqual(result.error, "launch")
        self.assertEqual(result.cleanup, "unknown")
        self.assertNotIn("private_marker", repr(result))

    def test_cannot_claim_exit_status_with_auto_reaped_children(self):
        with (
            patch.object(signal, "getsignal", return_value=signal.SIG_IGN),
            patch.object(subprocess, "Popen") as start,
        ):
            with self.assertRaisesRegex(ValueError, "^SIGCHLD$"):
                runner.run_worker("pass", expected_records=EXPECTED)
            start.assert_not_called()

    def test_invalid_config_starts_no_process(self):
        cases = [
            ("source", ""), ("source", 1), ("source", "bad\x00source"), ("source", "x" * 16385),
            ("timeout_seconds", True), ("timeout_seconds", 0), ("timeout_seconds", float("nan")),
            ("timeout_seconds", float("inf")), ("timeout_seconds", 10**500),
            ("expected_records", {}), ("expected_records", {"stdout": 1, "stderr": False}),
            ("expected_records", {"stdout": -1, "stderr": 0}),
            ("expected_records", {"stdout": 128, "stderr": 1}),
        ]
        with patch.object(subprocess, "Popen") as start:
            for name, value in cases:
                args = dict(source="pass", expected_records=EXPECTED)
                args[name] = value
                with self.subTest(name=name), self.assertRaisesRegex(ValueError, f"^{name}$"):
                    runner.run_worker(**args)
            start.assert_not_called()


if __name__ == "__main__":
    unittest.main()
