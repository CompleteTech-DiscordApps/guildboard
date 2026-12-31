"""Offline documentary checks for the provisional lockdown reopening exercise."""

from pathlib import Path
import re
import tempfile
import unittest
from urllib.parse import unquote


ROOT = Path(__file__).resolve().parents[2]
DOC = ROOT / "docs/verification/t13-lockdown-reopening.md"


def local_targets(text, source):
    """Return unresolved local Markdown targets without accessing the network."""
    broken = []
    for target in re.findall(r"\]\(([^)]+)\)", text):
        if "://" in target or target.startswith("mailto:"):
            continue
        path, _, fragment = target.partition("#")
        destination = (source.parent / unquote(path)).resolve() if path else source
        if not destination.is_file():
            broken.append(target)
            continue
        if fragment:
            content = destination.read_text(encoding="utf-8")
            explicit = set(re.findall(r'<a\s+id="([^"]+)"', content))
            headings = set()
            for heading in re.findall(r"^#{1,6}\s+(.+?)\s*#*\s*$", content, re.M):
                slug = re.sub(r"[^\w\- ]", "", heading.lower()).replace(" ", "-")
                headings.add(slug)
            if unquote(fragment) not in explicit | headings:
                broken.append(target)
    return broken


def table_rows(text):
    return [
        [cell.strip() for cell in line.strip().strip("|").split("|")]
        for line in text.splitlines()
        if line.startswith("|") and not re.match(r"^\|[\s:|-]+\|$", line)
    ]


class LockdownReopeningExerciseTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = DOC.read_text(encoding="utf-8")

    def test_sequence_covers_required_scenarios_and_distinctions(self):
        normalized = " ".join(self.text.split()).casefold()
        for phrase in (
            "one moderator, Mira, and two participants, Ana and Bo",
            "Confirmed lock on Board A",
            "Unlock with no confirmed outcome",
            "Verified reopening and fresh checks",
            "Bo's access changed while the board was locked",
            "Board B is deliberately left outside it",
            "can still read Board A but no longer has",
            "That indication is stale information; it is not authorization",
            "A successful read check only permits reading",
            "fresh permission decision",
        ):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase.casefold(), normalized)

    def test_each_decision_row_states_an_allowed_next_step(self):
        rows = table_rows(self.text.split("## Decision table", 1)[1].split("\n## ", 1)[0])
        decisions = {
            row[0]: row[2]
            for row in rows
            if len(row) == 3 and row[0] != "State established"
        }
        expected = {
            "Board A lockdown confirmed on",
            "Lift outcome unconfirmed",
            "Board A lockdown confirmed off",
            "Bo can read A but cannot edit A",
            "Ana's fresh check permits read and edit, and current mode permits editing",
            "Any required check is denied, stale, or unavailable",
            "Board B",
        }
        self.assertEqual(set(decisions), expected)
        self.assertTrue(all(value.strip() for value in decisions.values()))
        self.assertIn("do not create a fresh lift action", decisions["Lift outcome unconfirmed"])
        self.assertIn("Freshly check each participant", decisions["Board A lockdown confirmed off"])
        self.assertIn("Do not draw", decisions["Bo can read A but cannot edit A"])
        self.assertIn("Take no action on B", decisions["Board B"])

    def test_guide_and_authority_links_resolve_to_local_anchors(self):
        self.assertIn("../board-user-guide.md#lock-and-modes", self.text)
        self.assertIn("../adr/0110-roles-permissions-onboarding.md#d6-restrictions-and-lockdown", self.text)
        self.assertEqual(local_targets(self.text, DOC), [])

    def test_local_anchor_checker_rejects_missing_file_and_anchor_fixture(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / "exercise.md"
            guide = root / "guide.md"
            source.write_text("", encoding="utf-8")
            guide.write_text("<a id=\"known\"></a>\n", encoding="utf-8")
            fixture = "[good](guide.md#known) [bad](guide.md#missing) [gone](absent.md)"
            self.assertEqual(
                local_targets(fixture, source),
                ["guide.md#missing", "absent.md"],
            )

    def test_mode_and_runtime_behavior_stay_unresolved(self):
        section = self.text.split("## Unresolved behavior and evidence", 1)[1]
        self.assertIn("T6 mode behavior remains unresolved", section)
        self.assertIn("Product verification: pending", self.text)
        self.assertIn("no Discord", section)
        self.assertNotRegex(self.text, r"(?i)\b(click|press|tap)\s+['\"][^'\"]+['\"]")


if __name__ == "__main__":
    unittest.main()
