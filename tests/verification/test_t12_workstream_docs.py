"""Keep offline verification tools discoverable after integration."""
import unittest
from pathlib import Path


class WorkstreamDocumentation(unittest.TestCase):
    def test_clock_helpers_and_proposed_harness_have_separate_guides(self):
        root = Path(__file__).resolve().parents[2]
        text = (root / 'docs/workstreams/T12.md').read_text(encoding='utf-8')
        for marker in ('<<<<<<<', '=======', '>>>>>>>'):
            self.assertNotIn(marker, text)
        sections = text.split('\n### ')[1:]
        helpers = next(section for section in sections if section.startswith('Deterministic clock'))
        proposal = next(section for section in sections if section.startswith('ADR 0401'))
        self.assertIn('../../tests/support/README.md', helpers)
        self.assertIn('tests/engineering/t12-test-clock-ids.test.mjs', helpers)
        self.assertIn('../adr/0401-test-harness.md', proposal)
        self.assertIn('tests/harness/', proposal)

    def test_receipt_and_snapshot_tools_are_documented(self):
        root = Path(__file__).resolve().parents[2]
        text = (root / 'docs/workstreams/T12.md').read_text(encoding='utf-8')
        for reference in ('scripts.verification.t12_receipt_codec',
                          'scripts.verification.t12_row_audit',
                          'test_t12_verification_evidence_contract',
                          'scripts/verification/t12_snapshot_observations.py',
                          'test_t12_snapshot_observations.py'):
            with self.subTest(reference=reference):
                self.assertIn(reference, text)


if __name__ == '__main__':
    unittest.main()
