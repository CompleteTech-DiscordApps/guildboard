"""Exercise engineering selection against real commit graphs."""
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SCRIPT = Path(__file__).resolve().parents[2] / "scripts/verification/engineering_scope.py"


class EngineeringScope(unittest.TestCase):
    def git(self, *args):
        return subprocess.check_output(["git", *args], cwd=self.root, text=True).strip()

    def commit(self, *paths):
        for name in paths:
            file = self.root / name
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_text("changed")
        self.git("add", "-A")
        self.git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
                 "commit", "-qm", "fixture")
        return self.git("rev-parse", "HEAD")

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.git("init", "-q")
        self.base = self.commit("apps/api/src/index.ts")

    def decision(self, head):
        return subprocess.check_output(
            [sys.executable, "-I", SCRIPT, self.base, head], cwd=self.root, text=True).strip()

    def test_only_unrelated_documents_since_branch_point(self):
        head = self.commit("README.md", "planning/RISKS.md")
        self.git("checkout", "--quiet", "--detach", self.base)
        self.base = self.commit("package-lock.json")
        self.assertEqual(self.decision(head), "skip=true")

    def test_rename_out_of_code_is_still_code(self):
        self.git("mv", "apps/api/src/index.ts", "README.md")
        self.assertEqual(self.decision(self.commit()), "skip=false")

    def test_empty_missing_and_ambiguous_inputs_run(self):
        for head in (self.base, "0" * 40, "", "--help"):
            self.assertEqual(self.decision(head), "skip=false")

    def test_mixed_changes_run(self):
        for name in (".github/workflows/engineering.yml", "package-lock.json",
                     "tsconfig.base.json", "tests/support/helper.mjs", "docs/development.md",
                     "CHANGELOG.md", "unknown", "README.md\nplanning/RISKS.md"):
            with self.subTest(name=name):
                self.git("reset", "--hard", self.base)
                self.assertEqual(self.decision(self.commit("README.md", name)), "skip=false")
