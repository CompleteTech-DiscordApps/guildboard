"""Coverage and local-reference checks for the offline restore rehearsal."""
import re
import unittest
from pathlib import Path
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[2]
GUIDE = ROOT / 'docs/verification/operator-restore-rehearsal.md'
REQUIRED_SCENARIOS = (
    'Recovered database; asset verification missing',
    'Service binary is stale',
    'Independent reviewer unavailable',
    'Complete synthetic evidence packet',
)
REQUIRED_REFERENCES = (
    't11-backup-inventory.md',
    't11-recovery-drill.md',
)


def local_links(text):
    """Return Markdown links whose local file or fragment cannot be resolved."""
    broken = []
    for target in re.findall(r'\]\(([^)]+)\)', text):
        if '://' in target or target.startswith('mailto:'):
            continue
        path, _, fragment = target.partition('#')
        destination = (GUIDE.parent / unquote(path)).resolve() if path else GUIDE
        if not destination.is_file():
            broken.append(target)
            continue
        if fragment:
            source = destination.read_text(encoding='utf-8')
            anchors = set(re.findall(r'<a\s+id="([^"]+)"', source))
            headings = set()
            for heading in re.findall(r'^#{1,6}\s+(.+?)\s*#*$', source, re.M):
                slug = re.sub(r'[^\w\- ]', '', heading.lower()).replace(' ', '-')
                headings.add(slug)
            if unquote(fragment) not in anchors | headings:
                broken.append(target)
    return broken


class OperatorRestoreRehearsal(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = GUIDE.read_text(encoding='utf-8')
        cls.lower_text = cls.text.lower()

    def test_scenarios_have_blockers_owners_and_rechecks(self):
        for scenario in REQUIRED_SCENARIOS:
            with self.subTest(scenario=scenario):
                self.assertIn(scenario.lower(), self.lower_text)
        for field in ('remaining blockers', 'responsible role', 'recheck'):
            with self.subTest(field=field):
                self.assertIn(field, self.lower_text)
        self.assertIn('traffic', self.lower_text)

    def test_old_and_restored_targets_are_distinguished(self):
        self.assertIn('old target', self.lower_text)
        self.assertIn('restored target', self.lower_text)
        self.assertRegex(self.lower_text, r'old target.{0,160}restored target|restored target.{0,160}old target')

    def test_links_to_inventory_and_recovery_drill_resolve(self):
        self.assertEqual(local_links(self.text), [])
        for reference in REQUIRED_REFERENCES:
            with self.subTest(reference=reference):
                self.assertIn(reference, self.text)

    def test_rehearsal_is_synthetic_and_execution_is_pending(self):
        self.assertIn('synthetic', self.lower_text)
        normalized = re.sub(r'\s+', ' ', self.lower_text)
        self.assertRegex(normalized, r'(execution|actual run).{0,240}(pending|not performed)')
        self.assertRegex(normalized, r'(acceptance|traffic decision).{0,240}(pending|blocked|not approved)')


if __name__ == '__main__':
    unittest.main()
