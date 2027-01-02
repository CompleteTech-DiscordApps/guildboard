import json
import re
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
DOC = ROOT / "docs/verification/canvas-research-handoff.md"
FIXTURE = ROOT / "research-fixtures/canvas"


def expected_probe_entries(files):
    """Return browser/standalone probe entry points, tolerating temp mutations."""
    names = {Path(name).name for name in files}
    known = {
        "probe.mjs", "network-probe.mjs", "hydration-probe.mjs",
        "keyboard-undo-probe.mjs", "viewer-input-probe.mjs",
        "text-creation-probe.mjs", "compound-probe.mjs", "asset-probe.mjs",
        "clipboard-probe.mjs", "context-menu-probe.mjs", "viewer-escape.mjs",
        "context-menu-observations.mjs", "context-menu-collection.mjs",
        "canvas-snapshot-ownership.mjs", "fixture-runtime.mjs",
    }
    return names & known


def local_links(markdown):
    return [target for target in re.findall(r"\]\(([^)#]+)(?:#[^)]*)?\)", markdown)
            if not target.startswith(("https://", "http://", "mailto:"))]


class CanvasResearchHandoffTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.markdown = DOC.read_text()
        cls.package = json.loads((FIXTURE / "package.json").read_text())
        cls.lock = json.loads((FIXTURE / "package-lock.json").read_text())

    def test_local_references_resolve(self):
        for target in local_links(self.markdown):
            self.assertTrue((DOC.parent / target).resolve().exists(), target)

    def test_documented_package_scripts_are_current(self):
        scripts = self.package["scripts"]
        self.assertEqual(scripts["test"], "node --test *.test.mjs")
        self.assertIn("`node --test *.test.mjs`", self.markdown)
        for script in re.findall(r"npm run ([\w:-]+)", self.markdown):
            self.assertIn(script, scripts, script)

    def test_fixture_and_adr_react_versions_are_distinguished(self):
        direct = self.package["dependencies"]
        self.assertEqual(direct["react"], "18.3.1")
        self.assertEqual(direct["react-dom"], "18.3.1")
        locked = self.lock["packages"][""]
        self.assertEqual(locked["dependencies"]["react"], direct["react"])
        self.assertEqual(locked["dependencies"]["react-dom"], direct["react-dom"])
        adr = (ROOT / "docs/adr/0004-editor-and-database-selection.md").read_text()
        self.assertIn("React 19.1.0/TypeScript 5.9.3 Activity", adr)
        self.assertIn("React/ReactDOM 18.3.1", self.markdown)
        self.assertIn("React/ReactDOM 19.1.0", self.markdown)

    def test_every_existing_probe_entry_is_documented(self):
        entries = expected_probe_entries(p.name for p in FIXTURE.glob("*.mjs"))
        for name in entries:
            self.assertIn(f"`{name}`", self.markdown, name)

    def test_renamed_or_removed_probe_is_detected_with_temporary_inputs(self):
        original = {"probe.mjs", "network-probe.mjs", "asset-probe.mjs"}
        renamed = {"probe.mjs", "network-probe.mjs", "asset-diagnostic.mjs"}
        removed = {"probe.mjs", "network-probe.mjs"}
        self.assertEqual(expected_probe_entries(original) - expected_probe_entries(renamed),
                         {"asset-probe.mjs"})
        self.assertEqual(expected_probe_entries(original) - expected_probe_entries(removed),
                         {"asset-probe.mjs"})
        # The handoff still names the old entry, so a rename/removal is a stale map.
        self.assertIn("`asset-probe.mjs`", self.markdown)

    def test_critical_boundaries_are_explicit(self):
        normalized = " ".join(self.markdown.split())
        for phrase in ("does not run the browser probe chain", "host/user clipboard",
                       "Editor adoption", "hosted reruns", "final T3 verification"):
            self.assertIn(phrase, normalized)


if __name__ == "__main__":
    unittest.main()
