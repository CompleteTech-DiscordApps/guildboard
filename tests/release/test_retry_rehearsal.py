"""Local command rehearsal for retry identity and SemVer precedence."""

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from scripts.release import compare_versions, stage_candidate


ROOT = Path(__file__).resolve().parents[2]


class RetryRehearsalTests(unittest.TestCase):
    def compare(self, current, candidate):
        return subprocess.run(
            [sys.executable, "scripts/release/compare_versions.py", current, candidate],
            cwd=ROOT, capture_output=True, text=True, check=False,
        )

    def test_version_command_separates_exact_build_and_newer_candidates(self):
        cases = [
            ("0.4.0-rc.1", "0.4.0-rc.1", "identical version string"),
            ("0.4.0-rc.1+build.1", "0.4.0-rc.1+build.2",
             "different strings of equal precedence"),
            ("0.4.0-rc.1", "0.4.0-rc.2", "genuine increase"),
        ]
        for current, candidate, expected in cases:
            with self.subTest(current=current, candidate=candidate):
                result = self.compare(current, candidate)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertEqual(result.stdout.strip(), expected)
                self.assertEqual(compare_versions.classify(current, candidate), expected)

    def test_read_only_version_comparison_preserves_temporary_git_inventory(self):
        with tempfile.TemporaryDirectory() as temporary:
            checkout = Path(temporary)
            subprocess.run(["git", "init", "-q", str(checkout)], check=True)
            note = checkout / "notes.md"
            note.write_bytes(b"Synthetic rehearsal notes\n")
            subprocess.run(["git", "-C", str(checkout), "add", "notes.md"], check=True)
            subprocess.run([
                "git", "-C", str(checkout), "-c", "user.name=Fixture",
                "-c", "user.email=fixture@example.invalid", "commit", "-qm", "fixture",
            ], check=True)

            def inventory():
                return {
                    path.relative_to(checkout).as_posix(): path.read_bytes()
                    for path in checkout.rglob("*") if path.is_file() and ".git" not in path.parts
                }

            before = inventory()
            result = self.compare("0.4.0-rc.1", "0.4.0-rc.1+build.9")
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(result.stdout.strip(), "different strings of equal precedence")
            self.assertEqual(inventory(), before)

    def test_stage_retry_and_rejected_changed_notes_preserve_staged_bytes(self):
        # The staging contract is exercised through the same functions used by
        # stage_candidate.py; this compact test isolates the byte inventory
        # guarantee from authority dry-run policy, which remains a manual gate.
        from test_stage_candidate import StageCandidateTests

        fixture = StageCandidateTests()
        fixture.setUp()
        try:
            metadata = fixture.root / "metadata.json"
            metadata.write_bytes(stage_candidate.canonical(fixture.metadata()))
            body = fixture.root / "notes-body.md"
            body.write_bytes(b"# Local draft\n\nKnown limitations.\n")
            script = Path(stage_candidate.__file__).absolute()

            def stage_cli():
                return subprocess.run(
                    [sys.executable, str(script), "stage", "--source", str(fixture.checkout),
                     "--output", str(fixture.output), "--metadata", str(metadata),
                     "--notes-body", str(body)],
                    capture_output=True, text=True, check=False,
                )

            first = stage_cli()
            self.assertEqual(first.returncode, 0, first.stderr)
            identity = json.loads(first.stdout)["identity"]
            candidate = fixture.output / identity["version"]

            def inventory():
                return {
                    path.relative_to(candidate).as_posix(): path.read_bytes()
                    for path in candidate.rglob("*") if path.is_file()
                }

            before = inventory()
            retry = stage_cli()
            self.assertEqual(retry.returncode, 0, retry.stderr)
            self.assertEqual(json.loads(retry.stdout)["identity"], identity)
            body.write_bytes(b"Changed notes at the same version.\n")
            rejected = stage_cli()
            self.assertEqual(rejected.returncode, 2)
            self.assertEqual(json.loads(rejected.stdout)["outcome"], "VERSION_CONFLICT")
            self.assertEqual(inventory(), before)
        finally:
            fixture.doCleanups()


if __name__ == "__main__":
    unittest.main()
