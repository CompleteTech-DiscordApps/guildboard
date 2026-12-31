"""Offline wording and link checks for the fictional clipboard rehearsal."""
from pathlib import Path
import re
import unittest
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[2]
DOCUMENT = ROOT / 'docs/verification/t13-clipboard-context.md'
OUTCOMES = {
    'Mira copies “arrival plan.”': 'Treat only the selection data as clipboard contents.',
    'The preview appears on the fictional destination “Harbor Notes — Archive.”': 'Compare the destination\'s verified guild and board identity',
    'An image in the selection is unavailable.': 'Do not treat a missing image or placeholder as a complete selection.',
    "Mira's editing permission was revoked before submission.": 'Stop. A local preview is not permission.',
    'Mira decides the selection or destination is wrong before submission.': 'Cancel and leave the destination unchanged.',
    'Mira submits after verifying the destination and current permission.': 'Keep the result pending until an explicit durable acceptance is confirmed.',
}


def broken_links(text):
    broken = []
    for target in re.findall(r'\]\(([^)]+)\)', text):
        path, _, fragment = target.partition('#')
        if '://' in path or path.startswith('mailto:'):
            continue
        dest = (DOCUMENT.parent / unquote(path)).resolve() if path else DOCUMENT
        if not dest.is_file():
            broken.append(target)
            continue
        if fragment:
            content = dest.read_text(encoding='utf-8')
            explicit = set(re.findall(r'<a\s+id="([^"]+)"', content))
            headings = set()
            for heading in re.findall(r'^#{1,6}\s+(.+?)\s*#*$', content, re.M):
                heading = re.sub(r'[^\w\- ]', '', heading.lower())
                headings.add(heading.replace(' ', '-'))
            if unquote(fragment) not in explicit | headings:
                broken.append(target)
    return broken


def scenario_rows(text):
    rows = {}
    for situation, decision, unknown in re.findall(
        r'^\| (.+?) \| (.+?) \| (.+?) \|$', text, re.M
    ):
        if situation == 'Situation' or set(situation) <= {'-', ':'}:
            continue
        if situation in rows:
            raise ValueError('duplicate situation: ' + situation)
        rows[situation] = (decision, unknown)
    return rows


class ClipboardContext(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = DOCUMENT.read_text(encoding='utf-8')

    def test_board_guide_links_resolve(self):
        self.assertIn('../board-user-guide.md#join-and-draw', self.text)
        self.assertIn('../board-user-guide.md#save-and-history', self.text)
        self.assertEqual(broken_links(self.text), [])
        self.assertTrue(broken_links(self.text + '\n[bad](../board-user-guide.md#missing-anchor)'))

    def test_each_scenario_has_its_safe_decision(self):
        rows = scenario_rows(self.text)
        self.assertEqual(set(rows), set(OUTCOMES))
        for situation, phrase in OUTCOMES.items():
            with self.subTest(situation=situation):
                self.assertIn(phrase.lower(), rows[situation][0].lower())
                self.assertTrue(rows[situation][1].strip())
        self.assertTrue(self.text.startswith('# Provisional participant rehearsal'))

    def test_clipboard_preview_and_durable_acceptance_are_distinct(self):
        for phrase in ('clipboard contents', 'Local preview', 'Durably accepted',
                       'does not mean an addition was accepted'):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase.lower(), self.text.lower())
        changed = self.text.replace('A local preview is not permission.',
                                    'A local preview is permission.', 1)
        self.assertNotEqual(changed, self.text)
        self.assertNotIn('A local preview is not permission.', changed)

    def test_accessibility_and_safe_stops_are_explicit(self):
        for phrase in ('plain language', 'labels and relationships',
                       'before submission', 'current write authority',
                       'original attempt before trying again'):
            with self.subTest(phrase=phrase):
                self.assertIn(phrase.lower(), self.text.lower())
        for prohibited_promise in ('keyboard shortcut', 'automatic asset access',
                                   'cross-board transfer'):
            self.assertIn(prohibited_promise.lower(), self.text.lower())

    def test_mutated_scenario_decisions_are_rejected(self):
        for situation, phrase in OUTCOMES.items():
            with self.subTest(situation=situation):
                changed = self.text.replace(phrase, 'Outcome pending.', 1)
                self.assertNotEqual(changed, self.text)
                with self.assertRaises(AssertionError):
                    self.assertIn(phrase.lower(), scenario_rows(changed)[situation][0].lower())


if __name__ == '__main__':
    unittest.main()
