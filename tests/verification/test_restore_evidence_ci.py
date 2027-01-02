"""Exercise the restore launcher against temporary suites, without real backups."""

from contextlib import ExitStack, redirect_stdout
import io
import os
from pathlib import Path
import runpy
import signal
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[2]
LAUNCHER = "scripts/verification/run_restore_evidence.py"
WORKFLOW = ".github/workflows/restore-evidence.yml"
SUITES = (
    "test_t11_recovery_drill.py",
    "test_t11_restore_observations.py",
    "test_t11_restore_loss_time.py",
    "test_t11_restore_elapsed.py",
    "test_t11_restore_capacity.py",
    "test_t11_restore_readback.py",
    "test_t11_restore_repeatability.py",
)
PASSING = """
import sys
import unittest

class Mini(unittest.TestCase):
    def test_isolated(self):
        self.assertTrue(sys.flags.isolated)
        self.assertTrue(sys.dont_write_bytecode)
"""


class RestoreLauncherTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory(prefix="restore fixtures ")))
        self.directory = self.root / "tests/verification"
        self.directory.mkdir(parents=True)
        for name in SUITES:
            (self.directory / name).write_text(PASSING, encoding="utf-8")

    def replace(self, index, source):
        (self.directory / SUITES[index]).write_text(source, encoding="utf-8")

    def launch(self, *args, expected=1):
        result = subprocess.run(
            [sys.executable, "-I", "-B", str(ROOT / LAUNCHER), "--root", str(self.root), *args],
            cwd=self.directory, capture_output=True, text=True, timeout=15,
        )
        self.assertEqual(result.returncode, expected, result.stdout + result.stderr)
        if expected == 2:
            self.assertIn("--timeout", result.stderr)
        return result.stdout

    def test_exact_inventory_and_counts_from_another_directory(self):
        for name in ("test_t11_restore_other.py", "test_t11_recovery_drill_extra.py"):
            (self.directory / name).write_text(
                "from pathlib import Path\nPath('unrelated').touch()\n", encoding="utf-8"
            )
        self.replace(1, PASSING + """
    def test_second(self):
        print("untrusted fixture output")
""")
        output = self.launch(expected=0)
        self.assertFalse((self.root / "unrelated").exists())
        self.assertNotIn("untrusted fixture output", output)
        rows = [line.split()[:3] for line in output.splitlines() if line.startswith("PASS ")]
        self.assertEqual(rows, [
            ["PASS", name, f"tests={2 if index == 1 else 1}"]
            for index, name in enumerate(SUITES)
        ])
        self.assertIn("suites=7 passed=7 failed=0 incomplete=0", output)

    def test_assertion_and_error_do_not_stop_the_inventory(self):
        self.replace(0, PASSING + """
    def test_bad(self):
        self.fail("private fixture detail")

    def test_error(self):
        raise RuntimeError("private fixture detail")
""")
        output = self.launch()
        self.assertIn(f"FAIL {SUITES[0]} tests=3", output)
        self.assertIn("failures=1 errors=1", output)
        self.assertNotIn("private fixture detail", output)
        self.assertIn(f"PASS {SUITES[-1]} tests=1", output)
        self.assertIn("suites=7 passed=6 failed=1 incomplete=0", output)

    def test_missing_empty_and_unloadable_suites_are_incomplete(self):
        (self.directory / SUITES[0]).unlink()
        self.replace(1, "import unittest\n")
        self.replace(2, "raise ImportError('no fixture')\n")
        output = self.launch()
        for name, status in zip(SUITES, ("MISSING", "EMPTY", "LOAD_ERROR")):
            self.assertIn(f"{status} {name} tests=0", output)
        self.assertIn("suites=7 passed=4 failed=0 incomplete=3", output)

    def test_skips_block_success_even_with_passing_cases(self):
        self.replace(0, PASSING + """
    @unittest.skip("requires external resource")
    def test_deferred(self):
        pass
""")
        self.replace(1, "import unittest\nraise unittest.SkipTest('module skipped')\n")
        output = self.launch()
        self.assertIn(f"SKIPPED {SUITES[0]} tests=2", output)
        self.assertIn("skipped=1", output)
        self.assertIn(f"SKIPPED {SUITES[1]} tests=0", output)
        self.assertIn("suites=7 passed=5 failed=0 incomplete=2", output)

    def test_early_exit_cannot_supply_a_success_result(self):
        for index, code in enumerate((0, 7)):
            self.replace(index, f"import os\nos.write(1, b'Ran 1 test\\nOK\\n')\nos._exit({code})\n")
        self.replace(2, PASSING + """
    def test_stop(self):
        raise KeyboardInterrupt
""")
        output = self.launch()
        for name in SUITES[:3]:
            self.assertIn(f"INTERRUPTED {name} tests=unknown", output)
        self.assertNotIn("Ran 1 test", output)
        self.assertIn("suites=7 passed=4 failed=0 incomplete=3", output)

    def test_nonzero_exit_overrides_successful_tests(self):
        self.replace(0, PASSING + "\nimport atexit, os\natexit.register(os._exit, 9)\n")
        output = self.launch()
        self.assertIn(f"INTERRUPTED {SUITES[0]} tests=unknown", output)
        self.assertIn("suites=7 passed=6 failed=0 incomplete=1", output)

    def test_started_test_without_an_outcome_is_incomplete(self):
        self.replace(0, PASSING + """
    def run(self, result):
        result.startTest(self)
        result.stopTest(self)
""")
        output = self.launch()
        self.assertIn(f"INTERRUPTED {SUITES[0]} tests=1", output)
        self.assertIn("suites=7 passed=6 failed=0 incomplete=1", output)

    def test_repeated_case_cannot_cover_an_unrun_failure(self):
        self.replace(0, PASSING + """
    def test_second(self):
        self.fail()

class RepeatFirst(unittest.TestSuite):
    def run(self, result):
        first, _ = self
        first(result)
        first(result)
        return result

def load_tests(loader, tests, pattern):
    return RepeatFirst(loader.loadTestsFromTestCase(Mini))
""")
        output = self.launch()
        self.assertIn(f"INTERRUPTED {SUITES[0]} tests=2 discovered=2 successes=2", output)
        self.assertIn("suites=7 passed=6 failed=0 incomplete=1", output)

    def test_success_must_belong_to_the_started_case(self):
        self.replace(0, PASSING + """
    def test_second(self):
        pass

    def run(self, result):
        result.startTest(self)
        if self._testMethodName == "test_isolated":
            result.addSuccess(self)
            result.addSuccess(self)
        result.stopTest(self)
""")
        self.replace(1, PASSING + """
    def run(self, result):
        result.startTest(self)
        result.addSuccess(Mini(self._testMethodName))
        result.stopTest(self)
""")
        self.replace(2, PASSING + """
    def run(self, result):
        replacement = Mini(self._testMethodName)
        result.startTest(replacement)
        result.addSuccess(replacement)
        result.stopTest(replacement)
""")
        output = self.launch()
        self.assertIn(f"INTERRUPTED {SUITES[0]} tests=2 discovered=2 successes=2", output)
        for name in SUITES[1:3]:
            self.assertIn(f"INTERRUPTED {name} tests=1 discovered=1 successes=1", output)
        self.assertIn("suites=7 passed=4 failed=0 incomplete=3", output)

    def test_expected_failures_and_unexpected_successes_cannot_pass(self):
        for index, body in enumerate(("self.fail()", "pass")):
            self.replace(index, PASSING + f"""
    @unittest.expectedFailure
    def test_known_issue(self):
        {body}
""")
        output = self.launch()
        self.assertIn(f"EXPECTED_FAILURE {SUITES[0]} tests=2", output)
        self.assertIn(f"FAIL {SUITES[1]} tests=2", output)
        self.assertIn("suites=7 passed=5 failed=1 incomplete=1", output)

    def test_partial_execution_and_timeout_do_not_hide_a_later_result(self):
        self.replace(0, PASSING + """
    def test_another(self):
        pass

    def run(self, result):
        super().run(result)
        result.stop()
""")
        self.replace(1, "import time\ntime.sleep(60)\n")
        self.replace(2, PASSING + "\n    def test_bad(self): self.fail()\n")
        output = self.launch("--timeout", "1")
        self.assertIn(f"INTERRUPTED {SUITES[0]} tests=1", output)
        self.assertIn(f"TIMEOUT {SUITES[1]} tests=unknown", output)
        self.assertIn(f"FAIL {SUITES[2]} tests=2", output)
        self.assertIn("suites=7 passed=4 failed=1 incomplete=2", output)

    @unittest.skipUnless(os.name == "posix", "requires POSIX cancellation and waitpid")
    def test_cancellation_during_launch_and_wait_reaps_only_the_owned_worker(self):
        main = runpy.run_path(str(ROOT / LAUNCHER))["main"]
        sentinel = self.root / "unrelated"
        sentinel.write_bytes(b"keep")
        self.replace(1, "from pathlib import Path\nPath('next').touch()\n")
        popen = subprocess.Popen

        # Protect the test runner and clean up even if the launcher regresses.
        def unhandled(signum, frame):
            self.fail(f"unhandled signal {signum}")

        def reap(child):
            if child.poll() is None:
                child.kill()
            child.wait(timeout=2)
            child.stdout.close()

        for phase, sig in (
            ("launch", signal.SIGTERM), ("wait", signal.SIGTERM), ("wait", signal.SIGINT),
            ("wait", signal.SIGHUP), ("wait", signal.SIGQUIT),
        ):
            with self.subTest(phase=phase, sig=sig), ExitStack() as cleanup:
                self.replace(0, f"""
import os, signal, time
from pathlib import Path

signal.signal(signal.SIGTERM, signal.SIG_IGN)
if {phase == "wait"} and os.getppid() == {os.getpid()}:
    os.kill({os.getpid()}, {int(sig)})
time.sleep(5)
Path("late").touch()
""")
                workers = []

                def spawn(*args, **kwargs):
                    child = popen(*args, **kwargs)
                    cleanup.callback(reap, child)
                    workers.append(child)
                    if phase == "launch":
                        signal.raise_signal(sig)
                    return child

                previous = signal.signal(sig, unhandled)
                cleanup.callback(signal.signal, sig, previous)
                output = io.StringIO()
                with patch.object(subprocess, "Popen", spawn), redirect_stdout(output):
                    start = time.monotonic()
                    code = main(["--root", str(self.root)])
                self.assertLess(time.monotonic() - start, 3)
                self.assertNotEqual(code, 0)
                self.assertIs(signal.getsignal(sig), unhandled)
                self.assertIn(f"INTERRUPTED {SUITES[0]} tests=unknown", output.getvalue())
                self.assertIn("suites=7 passed=0 failed=0 incomplete=7", output.getvalue())
                self.assertEqual(len(workers), 1)
                # Check before poll() or wait() could reap the worker for the launcher.
                with self.assertRaises(ChildProcessError):
                    os.waitpid(workers[0].pid, os.WNOHANG)
                self.assertFalse((self.root / "late").exists())
                self.assertFalse((self.root / "next").exists())
                self.assertEqual(sentinel.read_bytes(), b"keep")

    def test_uncertain_cleanup_stops_the_inventory(self):
        main = runpy.run_path(str(ROOT / LAUNCHER))["main"]
        output = io.StringIO()
        with patch.object(subprocess, "Popen") as spawn, redirect_stdout(output):
            worker = spawn.return_value
            worker.__enter__.return_value = worker
            worker.returncode = None
            worker.communicate.side_effect = OSError("lost report pipe")
            worker.wait.side_effect = subprocess.TimeoutExpired("worker", 1)
            code = main(["--root", str(self.root)])
        self.assertNotEqual(code, 0)
        self.assertIn(f"CLEANUP_ERROR {SUITES[0]} tests=unknown", output.getvalue())
        spawn.assert_called_once()
        worker.kill.assert_called_once()
        worker.wait.assert_called_once()
        self.assertTrue(0 < worker.wait.call_args.kwargs["timeout"] <= 2)

    def test_invalid_deadlines_are_rejected_before_import(self):
        self.replace(0, "from pathlib import Path\nPath('started').touch()\n")
        for value in ("0", "-1", "nan", "inf", "999999"):
            with self.subTest(value=value):
                self.launch("--timeout", value, expected=2)
                self.assertFalse((self.root / "started").exists())


