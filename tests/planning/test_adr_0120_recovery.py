"""Keep transport and recovery handoffs explicit until implemented."""
import unittest
from pathlib import Path

ADR = Path(__file__).resolve().parents[2] / "docs/adr/0120-api-and-bot.md"


class Adr0120Recovery(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = ADR.read_text(encoding="utf-8")

    def section(self, start, end):
        return self.text.split(start, 1)[1].split(end, 1)[0]

    def test_live_diagnostics_are_redacted(self):
        row = next(x for x in self.text.splitlines() if x.startswith('| Discord webhook retry'))
        for term in ('opaque correlation ID', 'arrival times', 'classified outcomes', 'synthetic signed requests', 'never log live bodies'):
            self.assertIn(term, row)
        self.assertNotIn('logs raw deliveries', row)

    def test_rollback_uses_delivered_ids(self):
        part = self.section('**Command registration and rollback**', '### 3.')
        for term in ('disable the entire affected delivered command ID', 'distinct IDs for incompatible revisions', 'read back each registration scope', 'Keep any reused ID disabled', 'no definition version'):
            self.assertIn(term, part)

    def test_missing_binding_recovery_and_retention(self):
        part = self.section('1. Upon first authenticated', '2. On any **repeated')
        for term in ('independently verify the recovery cut', 'trusted interaction age', 'could not have been admitted', 'creation time encoded in the signed Discord interaction ID', 'not the delivery signature timestamp', 'Reject command interactions whose creation time is older than 300 seconds', 'DEPENDENCY_UNAVAILABLE', 'Retain bindings through the entire period'):
            self.assertIn(term, part)

    def test_missing_receipt_uses_coverage(self):
        part = self.section('4. When current scoped read holds', '**Discord 3-second deadline')
        for term in ('current serving receipt inventory', 'persisted `GB-T5.S1` §5 coverage', 'Unknown historical coverage', 'DEPENDENCY_UNAVAILABLE', 'affirmative complete coverage', 'LINEAGE_CHANGED'):
            self.assertIn(term, part)

    def test_receipt_decision_inside_fence(self):
        part = self.section('4. **Handler / Shared Command Service Commit Fence', '5. **`onSend`')
        self.assertLess(part.index('acquire the scoped board/policy SQL serialization fence'), part.index('decide the retained receipt'))
        self.assertLess(part.index('decide the retained receipt'), part.index('Only then check active lineage'))
        self.assertIn('reevaluate the same identity', part)

    def test_create_binding_and_guild_receipts(self):
        part = self.section('1. Upon first authenticated', '2. On any **repeated')
        for term in ('`/board create`', 'intended new board ID', 'guild configuration and policy preconditions', 'without a lineage or base revision'):
            self.assertIn(term, part)
        self.assertIn('Guild-scoped creation uses its frozen guild binding and receipt', self.text)
        self.assertIn('nullable `observed_lineage_id` and `observed_base_revision` for both boardless cases', self.text)

    def test_deferred_completions_and_authority(self):
        part = self.section('  - Complete deferred reads', '### Alternatives evaluated')
        for term in ('authorized result', 'known denials', 'retained receipts', 'new acceptance requires a verified durable commit witness', 'Before every protected initial reply or deferred edit attempt', 'including retries'):
            self.assertIn(term, part)

    def test_patched_fastify_and_evidence(self):
        self.assertIn('**Fastify `5.12.10`**', self.text)
        for term in ('GHSA-jx2c-rxcm-jvmq', 'MIT licensed', 'npm audit --omit=dev', 'non-coercive closed-schema injection smoke test', 'full boundary behavior remains unproven'):
            self.assertIn(term, self.text)
        self.assertNotIn('implement the Fastify `5.6.1`', self.text)

    def test_failure_rules_preserve_discord_extensibility(self):
        part = self.section('**Oversized, compressed, or malformed payloads**', '**Missing or stale authority**')
        self.assertIn('extra fields in Guildboard-owned messages', part)
        self.assertIn('unsupported command options', part)
        self.assertIn('permit additional Discord-owned fields at every nesting level', part)


if __name__ == '__main__':
    unittest.main()
