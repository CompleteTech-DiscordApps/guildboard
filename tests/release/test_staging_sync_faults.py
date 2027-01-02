"""Exercise every pre-promotion filesystem sync failure in private staging."""

import os
from pathlib import Path
import stat
import unittest
from unittest.mock import patch

from scripts.release import stage_candidate as release
import test_stage_candidate


class StageCandidateSyncFaultTests(unittest.TestCase):
    """Reuse the existing synthetic source, bundle and private-root helpers."""

    setUp = test_stage_candidate.StageCandidateTests.setUp
    git = test_stage_candidate.StageCandidateTests.git
    write_source = test_stage_candidate.StageCandidateTests.write_source
    assemble = test_stage_candidate.StageCandidateTests.assemble
    metadata = test_stage_candidate.StageCandidateTests.metadata

    def sync_label(self, descriptor, output):
        info = os.fstat(descriptor)
        target = Path(os.readlink(f"/proc/self/fd/{descriptor}"))
        relative = target.relative_to(output)
        if not relative.parts:
            return None
        stage_name, *parts = relative.parts
        self.assertTrue(stage_name.startswith(".stage-"))
        return ("directory" if stat.S_ISDIR(info.st_mode) else "file", Path(*parts))

    def tree_bytes(self, root):
        return {
            str(path.relative_to(root)): path.read_bytes()
            for path in sorted(root.rglob("*")) if path.is_file()
        }

    def test_each_pre_promotion_sync_failure_cleans_up_and_retries(self):
        old_bundle = self.assemble()
        old_identity = release.stage(self.output, old_bundle)
        metadata = self.metadata()
        metadata["version"] = "0.3.2"
        bundle = self.assemble(metadata)
        identity = release.verify_bundle(bundle)[1]

        # Obtain the sync order from an actual successful staging run. The
        # existing root-directory sync happens after rename and is excluded.
        probe = self.root / "probe"
        probe.mkdir(mode=0o700)
        trace = []
        real_fsync = os.fsync

        def record_sync(descriptor):
            label = self.sync_label(descriptor, probe)
            if label is not None:
                trace.append(label)
            real_fsync(descriptor)

        with patch.object(release.os, "fsync", side_effect=record_sync):
            self.assertEqual(release.stage(probe, bundle), identity)
        self.assertTrue(trace)
        self.assertEqual(trace[-1], ("directory", Path(".")))

        old_path = self.output / old_identity["version"]
        old_bytes = self.tree_bytes(old_path)
        for position, expected_label in enumerate(trace, 1):
            with self.subTest(position=position, sync=expected_label):
                output = self.root / f"fault-{position}"
                output.mkdir(mode=0o700)
                self.assertEqual(release.stage(output, old_bundle), old_identity)
                candidate = output / identity["version"]
                calls = []

                def fail_once(descriptor):
                    label = self.sync_label(descriptor, output)
                    if label is None:
                        real_fsync(descriptor)
                        return
                    calls.append(label)
                    if len(calls) == position:
                        raise OSError("injected staging sync failure")
                    real_fsync(descriptor)

                with patch.object(release.os, "fsync", side_effect=fail_once):
                    with self.assertRaisesRegex(OSError, "injected staging sync failure"):
                        release.stage(output, bundle)

                self.assertEqual(calls, trace[:position])
                self.assertFalse(candidate.exists())
                self.assertEqual(self.tree_bytes(output / old_identity["version"]), old_bytes)
                self.assertEqual({path.name for path in output.iterdir()}, {old_identity["version"]})

                self.assertEqual(release.stage(output, bundle), identity)
                promoted_bytes = self.tree_bytes(candidate)
                self.assertTrue(promoted_bytes)
                with patch.object(release.os, "rename") as rename:
                    self.assertEqual(release.stage(output, bundle), identity)
                    rename.assert_not_called()
                self.assertEqual(self.tree_bytes(candidate), promoted_bytes)


if __name__ == "__main__":
    unittest.main()
