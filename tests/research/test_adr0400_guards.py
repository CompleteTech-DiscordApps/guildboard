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
                       'retry data inaccessible to the UI', 'bound to the verified guild, board, original lineage, actor and operation ID',
                       'cannot recall information already delivered to assistive technology'):
            self.assertIn(phrase, ADR)
        self.assertIn('read loss withdraws it immediately, regardless of save phase', row('unknown'))

    def test_index_includes_proposal_and_no_deferred_index_handoff(self):
        root = Path(__file__).resolve().parents[2]
        index = (root / 'docs/adr/README.md').read_text()
        handoff = (root / 'docs/workstreams/T7.md').read_text()
        entry = next(line for line in index.splitlines() if line.startswith('| `0400` |'))
        for phrase in ('0400-activity-interface.md', 'Proposed', '#228', '#229'):
            self.assertIn(phrase, entry)
        self.assertNotIn('own updating the ADR index', ADR)
        self.assertNotIn('ADR indexing', handoff)

    def test_retry_scope_and_read_authority(self):
        for phrase in ('(guildId, boardId, original lineageId, actorUserId, operationId)',
                       'Require fresh read authorization for the original guild and board scope',
                       'a grant for another guild with the same board ID is insufficient'):
            self.assertIn(phrase, ADR)

    def test_board_scoped_retries_have_explicit_capacity_and_socket_limits(self):
        for phrase in ('at most one unresolved operation per verified guild, board, original lineage and actor',
                       'at most 8 operations and 1 MiB total frozen data',
                       'do not evict or overwrite an unresolved operation',
                       'a hidden retry on board A does not block board B while capacity remains',
                       'each socket to one outstanding `CommandV1` exchange'):
            self.assertIn(phrase, ADR)

    def test_historical_receipt_clears_only_its_retry_and_requires_recovery(self):
        historical = row('historical receipt')
        for phrase in ('Clear only its matching frozen retry', 'full verified operation scope',
                       'leave the active save status untouched', 'authorized rejoin',
                       'verify the active-lineage snapshot and any required contiguous tail'):
            self.assertIn(phrase, historical)
        self.assertNotIn('only on matching active-lineage durable acceptance', row('saved'))

    def test_shell_safe_area_prefers_discord_on_every_edge(self):
        for edge in ('top', 'right', 'bottom', 'left'):
            self.assertIn(f'var(--discord-safe-area-inset-{edge}, env(safe-area-inset-{edge}, 0px))', ADR)
        self.assertIn('actual Discord iframe CSP headers', ADR)
        self.assertIn('safe-area inset variables', ADR.split('### What remains unproven', 1)[1])

    def test_react_fallback_pins_declarations_and_requires_compatibility_checks(self):
        fallback = next((line for line in ADR.splitlines() if '**Fallback stack**' in line), '')
        for phrase in ('`react` and `react-dom` `19.1.10`', '`@types/react` `19.1.17`',
                       '`@types/react-dom` `19.1.11`', 'APIs available in both runtime pairs'):
            self.assertIn(phrase, fallback)
        rollback = next(line for line in ADR.splitlines() if '**Migration, fallback and rollback boundary**' in line)
        for phrase in ('lockfile, license and audit checks', 'full Activity typecheck',
                       'production build', 'browser integration checks', 'fallback runtime and declaration pins'):
            self.assertIn(phrase, rollback)

    def test_board_switch_and_late_results_only_affect_the_original_scope(self):
        mutation = next(line for line in ADR.splitlines() if '`mutationSlice`: ' in line)
        self.assertIn('Key the editable `draft` and `savePhase` by verified `(guildId, boardId, lineageId, actorUserId)`', mutation)
        switch = row('unknown')
        self.assertIn('Switch away from a scope with a pending save', switch)
        self.assertIn('Retain `frozenOperation` verbatim', switch)
        late = row('late result')
        for phrase in ('fresh read authorization for the original scope', 'original scope alone',
                       'Leave the displayed board', 'require fresh read authorization and verified rejoin',
                       'only if the settled lineage is still current'):
            self.assertIn(phrase, late)

    def test_capacity_blocked_by_hidden_retries_has_a_privacy_preserving_exit(self):
        capacity = next((line for line in ADR.splitlines() if '**Capacity recovery**' in line), '')
        for phrase in ('explicit confirmation', 'without requiring read access to those scopes',
                       'no board, guild, lineage, operation, count or outcome details',
                       'outcomes remain unknown', 'retry capacity immediately', 'active draft remains editable'):
            self.assertIn(phrase, capacity)
        self.assertIn('Duplicate/unrelated receipts do nothing', row('saved'))

    def test_board_and_save_announcements_have_separate_authorized_sources(self):
        for phrase in ('board-content announcements come from the server-authorized `acceptedBoardSlice`',
                       'Redacted save announcements come from the displayed scope’s `mutationSlice`',
                       'authorized matching receipt metadata', 'withdraw protected text from both sources'):
            self.assertIn(phrase, ADR)
        self.assertIn('even if its revision is already in the local view', row('saved'))

    def test_outline_distinguishes_uneditable_objects_from_unknown_wire_kinds(self):
        self.assertIn('Successfully decoded, accepted objects without form editing support', ADR)
        for phrase in ('Unknown wire element kinds fail closed', 'out of `acceptedBoardSlice`',
                       'generic recovery feedback'):
            self.assertIn(phrase, ADR)
        self.assertNotIn('Unrecognized or non-form-editable', ADR)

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
