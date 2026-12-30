"""Synthetic byte comparisons of verified staged candidates."""

import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest

from scripts.release import payload_delta
from scripts.release import stage_candidate as release


class PayloadDeltaTests(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.source = self.root / "source"
        self.source.mkdir()
        self.output = self.root / "private"
        self.output.mkdir(mode=0o700)
        self.git("init", "-q")
        self.inputs = {
            "package.json": b'{"version":"0.0.0"}\n',
            "package-lock.json": b'{"lockfileVersion":3}\n',
            "tsconfig.base.json": b'{"compilerOptions":{}}\n',
            "scripts/engineering/boundaries.mjs": b"// boundary\n",
            "scripts/engineering/typecheck.mjs": b"// typecheck\n",
            release.BUILD_SCRIPT: b"// build\n",
            "apps/api/package.json": b'{"name":"@guildboard/api","version":"0.0.0"}\n',
            "apps/api/src/index.ts": b"export const marker = true;\n",
        }
        self.outputs = {"apps/api/dist/shared.dat": b"abc",
                        "apps/api/dist/nested/empty": b"",
                        "engineering-build/activity/index.html": b"html"}
        self.write({**self.inputs, **self.outputs})
        self.git("add", ".")
        self.git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
                 "-c", "commit.gpgsign=false", "commit", "-qm", "Fixture")
        self.revision = self.git("rev-parse", "HEAD").strip()
        self.build = {
            "format": 1,
            "rootVersion": "0.0.0",
            "versions": {"@guildboard/api": "0.0.0"},
            "inputs": {path: release.digest(data) for path, data in self.inputs.items()},
            "outputs": {path: release.digest(data) for path, data in self.outputs.items()},
        }
        self.write({release.BUILD: release.canonical(self.build)})

    def git(self, *args):
        return subprocess.run(["git", "-C", str(self.source), *args], check=True,
                              capture_output=True, text=True).stdout

    def write(self, files):
        for name, data in files.items():
            target = self.source / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)

    def stage(self, version, outputs=None):
        if outputs is not None:
            for path in self.outputs:
                (self.source / path).unlink(missing_ok=True)
            self.outputs = dict(outputs)
            self.write(outputs)
        self.build["outputs"] = {path: release.digest(data) for path, data in self.outputs.items()}
        self.write({release.BUILD: release.canonical(self.build)})
        metadata = {
            "schemaVersion": release.SCHEMA,
            "version": version,
            "gate": release.G1,
            "evidence": [{"id": "fixture", "issue": "GB-T12.MVP1",
                          "revision": self.revision, "date": "2026-11-17",
                          "environment": "synthetic fixture", "level": "synthetic",
                          "result": "pass", "ref": "evidence/example.json"}],
        }
        bundle = release.assemble(self.source, release.canonical(metadata), b"# Notes\n")
        release.stage(self.output, bundle)
        return bundle

    def test_sorted_additions_removals_changes_and_reconciled_byte_totals(self):
        first = self.stage("0.3.1-rc.1+first")
        second_outputs = {
            "apps/api/dist/shared.dat": b"xyz",  # same-size bytes are still a change
            "apps/api/dist/new.dat": b"added",
            "engineering-build/activity/index.html": b"html!",
        }
        second = self.stage("0.3.1-rc.1+second", second_outputs)
        report = payload_delta.compare(self.output, "0.3.1-rc.1+first", "0.3.1-rc.1+second")
        first_payload = {path: data for path, data in first.items() if path not in release.ENVELOPES}
        second_payload = {path: data for path, data in second.items() if path not in release.ENVELOPES}
        self.assertEqual(report["additions"], ["apps/api/dist/new.dat"])
        self.assertEqual(report["removals"], ["apps/api/dist/nested/empty"])
        self.assertEqual(report["changes"], ["apps/api/dist/shared.dat",
                                               "build-provenance.json",
                                               "engineering-build/activity/index.html",
                                               "engineering-build/manifest.json"])
        self.assertEqual(report["unchanged"]["files"],
                         len(first_payload.keys() & second_payload.keys()) - len(report["changes"]))
        self.assertEqual(report["before"]["bytes"], sum(map(len, first_payload.values())))
        self.assertEqual(report["after"]["bytes"], sum(map(len, second_payload.values())))
        totals = report["byteTotals"]
        self.assertEqual(report["before"]["bytes"], totals["removed"] + totals["changedBefore"]
                         + report["unchanged"]["bytes"])
        self.assertEqual(report["after"]["bytes"], totals["added"] + totals["changedAfter"]
                         + report["unchanged"]["bytes"])

    def test_compensated_size_changes_are_reported_by_path_not_rename_guess(self):
        required = {"engineering-build/activity/index.html": b"html",
                    "apps/api/dist/shared.dat": b"abc"}
        first = self.stage("0.3.2+first", {**required, "apps/api/dist/old-name": b"abcd",
                                           "apps/api/dist/stable": b"same",
                                           "apps/api/dist/grow": b"xx",
                                           "apps/api/dist/shrink": b"zzzz"})
        second = self.stage("0.3.2+second", {**required, "apps/api/dist/new-name": b"abcd",
                                              "apps/api/dist/stable": b"same",
                                              "apps/api/dist/grow": b"yyyy",
                                              "apps/api/dist/shrink": b"zz"})
        report = payload_delta.compare(self.output, "0.3.2+first", "0.3.2+second")
        self.assertEqual(report["additions"], ["apps/api/dist/new-name"])
        self.assertEqual(report["removals"], ["apps/api/dist/old-name"])
        self.assertEqual(report["changes"], ["apps/api/dist/grow", "apps/api/dist/shrink",
                                               "build-provenance.json",
                                               "engineering-build/manifest.json"])
        self.assertEqual(report["byteTotals"]["changedBefore"],
                         sum(len(first[path]) for path in report["changes"]))
        self.assertEqual(report["byteTotals"]["changedAfter"],
                         sum(len(second[path]) for path in report["changes"]))
        self.assertEqual(report["before"]["bytes"], report["after"]["bytes"])

    def test_identical_payloads_have_only_unchanged_files(self):
        first = self.stage("0.3.3+first")
        self.stage("0.3.3+second")
        report = payload_delta.compare(self.output, "0.3.3+first", "0.3.3+second")
        payload_files = sum(path not in release.ENVELOPES for path in first)
        self.assertEqual(report["additions"], [])
        self.assertEqual(report["removals"], [])
        self.assertEqual(report["changes"], [])
        self.assertEqual(report["unchanged"]["files"], payload_files)

    def test_invalid_second_bundle_emits_no_verified_result(self):
        self.stage("0.3.4+first")
        second = self.stage("0.3.4+second")
        second_index = self.output / "0.3.4+second" / release.INDEX
        second_index.write_bytes(second_index.read_bytes() + b"corrupt")
        with self.assertRaises(release.Invalid):
            payload_delta.compare(self.output, "0.3.4+first", "0.3.4+second")
        result = subprocess.run(
            [sys.executable, str(Path(payload_delta.__file__).absolute()),
             "--output", str(self.output), "--before-version", "0.3.4+first",
             "--after-version", "0.3.4+second"],
            capture_output=True, text=True,
        )
        self.assertEqual(result.returncode, 2)
        report = json.loads(result.stdout)
        self.assertEqual(report["outcome"], "INVALID_CANDIDATE")
        self.assertNotIn("additions", report)

    def test_wrong_requested_versions_are_rejected(self):
        self.stage("0.3.5+first")
        self.stage("0.3.5+second")
        with self.assertRaisesRegex(release.Invalid, "version"):
            payload_delta.compare(self.output, "0.3.5+first", "0.3.5+absent")
        with self.assertRaisesRegex(release.Invalid, "version"):
            payload_delta.compare(self.output, "not-a-version", "0.3.5+second")

    def test_cli_emits_sorted_metadata_without_payload_contents(self):
        self.stage("0.3.6+first")
        self.stage("0.3.6+second")
        result = subprocess.run(
            [sys.executable, str(Path(payload_delta.__file__).absolute()),
             "--output", str(self.output), "--before-version", "0.3.6+first",
             "--after-version", "0.3.6+second"],
            check=True, capture_output=True, text=True,
        )
        report = json.loads(result.stdout)
        self.assertEqual(report["outcome"], "VERIFIED")
        self.assertNotIn("html", result.stdout)
        self.assertNotIn("abc", result.stdout)


if __name__ == "__main__":
    unittest.main()
