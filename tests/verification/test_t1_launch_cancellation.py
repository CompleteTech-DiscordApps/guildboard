import re
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
WORKSHEET = ROOT / "docs/verification/t1-launch-cancellation.md"
GUIDE = ROOT / "docs/discord-developer-guide.md"


class T1LaunchCancellationWorksheetTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = WORKSHEET.read_text(encoding="utf-8")
        cls.guide = GUIDE.read_text(encoding="utf-8")

    def test_local_references_and_stable_guide_anchors_exist(self):
        refs = re.findall(r"\]\((\.\./[^)#]+)(?:#[^)]+)?\)", self.text)
        self.assertGreaterEqual(len(refs), 3)
        for ref in refs:
            with self.subTest(reference=ref):
                self.assertTrue((WORKSHEET.parent / ref).is_file(), ref)
        self.assertIn('<a id="discord-sdk-lifecycle"></a>', self.guide)
        self.assertIn('<a id="discord-verification-handoff"></a>', self.guide)
        self.assertIn("@discord/embedded-app-sdk` **2.5.0**", self.guide)
        self.assertIn("t1-sdk-evidence.json", self.guide)

    def test_all_required_checkpoints_have_separate_evidence_fields(self):
        required = {
            "launch-success-control",
            "cancel-before-sdk-ready",
            "refuse-during-authorization",
            "backend-response-lost",
            "close-before-board-navigation",
        }
        present = set(re.findall(r"\| `([a-z][a-z0-9-]+)` \|", self.text))
        self.assertTrue(required <= present, sorted(required - present))
        header = next(line for line in self.text.splitlines()
                      if line.startswith("| Stable checkpoint |"))
        self.assertIn("| Mock evidence |", header)
        self.assertIn("| Platform evidence |", header)

    def test_runtime_and_platform_status_stays_unresolved(self):
        self.assertIn("remains unresolved", self.text)
        self.assertIn("Not collected.", self.text)
        self.assertIn("not browser or platform", self.text)
        self.assertNotRegex(self.text, r"\b(?:fix|close|resolve)s? #(?:395|428)\b")


if __name__ == "__main__":
    unittest.main()
