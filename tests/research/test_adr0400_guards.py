"""Regression guards for the proposed Activity UI decision, not runtime tests."""
from pathlib import Path
import unittest

ADR = (Path(__file__).resolve().parents[2] / 'docs/adr/0400-activity-interface.md').read_text()


def row(name):
    return next(line for line in ADR.splitlines() if line.startswith(f'  | `{name}` ('))


class ActivityDecisionGuards(unittest.TestCase):
    def test_matching_receipt_settles_independently_of_board_recovery(self):
        saved = row('saved')
        for phrase in ('matching `frozenOperation`', 'active `lineageId`',
                       'even if its revision is already in the local view',
                       'snapshot and tail alone prove board state',
                       'keep the save unresolved', 'receipt supplies metadata, not canonical content'):
            self.assertIn(phrase, saved)
        self.assertIn('Receipts contain commit metadata, not board content', ADR)

    def test_ambiguous_denials_and_digest_conflicts_do_not_reject(self):
        rejected = row('rejected')
        for phrase in ('Only with definitive precommit evidence', '`IDEMPOTENCY_CONFLICT`',
                       '`FORBIDDEN` on the first attempt', 'retain the frozen operation and all preconditions',
                       'keep its outcome unknown'):
            self.assertIn(phrase, rejected)

    def test_withdrawal_covers_all_views_and_hides_retry_data(self):
        for phrase in ('withdraw the protected canvas, outline, forms, dialogs and announcements regardless of save outcome',
                       'editable drafts and all protected view caches', 'revoke private asset URLs',
                       'retry data inaccessible to the UI', 'scoped to the original user and board',
                       'cannot recall information already delivered to assistive technology'):
            self.assertIn(phrase, ADR)
        self.assertIn('read loss withdraws it immediately, regardless of save phase', row('unknown'))

    def test_production_csp_gate_covers_emitted_chunks_and_font_path(self):
        for phrase in ('two `new Function` calls in its font-subsetting chunk',
                       'source boundary checker skips build output and dependencies',
                       'inspect all shipped chunks, including lazy chunks',
                       'test the affected font-subsetting path under the strict policy',
                       'Exclude the incompatible chunk from production until it passes',
                       'disable any dependent path'):
            self.assertIn(phrase, ADR)


if __name__ == '__main__':
    unittest.main()
