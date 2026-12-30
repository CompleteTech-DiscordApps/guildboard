"""Local synthetic file-experiment failures, not production recovery evidence."""
import importlib.util
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest import mock


SCRIPT = Path(__file__).resolve().parents[2] / "scripts/research/t11-baseline.py"
SPEC = importlib.util.spec_from_file_location("t11_baseline_faults", SCRIPT)
BASELINE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(BASELINE)


class FileExperimentFaultTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        self.sync = mock.patch.object(BASELINE.os, "fsync")
        self.sync.start()
        self.addCleanup(self.sync.stop)
        self.real_copy = BASELINE.shutil.copyfile
        self.copy = mock.patch.object(BASELINE.shutil, "copyfile", wraps=self.real_copy)
        self.copy_mock = self.copy.start()
        self.addCleanup(self.copy.stop)
        self.verify = mock.patch.object(BASELINE, "verify", wraps=BASELINE.verify)
        self.verify_mock = self.verify.start()
        self.addCleanup(self.verify.stop)
        self.child = mock.patch.object(BASELINE.subprocess, "run")
        self.child_mock = self.child.start()
        self.addCleanup(self.child.stop)

    def stages(self):
        return ([call.args[1].name for call in self.copy_mock.call_args_list],
                [call.args[0].name for call in self.verify_mock.call_args_list])

    def test_interrupted_backup_stops_before_verification_and_restore(self):
        def interrupted(source, destination):
            destination.write_bytes(source.read_bytes()[:100])
            raise OSError("interrupted backup")

        self.copy_mock.side_effect = interrupted
        with self.assertRaisesRegex(OSError, "interrupted backup"):
            BASELINE.file_experiment(self.root)
        self.assertEqual(self.stages(), (["backup"], []))
        self.assertEqual((self.root / "backup").stat().st_size, 100)
        self.assertFalse((self.root / "restored").exists())
        self.child_mock.assert_not_called()

    def test_changed_restore_stops_before_deliberate_truncation_and_child(self):
        def corrupt_restore(source, destination):
            result = self.real_copy(source, destination)
            if destination.name == "restored":
                data = bytearray(destination.read_bytes())
                data[10] ^= 1
                destination.write_bytes(data)
            return result

        self.copy_mock.side_effect = corrupt_restore
        with self.assertRaisesRegex(ValueError, "digest mismatch"):
            BASELINE.file_experiment(self.root)
        self.assertEqual(self.stages(), (["backup", "restored"], ["backup", "restored"]))
        self.assertEqual((self.root / "restored").stat().st_size,
                         (self.root / "backup").stat().st_size)
        self.child_mock.assert_not_called()

    def test_journal_fsync_failure_stops_before_copy(self):
        BASELINE.os.fsync.side_effect = OSError("sync failed")
        with self.assertRaisesRegex(OSError, "sync failed"):
            BASELINE.file_experiment(self.root)
        BASELINE.os.fsync.assert_called_once()
        self.assertEqual(self.stages(), ([], []))
        self.child_mock.assert_not_called()

    def test_invalid_child_outcomes_produce_no_measurement(self):
        for count, exit_code, error in ((31, 23, ValueError), (32, 0, RuntimeError)):
            with self.subTest(count=count, exit_code=exit_code):
                self.copy_mock.reset_mock()
                self.verify_mock.reset_mock()
                self.child_mock.reset_mock()

                def child(command, **kwargs):
                    Path(command[-1]).write_bytes(b"".join(BASELINE.record(i) for i in range(count)))
                    return subprocess.CompletedProcess(command, exit_code)

                self.child_mock.side_effect = child
                with self.assertRaises(error):
                    BASELINE.file_experiment(self.root)
                self.assertEqual(self.stages(), (["backup", "restored"],
                                                 ["backup", "restored", "restored", "abrupt"]))
                self.child_mock.assert_called_once()
                self.assertEqual((self.root / "abrupt").read_bytes(),
                                 b"".join(BASELINE.record(i) for i in range(count)))

    def test_run_cleans_temporary_directory_after_failure_preserving_sentinel(self):
        sentinel = self.root / "sentinel"
        sentinel.write_bytes(b"unrelated")
        real_temporary_directory = tempfile.TemporaryDirectory
        created = []

        def temporary_directory(**kwargs):
            directory = real_temporary_directory(dir=self.root, **kwargs)
            created.append(Path(directory.name))
            return directory

        BASELINE.os.fsync.side_effect = OSError("sync failed")
        with mock.patch.object(BASELINE.tempfile, "TemporaryDirectory", side_effect=temporary_directory):
            with self.assertRaisesRegex(OSError, "sync failed"):
                BASELINE.run()
        self.assertEqual(len(created), 1)
        self.assertFalse(created[0].exists())
        self.assertEqual(sentinel.read_bytes(), b"unrelated")
        self.assertEqual(self.stages(), ([], []))
        self.child_mock.assert_not_called()


if __name__ == "__main__":
    unittest.main()