class RestoreWorkflowTests(unittest.TestCase):
    def test_both_events_cover_the_suites_sources_and_fixture_evidence(self):
        workflow = (ROOT / WORKFLOW).read_text(encoding="utf-8")
        paths = {
            WORKFLOW, LAUNCHER, "tests/verification/test_restore_evidence_ci.py",
            "scripts/verification/t11_backup_inventory.py",
            "docs/specifications/GB-T11-S1-sre-operations-contract.md",
            "docs/specifications/fixtures/GB-T11-S1-scenarios.json",
            "docs/verification/t11-backup-inventory.md",
            "docs/verification/t11-recovery-drill.md",
            "docs/verification/t11-restore-observations.md",
            *(f"tests/verification/{name}" for name in SUITES),
            *(f"scripts/verification/{name.removeprefix('test_')}" for name in SUITES[1:]),
        }
        pull_request, push = workflow.split("  pull_request:", 1)[1].split("  push:", 1)
        push = push.split("  workflow_dispatch:", 1)[0]
        self.assertIn("branches: [main]", push)
        for event in (pull_request, push):
            entries = [line.strip()[2:].strip("'") for line in event.splitlines()
                       if line.strip().startswith("- ")]
            self.assertCountEqual(entries, paths)

    def test_read_only_pinned_job_runs_both_checks(self):
        workflow = (ROOT / WORKFLOW).read_text(encoding="utf-8")
        self.assertIn("permissions:\n  contents: read\nconcurrency:", workflow)
        self.assertIn("persist-credentials: false", workflow)
        self.assertIn("timeout-minutes:", workflow)
        self.assertNotIn("pull_request_target", workflow)
        self.assertNotIn("continue-on-error", workflow)
        self.assertNotIn("secrets.", workflow)
        pins = [line.split()[2] for line in workflow.splitlines() if "- uses: " in line]
        self.assertEqual(pins, [
            "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1",
            "actions/setup-python@6d4fd22b20465ccc0f7354476588e8df7c9ca0e0",
        ])
        self.assertIn("-m unittest discover -s tests/verification -p test_restore_evidence_ci.py", workflow)
        self.assertIn(f"run: python -I -B {LAUNCHER}\n", workflow)


if __name__ == "__main__":
    unittest.main()
