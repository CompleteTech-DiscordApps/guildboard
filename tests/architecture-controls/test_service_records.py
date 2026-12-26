import hashlib
import json
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]


class ServiceRecordTests(unittest.TestCase):
    def test_service_records_match_current_files(self):
        controls = ROOT / 'docs/architecture-controls'
        baseline = json.loads((controls / 'baseline.json').read_text())['boundaries']
        records = json.loads((controls / 'decisions.json').read_text())['records']
        for decision, path in (
            ('DEC-0030', 'infra/godaddy/services/README.md'),
            ('DEC-0033', 'infra/godaddy/services/guildboard-migrate@.service'),
        ):
            with self.subTest(path=path):
                digest = hashlib.sha256((ROOT / path).read_bytes()).hexdigest()
                self.assertEqual(baseline[path], digest)
                matches = [r for r in records if r['id'] == decision and r['boundary'] == path]
                self.assertEqual(len(matches), 1)
                self.assertEqual(matches[0]['new_sha256'], digest)


if __name__ == '__main__':
    unittest.main()
