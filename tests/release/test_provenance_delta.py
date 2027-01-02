"""Compare synthetic, privately staged GB-T13.S1 bundles."""

import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

if sys.flags.isolated:
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from scripts.release import provenance_delta
from scripts.release import stage_candidate as release
from tests.release import test_stage_candidate


BEFORE = "0.3.1-rc.1+first"
AFTER = "0.3.1-rc.1+second"
FILES = {
    "config": b"private configuration",
    "lock": b"pinned",
    "build.txt": b"private recipe",
    "dist/app": b"abc",
    "dist/empty": b"",
}
INPUTS = ("config", "lock")


def bundle(version, *, files=FILES, inputs=INPUTS, recipe="build.txt", revision="a" * 40):
    payload = dict(files)
    payload[release.PROVENANCE] = release.canonical({
        "schemaVersion": release.SCHEMA,
        "sourceRevision": revision,
        "inputs": [release.build_record(path, payload) for path in inputs],
        "recipe": release.build_record(recipe, payload),
        "checksumIndex": release.INDEX,
    })
    return enveloped(payload, version, revision)


def enveloped(payload, version, revision):
    index = release.checksum(payload)
    manifest = {
        "schemaVersion": release.SCHEMA, "version": version, "revision": revision,
        "gate": release.G1, "evidence": [], "artifactSha256": release.digest(index),
        "notesRef": release.NOTES, "provenanceRef": release.PROVENANCE,
    }
    notes = release.notes_header(manifest) + b"Private notes\n"
    manifest["notesSha256"] = release.digest(notes)
    return {**payload, release.INDEX: index, release.NOTES: notes,
            release.MANIFEST: release.canonical(manifest)}


class AssembledProvenanceTests(unittest.TestCase):
    def setUp(self):
        self.fixture = test_stage_candidate.StageCandidateTests()
        self.addCleanup(self.fixture.doCleanups)
        self.fixture.setUp()
        self.before = self.stage(BEFORE)

    def stage(self, version):
        metadata = {"schemaVersion": release.SCHEMA, "version": version,
                    "gate": release.G1, "evidence": []}
        self.fixture.write_source({release.BUILD: release.canonical(self.fixture.build)})
        candidate = release.assemble(self.fixture.checkout, release.canonical(metadata), b"Draft\n")
        release.stage(self.fixture.output, candidate)
        return candidate

    def commit_revision(self):
        self.fixture.git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
                         "-c", "commit.gpgsign=false", "commit", "--allow-empty", "-qam", "Next revision")

    def compare_changed_output(self):
        path = "apps/api/dist/index.js"
        changed = b"changed output\n"
        self.fixture.write_source({path: changed})
        self.fixture.build["outputs"][path] = release.digest(changed)
        self.stage(AFTER)
        report = provenance_delta.compare(self.fixture.output, BEFORE, AFTER)
        self.assertEqual(report["inputs"]["changes"], [release.BUILD])
        self.assertEqual(report["outputs"]["changes"], [path])
        return report

    def test_output_change_alone_is_flagged_despite_manifest_digest_change(self):
        report = self.compare_changed_output()
        self.assertEqual(report["classifications"], ["INPUT_DIGEST_CHANGED", "OUTPUTS_CHANGED"])
        self.assertEqual(report["investigate"], ["OUTPUTS_CHANGED_WITH_UNCHANGED_INPUTS_AND_RECIPE"])

    def test_output_change_is_flagged_across_revisions_despite_recipe_header_change(self):
        self.commit_revision()
        report = self.compare_changed_output()
        self.assertEqual(report["classifications"], [
            "SOURCE_REVISION_CHANGED", "RECIPE_DIGEST_CHANGED", "INPUT_DIGEST_CHANGED", "OUTPUTS_CHANGED",
        ])
        self.assertEqual(report["investigate"], ["OUTPUTS_CHANGED_WITH_UNCHANGED_INPUTS_AND_RECIPE"])

    def test_source_change_recorded_only_in_build_manifest_suppresses_warning(self):
        path = "apps/api/src/index.ts"
        changed = b"export const marker = false;\n"
        self.fixture.write_source({path: changed})
        self.fixture.build["inputs"][path] = release.digest(changed)
        self.commit_revision()
        report = self.compare_changed_output()
        self.assertEqual(report["investigate"], [])

    def test_output_addition_requires_matching_versions_and_recipe_instructions(self):
        # Reindex variants to vary each declaration independently of the package files.
        files = {path: data for path, data in self.before.items() if path not in release.ENVELOPES}
        extra = "apps/api/dist/extra.js"
        files[extra] = b"extra"
        build = self.fixture.build
        build["outputs"][extra] = release.digest(files[extra])
        files[release.BUILD] = json.dumps(build, indent=2).encode()
        recipe = files[release.RECIPE]
        wrong_header = recipe.replace(self.fixture.revision.encode(), b"f" * 40)
        new_versions = {**build, "versions": {"@guildboard/api": "0.1.0"}}
        for name, overrides, expected in (
            ("output-only", {}, ["OUTPUTS_CHANGED_WITH_UNCHANGED_INPUTS_AND_RECIPE"]),
            ("root", {release.BUILD: release.canonical({**build, "rootVersion": "0.1.0"})}, []),
            ("package", {release.BUILD: release.canonical(new_versions)}, []),
            ("instructions", {release.RECIPE: recipe + b"npm run check\n"}, []),
            ("wrong-header", {release.RECIPE: wrong_header}, []),
            ("opaque", {release.BUILD: b"other input"}, []),
        ):
            with self.subTest(name=name):
                version = f"0.4.0+{name}"
                candidate = bundle(
                    version, files={**files, **overrides}, inputs=sorted(release.SETTINGS | {release.BUILD}),
                    recipe=release.RECIPE, revision=self.fixture.revision,
                )
                release.stage(self.fixture.output, candidate)
                report = provenance_delta.compare(self.fixture.output, BEFORE, version)
                self.assertEqual(report["outputs"]["additions"], [extra])
                self.assertEqual(report["investigate"], expected)


class ProvenanceDeltaTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name) / "staging"
        self.root.mkdir(mode=0o700)
        release.stage(self.root, bundle(BEFORE))

    def compare(self, **options):
        release.stage(self.root, bundle(AFTER, **options))
        return provenance_delta.compare(self.root, BEFORE, AFTER)

    def cli(self, before=BEFORE, after=AFTER):
        return subprocess.run(
            [sys.executable, "-I", "-B", provenance_delta.__file__, "--output", str(self.root),
             "--before-version", before, "--after-version", after],
            capture_output=True, timeout=10,
        )

    def snapshot(self):
        return {path: (path.stat().st_mtime_ns, path.read_bytes() if path.is_file() else None)
                for path in self.root.rglob("*")}

    def test_empty_difference_and_reordered_inputs_ignore_envelopes_and_provenance_bytes(self):
        same = provenance_delta.compare(self.root, BEFORE, BEFORE)
        report = self.compare(inputs=reversed(INPUTS))
        self.assertEqual(report, {**same, "afterVersion": AFTER})
        self.assertEqual(report["classifications"], ["UNCHANGED"])
        self.assertEqual(report["investigate"], [])
        self.assertEqual(report["roleChanges"], [])
        for group in ("inputs", "outputs"):
            self.assertEqual(report[group], {
                "additions": [], "removals": [], "changes": [],
                "counts": {"before": 2, "after": 2, "added": 0, "removed": 0,
                           "changed": 0, "unchanged": 2},
            })

    def test_source_revision_is_compared_independently(self):
        report = self.compare(revision="b" * 40)
        self.assertEqual(report["sourceRevision"], {"before": "a" * 40, "after": "b" * 40})
        self.assertEqual(report["classifications"], ["SOURCE_REVISION_CHANGED"])
        self.assertEqual(report["investigate"], [])

    def test_recipe_replacement_detects_new_path_for_identical_bytes(self):
        files = dict(FILES)
        files["new/build.txt"] = files.pop("build.txt")
        report = self.compare(files=files, recipe="new/build.txt")
        self.assertEqual(report["recipe"], {
            "before": release.build_record("build.txt", FILES),
            "after": release.build_record("new/build.txt", files),
        })
        self.assertEqual(report["classifications"], ["RECIPE_PATH_CHANGED"])
        self.assertEqual(report["roleChanges"], [])
        self.assertEqual(report["outputs"]["counts"]["unchanged"], 2)

    def test_new_recipe_digest_and_output_do_not_trigger_investigation(self):
        report = self.compare(files={**FILES, "build.txt": b"new recipe", "dist/app": b"xyz"})
        self.assertEqual(report["classifications"], ["RECIPE_DIGEST_CHANGED", "OUTPUTS_CHANGED"])
        self.assertEqual(report["investigate"], [])

    def test_input_digest_change_suppresses_the_unchanged_inputs_warning(self):
        report = self.compare(files={**FILES, "lock": b"second", "dist/app": b"xyz"})
        self.assertEqual(report["classifications"], ["INPUT_DIGEST_CHANGED", "OUTPUTS_CHANGED"])
        self.assertEqual(report["inputs"]["changes"], ["lock"])
        self.assertEqual(report["investigate"], [])

    def test_added_removed_and_changed_inputs_are_counted_separately(self):
        files = {**FILES, "config": b"edited", "z": b"1", "a": b"2", "dist/app": b"xyz"}
        del files["lock"]
        report = self.compare(files=files, inputs=("z", "config", "a"))
        self.assertEqual(report["inputs"], {
            "additions": ["a", "z"], "removals": ["lock"], "changes": ["config"],
            "counts": {"before": 2, "after": 3, "added": 2, "removed": 1,
                       "changed": 1, "unchanged": 0},
        })
        self.assertEqual(report["classifications"], [
            "INPUT_MEMBERSHIP_CHANGED", "INPUT_DIGEST_CHANGED", "OUTPUTS_CHANGED",
        ])
        self.assertEqual(report["investigate"], [])

    def test_role_changes_include_identical_bytes_and_both_sides_of_membership(self):
        report = self.compare(inputs=("lock", "build.txt"), recipe="dist/app")
        self.assertEqual(report["roleChangeCount"], 3)
        self.assertEqual(report["roleChanges"], [
            {"path": "build.txt", "before": "recipe", "after": "input", "digestChanged": False},
            {"path": "config", "before": "input", "after": "output", "digestChanged": False},
            {"path": "dist/app", "before": "output", "after": "recipe", "digestChanged": False},
        ])
        self.assertEqual(report["inputs"]["additions"], ["build.txt"])
        self.assertEqual(report["inputs"]["removals"], ["config"])
        self.assertEqual(report["outputs"]["additions"], ["config"])
        self.assertEqual(report["outputs"]["removals"], ["dist/app"])
        self.assertIn("ROLE_CHANGED", report["classifications"])
        self.assertEqual(report["investigate"], [])

    def test_output_becoming_a_changed_input_is_not_an_unexplained_output_removal(self):
        report = self.compare(files={**FILES, "dist/app": b"xyz"}, inputs=(*INPUTS, "dist/app"))
        self.assertEqual(report["roleChanges"], [
            {"path": "dist/app", "before": "output", "after": "input", "digestChanged": True},
        ])
        self.assertEqual(report["investigate"], [])

    def test_output_changes_with_same_declarations_get_a_stable_read_only_cli_report(self):
        files = {**FILES, "dist/app": b"xyz", "z": b"private output", "a": b"new"}
        del files["dist/empty"]
        release.stage(self.root, bundle(AFTER, files=files, inputs=reversed(INPUTS)))
        original = self.snapshot()
        result = self.cli()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stderr, b"")
        report = json.loads(result.stdout)
        self.assertEqual(result.stdout, release.canonical(report))
        self.assertEqual(self.cli().stdout, result.stdout)
        self.assertEqual(self.snapshot(), original)
        self.assertNotIn(b"private", result.stdout.lower())
        self.assertEqual(report["operation"], "provenance-delta")
        self.assertEqual(report["outcome"], "VERIFIED")
        self.assertEqual((report["beforeVersion"], report["afterVersion"]), (BEFORE, AFTER))
        self.assertEqual(report["classifications"], ["OUTPUTS_CHANGED"])
        self.assertEqual(report["outputs"], {
            "additions": ["a", "z"], "removals": ["dist/empty"], "changes": ["dist/app"],
            "counts": {"before": 2, "after": 3, "added": 2, "removed": 1,
                       "changed": 1, "unchanged": 0},
        })
        self.assertEqual(report["investigate"], ["OUTPUTS_CHANGED_WITH_UNCHANGED_INPUTS_AND_RECIPE"])

    def test_output_removal_also_flagged_when_source_revision_differs(self):
        files = dict(FILES)
        del files["dist/empty"]
        report = self.compare(files=files, revision="c" * 40)
        self.assertEqual(report["outputs"]["removals"], ["dist/empty"])
        self.assertEqual(report["investigate"], ["OUTPUTS_CHANGED_WITH_UNCHANGED_INPUTS_AND_RECIPE"])

    def test_same_size_output_edit_alone_triggers_investigation(self):
        report = self.compare(files={**FILES, "dist/app": b"xyz"})
        self.assertEqual(report["outputs"]["changes"], ["dist/app"])
        self.assertEqual(report["outputs"]["counts"]["unchanged"], 1)
        self.assertEqual(report["investigate"], ["OUTPUTS_CHANGED_WITH_UNCHANGED_INPUTS_AND_RECIPE"])

    def test_reindexed_bundle_with_stale_input_digest_fails_provenance_verification(self):
        second = bundle(AFTER)
        release.stage(self.root, second)
        payload = {**FILES, "lock": b"edited", release.PROVENANCE: second[release.PROVENANCE]}
        for path, data in enveloped(payload, AFTER, "a" * 40).items():
            (self.root / AFTER / path).write_bytes(data)
        result = self.cli()
        self.assertEqual(result.returncode, 2)
        self.assertEqual(json.loads(result.stdout), {
            "schemaVersion": release.SCHEMA, "operation": "provenance-delta",
            "outcome": "INVALID_CANDIDATE", "category": "provenance",
        })

    def test_corrupt_bundle_yields_only_a_safe_failure_in_either_position(self):
        release.stage(self.root, bundle(AFTER))
        for path, category in ((release.NOTES, "notes"), ("dist/app", "checksum")):
            target = self.root / AFTER / path
            data = target.read_bytes()
            target.write_bytes(data + b"corrupt")
            original = self.snapshot()
            for pair in ((BEFORE, AFTER), (AFTER, BEFORE)):
                with self.subTest(path=path, pair=pair):
                    with self.assertRaisesRegex(release.Invalid, category):
                        provenance_delta.compare(self.root, *pair)
                    result = self.cli(*pair)
                    self.assertEqual(result.returncode, 2)
                    self.assertEqual(result.stderr, b"")
                    self.assertEqual(result.stdout, release.canonical({
                        "schemaVersion": release.SCHEMA, "operation": "provenance-delta",
                        "outcome": "INVALID_CANDIDATE", "category": category,
                    }))
                    self.assertEqual(self.snapshot(), original)
            target.write_bytes(data)

    def test_rejects_unavailable_unsafe_or_mismatched_versions(self):
        with self.assertRaisesRegex(release.Invalid, "version"):
            provenance_delta.compare(self.root, BEFORE, AFTER)
        with patch.object(release, "read_bundle") as read:
            with self.assertRaisesRegex(release.Invalid, "version"):
                provenance_delta.compare(self.root, BEFORE, "../other")
            read.assert_not_called()
        release.stage(self.root, bundle(AFTER))
        (self.root / AFTER).rename(self.root / "0.4.0")
        with self.assertRaisesRegex(release.Invalid, "version"):
            provenance_delta.compare(self.root, BEFORE, "0.4.0")

    def test_requires_private_staging_root_and_candidates(self):
        release.stage(self.root, bundle(AFTER))
        for directory in (self.root, self.root / BEFORE, self.root / AFTER):
            with self.subTest(directory=directory.name):
                directory.chmod(0o750)
                try:
                    with self.assertRaisesRegex(release.Invalid, "private-root"):
                        provenance_delta.compare(self.root, BEFORE, AFTER)
                finally:
                    directory.chmod(0o700)

    def test_both_reads_use_the_original_directory_if_the_root_is_renamed(self):
        release.stage(self.root, bundle(AFTER))
        read = release.read_bundle

        def read_and_move(root, version):
            data = read(root, version)
            if version == BEFORE:
                self.root.rename(self.root.with_name("moved"))
            return data

        with patch.object(release, "read_bundle", read_and_move):
            report = provenance_delta.compare(self.root, BEFORE, AFTER)
        self.assertEqual(report["classifications"], ["UNCHANGED"])

    def test_unavailable_staging_root_gives_no_filesystem_details(self):
        self.root.rename(self.root.with_name("moved"))
        result = self.cli()
        self.assertEqual(result.returncode, 2)
        self.assertEqual(result.stderr, b"")
        self.assertEqual(json.loads(result.stdout), {
            "schemaVersion": release.SCHEMA, "operation": "provenance-delta",
            "outcome": "INPUT_UNAVAILABLE",
        })


if __name__ == "__main__":
    unittest.main()
