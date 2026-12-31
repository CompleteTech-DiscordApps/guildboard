from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[2]
GUIDE = ROOT / "docs/verification/guide-shared-device.md"


class SharedDeviceGuideTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = GUIDE.read_text(encoding="utf-8")

    def test_covers_four_requested_scenarios(self):
        for heading in (
            "Card A — Leave with an unconfirmed save",
            "Card B — A stale preview appears on return",
            "Card C — Reconnect as a different identity",
            "Card D — Organizer helps without the earlier board",
        ):
            with self.subTest(heading=heading):
                self.assertIn(heading, self.text)

    def test_separates_intended_safeguards_from_demonstrated_behavior(self):
        self.assertIn("Intended safeguard:", self.text)
        self.assertIn("Demonstrated here:", self.text)
        self.assertRegex(self.text, r"claim is planned and has no evidence")
        self.assertRegex(self.text, r"board runtime claim is unresolved")

    def test_includes_safe_stops_and_private_reporting(self):
        self.assertIn("## Stop points and private reporting", self.text)
        self.assertIn("security policy", self.text)
        self.assertIn("Stop before opening or changing a board", self.text)
        self.assertIn("Do not investigate by copying, exporting, sharing", self.text)

    def test_includes_redacted_observation_sheet(self):
        self.assertIn("## Redacted observation sheet", self.text)
        for field in ("Candidate revision and date", "Save result", "Private report reference"):
            with self.subTest(field=field):
                self.assertIn(field, self.text)

    def test_relative_markdown_references_resolve(self):
        references = re.findall(r"\[[^\]]+\]\(([^)]+)\)", self.text)
        local = [ref for ref in references if not ref.startswith(("https://", "http://", "#"))]
        for reference in local:
            target = (GUIDE.parent / reference.split("#", 1)[0]).resolve()
            with self.subTest(reference=reference):
                self.assertTrue(target.is_file(), f"missing local reference: {reference}")
                if "#" in reference:
                    anchor = reference.split("#", 1)[1]
                    target_text = target.read_text(encoding="utf-8")
                    self.assertIn(f"id=\"{anchor}\"", target_text)


if __name__ == "__main__":
    unittest.main()
