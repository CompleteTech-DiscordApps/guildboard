"""Keep both offline verification tools discoverable after integration."""
import unittest
from pathlib import Path


class WorkstreamDocumentation(unittest.TestCase):
    def test_receipt_and_snapshot_tools_are_documented(self):
        root = Path(__file__).resolve().parents[2]
        text = (root / 'docs/workstreams/T12.md').read_text(encoding='utf-8')
        for reference in ('scripts.verification.t12_receipt_codec',
                          'test_t12_verification_evidence_contract',
                          'scripts/verification/t12_snapshot_observations.py',
                          'test_t12_snapshot_observations.py'):
            with self.subTest(reference=reference):
                self.assertIn(reference, text)


if __name__ == '__main__':
    unittest.main()
