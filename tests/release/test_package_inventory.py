"""Synthetic candidate inventory checks."""
import json
import sys
import unittest
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

from scripts.release import package_inventory
from scripts.release import stage_candidate as release


class PackageInventoryTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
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
                       "apps/api/dist/nested/empty": b"", "engineering-build/activity/shared.dat": b"12345",
                       "engineering-build/activity/index.html": b"html"}
        self.write({**self.inputs, **self.outputs})
        self.git("add", ".")
        self.git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
                 "-c", "commit.gpgsign=false", "commit", "-qm", "Fixture")
        self.revision = self.git("rev-parse", "HEAD").strip()
        self.build = {"format": 1, "rootVersion": "0.0.0", "versions": {"@guildboard/api": "0.0.0"},
                      "inputs": {p: release.digest(d) for p, d in self.inputs.items()},
                      "outputs": {p: release.digest(d) for p, d in self.outputs.items()}}
        self.write({release.BUILD: release.canonical(self.build)})

    def git(self, *args):
        return subprocess.run(["git", "-C", str(self.source), *args], check=True,
                              capture_output=True, text=True).stdout

    def write(self, files):
        for name, data in files.items():
            target = self.source / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)

    def stage(self):
        metadata = {"schemaVersion": release.SCHEMA, "version": "0.3.1-rc.1+local", "gate": release.G1,
                    "evidence": [{"id": "fixture", "issue": "GB-T12.MVP1", "revision": self.revision,
                                  "date": "2026-11-17", "environment": "synthetic fixture",
                                  "level": "real-discord", "result": "pass", "ref": "evidence/example.json"}]}
        bundle = release.assemble(self.source, release.canonical(metadata), b"# Notes\n")
        identity = release.stage(self.output, bundle)
        self.version = identity["version"]
        return bundle

    def test_groups(self):
        bundle = self.stage()
        report = package_inventory.inventory(self.output, self.version)
        self.assertEqual(report["version"], self.version)
        self.assertEqual(report["revision"], self.revision)
        expected = {}
        for path, data in bundle.items():
            if path in release.ENVELOPES:
                continue
            top = path.split("/", 1)[0]
            group = expected.setdefault(top, {"files": 0, "bytes": 0})
            group["files"] += 1
            group["bytes"] += len(data)
        self.assertEqual(report["groups"], expected)
        self.assertEqual(report["groups"]["apps"]["files"], 2)
        self.assertEqual(report["groups"]["engineering-build"]["files"], 4)
        self.assertEqual(report["groups"]["scripts"]["files"], 3)
        self.assertEqual(report["groups"]["package.json"]["files"], 1)
        self.assertEqual(report["payload"], {
            "files": sum(group["files"] for group in expected.values()),
            "bytes": sum(group["bytes"] for group in expected.values()),
        })
        self.assertEqual(report, package_inventory.inventory(self.output, self.version))

    def test_corrupted_metadata_is_rejected(self):
        self.stage()
        path = self.output / self.version / release.MANIFEST
        metadata = json.loads(path.read_bytes())
        metadata["version"] = "0.3.2"
        path.write_bytes(release.canonical(metadata))
        with self.assertRaises(release.Invalid):
            package_inventory.inventory(self.output, self.version)

    def test_missing_payload_member_is_rejected(self):
        self.stage()
        (self.output / self.version / "apps/api/dist/shared.dat").unlink()
        with self.assertRaises(release.Invalid):
            package_inventory.inventory(self.output, self.version)

    def test_cli_reports_candidate_identity_without_file_contents(self):
        self.stage()
        result = subprocess.run(
            [sys.executable, str(Path(package_inventory.__file__).absolute()),
             "--output", str(self.output), "--version", self.version],
            check=True, capture_output=True, text=True,
        )
        report = json.loads(result.stdout)
        self.assertEqual(report["outcome"], "VERIFIED")
        self.assertEqual(report["version"], self.version)
        self.assertEqual(report["revision"], self.revision)
        self.assertNotIn("12345", result.stdout)
        self.assertNotIn("# Notes", result.stdout)


if __name__ == "__main__":
    unittest.main()
