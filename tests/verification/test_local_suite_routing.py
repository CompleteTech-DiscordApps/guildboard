"""Keep the offline suite-routing guide tied to real repository entry points."""

import json
from pathlib import Path
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[2]
GUIDE = ROOT / "docs/verification/local-suite-routing.md"


def manifest_has_script(manifest_path: Path, script_name: str) -> bool:
    """Return whether a package manifest owns the named npm script."""
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    return script_name in manifest.get("scripts", {})


class LocalSuiteRoutingTests(unittest.TestCase):
    def test_guide_references_representative_suite_sources(self):
        guide = GUIDE.read_text(encoding="utf-8")
        paths = (
            "packages/auth/test/decision.test.ts",
            "packages/contracts/test/core.test.mjs",
            "database/test/migrations.test.ts",
            "research-fixtures/canvas/clipboard-probe.test.mjs",
            "research-fixtures/t7-shell/shell.test.mjs",
            "tests/verification/test_t12_sql_fixture.py",
        )
        for relative in paths:
            with self.subTest(path=relative):
                self.assertTrue((ROOT / relative).is_file(), relative)
                self.assertIn(relative, guide)

    def test_named_scripts_exist_in_their_own_manifests(self):
        expected_commands = (
            ("package.json", "test", "npm test"),
            ("package.json", "test:engineering", "npm run test:engineering"),
            ("packages/auth/package.json", "test", "npm run test --workspace @guildboard/auth"),
            ("packages/contracts/package.json", "test", "npm run test --workspace @guildboard/contracts"),
            ("database/package.json", "test", "npm --prefix database test"),
            ("database/package.json", "test:engine", "npm --prefix database run test:engine"),
            ("research-fixtures/canvas/package.json", "test", "npm --prefix research-fixtures/canvas test"),
        )
        guide = GUIDE.read_text(encoding="utf-8")
        for relative, script_name, command in expected_commands:
            manifest_path = ROOT / relative
            with self.subTest(manifest=relative, script=script_name):
                self.assertTrue(manifest_has_script(manifest_path, script_name))
                self.assertIn(command, guide)

    def test_renamed_script_is_rejected(self):
        manifest = json.loads((ROOT / "packages/auth/package.json").read_text(encoding="utf-8"))
        original_scripts = manifest["scripts"]
        renamed_scripts = {key: value for key, value in original_scripts.items() if key != "test"}
        renamed_scripts["test:renamed"] = original_scripts["test"]
        self.assertNotIn("test", renamed_scripts)
        self.assertIn("test:renamed", renamed_scripts)
        manifest["scripts"] = renamed_scripts
        with tempfile.TemporaryDirectory() as temporary_directory:
            renamed_path = Path(temporary_directory) / "package.json"
            renamed_path.write_text(json.dumps(manifest), encoding="utf-8")
            self.assertFalse(manifest_has_script(renamed_path, "test"))
            self.assertTrue(manifest_has_script(renamed_path, "test:renamed"))


if __name__ == "__main__":
    unittest.main()
