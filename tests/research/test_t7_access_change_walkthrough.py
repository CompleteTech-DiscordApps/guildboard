"""Guard the manual access-change exercise against fixture drift and omissions."""
import re
import unittest
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DOC = ROOT / 'docs/verification/t7-access-change-walkthrough.md'
FIXTURE = ROOT / 'research-fixtures/t7-shell/index.html'


class Buttons(HTMLParser):
    def __init__(self):
        super().__init__()
        self.current = None
        self.names = {}

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == 'button' and 'id' in attrs:
            self.current = attrs['id']

    def handle_data(self, data):
        if self.current:
            self.names[self.current] = data.strip()

    def handle_endtag(self, tag):
        if tag == 'button':
            self.current = None


def problems(doc, fixture):
    errors = []
    for target in re.findall(r'\]\(([^)#]+)(?:#[^)]+)?\)', doc):
        if not target.startswith(('https://', 'http://')) and not (DOC.parent / target).is_file():
            errors.append('broken link: ' + target)
    parser = Buttons()
    parser.feed(fixture)
    for name in ('save', 'interrupt', 'lose-write', 'reconnect', 'accept', 'reject', 'lose-read'):
        if parser.names.get(name) not in re.findall(r'\*\*(.*?)\*\*', doc):
            errors.append('missing action: ' + name)
    required = {
        '## Common interrupted save': ['Planning note', '20', 'revision 0', 'Review note', '35', 'Save outcome unknown', 'Confirm loss of write access', 'View only. Connection interrupted. Save outcome unknown.', 'Reconnect', 'View only. Waiting for a simulated receipt.', 'read-only'],
        '## Acceptance run': ['Return accepted receipt', 'Saved revision 1 (simulated).', 'Review note', '35', 'read-only'],
        '## Rejection run': ['Return confirmed rejection', 'The simulated save was rejected. Editing requires the editor role.', 'Planning note', '20', 'revision 0', 'Review note', '35', 'read-only'],
        '## Read-loss run': ['Confirm loss of read access', 'Board unavailable.', 'Return accepted receipt', 'focus', 'hidden', 'late'],
        '## Observation record': ['BLOCKED', 'announcement', 'focus'],
    }
    for heading, phrases in required.items():
        match = re.search(re.escape(heading) + r'\n(.*?)(?=\n## |\Z)', doc, re.S)
        body = match.group(1) if match else ''
        for phrase in phrases:
            if phrase not in body:
                errors.append(f'{heading}: missing {phrase}')
    for phrase in ('View only. Waiting for a simulated receipt.', 'View only. Connection interrupted. Save outcome unknown.', 'The simulated save was rejected. Editing requires the editor role.', 'Board unavailable.'):
        if phrase not in fixture:
            errors.append('fixture missing: ' + phrase)
    return errors


class WalkthroughTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.doc = DOC.read_text()
        cls.fixture = FIXTURE.read_text()

    def test_walkthrough(self):
        self.assertEqual([], problems(self.doc, self.fixture))

    def test_negative_examples(self):
        for old, new in [('Return confirmed rejection', 'Reject save'),
                         ('View only. Waiting for a simulated receipt.', 'Saved revision 1.'),
                         ('## Read-loss run', '## Omitted run'),
                         ('../../research-fixtures/t7-shell/index.html', '../../missing.html')]:
            with self.subTest(old=old):
                self.assertTrue(problems(self.doc.replace(old, new), self.fixture))
        self.assertTrue(problems(self.doc, self.fixture.replace('Confirm loss of read access', 'Other action')))


if __name__ == '__main__':
    unittest.main()
