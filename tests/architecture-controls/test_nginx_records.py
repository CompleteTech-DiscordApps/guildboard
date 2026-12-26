import hashlib
import json
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]


class NginxDecisionTests(unittest.TestCase):
    def test_empty_edge_boundaries_match_baseline_and_decisions(self):
        controls = ROOT / 'docs/architecture-controls'
        baseline = json.loads((controls / 'baseline.json').read_text())['boundaries']
        records = json.loads((controls / 'decisions.json').read_text())['records']
        for decision_id, path, old in (
            ('DEC-0030', 'infra/godaddy/nginx/README.md',
             '1dcedadea8c5529bcc5dcd327e800494dd0ebf66b6a96bc3b3dc746eb4c52309'),
            ('DEC-0031', 'infra/godaddy/nginx/empty-edge.conf.template', None),
        ):
            with self.subTest(path=path):
                digest = hashlib.sha256((ROOT / path).read_bytes()).hexdigest()
                self.assertEqual(baseline[path], digest)
                matches = [r for r in records if r['id'] == decision_id and r['revision'] == 1]
                self.assertEqual(len(matches), 1)
                self.assertEqual(matches[0]['boundary'], path)
                self.assertEqual(matches[0]['old_sha256'], old)
                self.assertEqual(matches[0]['new_sha256'], digest)


if __name__ == '__main__':
    unittest.main()
