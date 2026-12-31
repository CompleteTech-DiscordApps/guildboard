import re
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
GUIDE = ROOT / 'docs/verification/guide-mapping-cutover.md'


class GuideMappingCutoverTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = GUIDE.read_text(encoding='utf-8')

    def test_all_client_and_inventory_generations_are_walked(self):
        for client in ('old client', 'new client'):
            for inventory in ('old inventory', 'new inventory'):
                with self.subTest(client=client, inventory=inventory):
                    self.assertIn(client, self.text.lower())
                    self.assertIn(inventory, self.text.lower())
        for scenario in ('old-client-old-inventory', 'old-client-new-inventory',
                         'new-client-old-inventory', 'new-client-new-inventory'):
            self.assertIn(scenario, self.text)

    def test_routes_and_unverified_paths_are_distinguished(self):
        for term in ('fallback', 'mismatched', 'API', 'socket', 'asset',
                     'unproven', 'preflight', 'actual client'):
            with self.subTest(term=term):
                self.assertIn(term.lower(), self.text.lower())

    def test_rollback_owner_routing_and_blank_evidence_table(self):
        for term in ('rollback', 'owner', 'T1', 'T8', 'T10', 'T12', 'T13',
                     'api.example.test', 'socket.example.test', 'assets.example.test'):
            with self.subTest(term=term):
                self.assertIn(term.lower(), self.text.lower())
        self.assertRegex(self.text, r'\|\s*Scenario\s*\|[^\n]*Evidence[^\n]*\|')
        self.assertRegex(self.text, r'\|\s*\|\s*\|')

    def test_references_are_local_and_resolve(self):
        refs = re.findall(r'\]\(([^)#]+)(?:#[^)]+)?\)', self.text)
        for ref in refs:
            with self.subTest(reference=ref):
                self.assertFalse(ref.startswith(('http:', 'https:')))
                self.assertTrue((GUIDE.parent / ref).resolve().is_file(), ref)

    def test_no_live_registration_or_credentials_are_requested(self):
        for phrase in ('edit the discord portal', 'credentials', 'actual execution and acceptance remain pending'):
            self.assertIn(phrase, self.text.lower())


if __name__ == '__main__':
    unittest.main()
