"""Keep the T12 fixture handoff examples tied to runnable local evidence."""
import re
import shlex
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
GUIDE = ROOT / "docs/verification/t12-fixture-handoff.md"


class FixtureHandoffTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = GUIDE.read_text(encoding="utf-8")

    def test_precise_local_links_resolve(self):
        links = re.findall(r"\[[^]]+\]\(([^)#]+)(?:#[^)]+)?\)", self.text)
        self.assertGreaterEqual(len(links), 5)
        for link in links:
            with self.subTest(link=link):
                self.assertFalse(link.startswith(("http:", "https:")))
                target = (GUIDE.parent / link).resolve()
                self.assertTrue(target.is_relative_to(ROOT))
                self.assertTrue(target.is_file(), link)

    def test_example_commands_are_existing_offline_test_commands(self):
        blocks = re.findall(r"```sh\n(.*?)\n```", self.text, flags=re.S)
        self.assertGreaterEqual(len(blocks), 2)
        commands = [line for block in blocks for line in block.splitlines() if line.strip()]
        self.assertGreaterEqual(len(commands), 3)
        for command in commands:
            with self.subTest(command=command):
                argv = shlex.split(command)
                self.assertEqual(argv[:3], ["python3", "-B", "-m"])
                self.assertEqual(argv[3:5], ["unittest", "discover"])
                self.assertEqual(argv[5:7], ["-s", "tests/verification"])
                self.assertEqual(argv[7], "-p")
                self.assertTrue((ROOT / "tests/verification" / argv[8]).is_file())
                self.assertEqual(argv[9:], ["-v"])

    def test_handoff_covers_reproducibility_and_evidence_boundaries(self):
        for phrase in (
            "seed `42`", "FakeDiscord", "inject a denial", "PrerequisiteUnavailable",
            "unrelated sentinel", "cleanup", "interrupted", "blocked",
            "fixture-only", "integration", "storage", "do not start a database",
            "../workstreams/T12.md", "t12-harness.md",
            "t12-delivery-fixture.md", "t12-sql-fixture.md",
        ):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase.lower(), self.text.lower())


if __name__ == "__main__":
    unittest.main()
