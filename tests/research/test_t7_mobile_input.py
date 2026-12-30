"""Keep the T7 mobile exercise tied to existing shell and T12 evidence names."""
import json
from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[2]
GUIDE = (ROOT / 'docs/verification/t7-mobile-input.md').read_text(encoding='utf-8')
SHELL = (ROOT / 'research-fixtures/t7-shell/index.html').read_text(encoding='utf-8')
MATRIX = json.loads((ROOT / 'docs/research/t12-validation-matrix.json').read_text(encoding='utf-8'))


def matrix_row(identifier):
    return next(row for row in MATRIX['external_rows'] if row['id'] == identifier)


class MobileInputGuideTests(unittest.TestCase):
    def test_shell_control_names_resolve_to_existing_controls(self):
        controls = {
            'Board details': ('board-details', 'button'),
            'Note text': ('note-text', 'input'),
            'Horizontal position': ('note-x', 'input'),
            'Save note': ('save', 'button'),
        }
        for label, (identifier, tag) in controls.items():
            with self.subTest(label=label):
                self.assertRegex(SHELL, rf'<{tag}\b[^>]*\bid="{identifier}"[^>]*>',
                                 f'{identifier} is absent from the shell fixture')
                self.assertIn(f'**{label}**', GUIDE)

    def test_device_rows_and_evidence_fields_match_t12_matrix(self):
        ios = matrix_row('discord-ios')
        android = matrix_row('discord-android')
        self.assertEqual('not-run', ios['status'])
        self.assertEqual('not-run', android['status'])
        self.assertEqual(ios['required_evidence'], android['required_evidence'])
        for field in ios['required_evidence']:
            with self.subTest(field=field):
                self.assertIn(f'`{field}`', GUIDE)
        self.assertIn('`discord-ios`', GUIDE)
        self.assertIn('`discord-android`', GUIDE)

    def test_pending_devices_are_separate_from_emulation(self):
        self.assertIn('Physical Discord runs', GUIDE)
        self.assertIn('Local viewport emulation', GUIDE)
        self.assertIn('leave every result pending', GUIDE)
        self.assertIn('Do not invent a', GUIDE)
        self.assertNotRegex(GUIDE, r'(?i)\b(?:passed|verified|accepted)\b')


if __name__ == '__main__':
    unittest.main()
