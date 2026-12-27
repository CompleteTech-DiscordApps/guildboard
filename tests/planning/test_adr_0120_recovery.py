"""Keep transport and recovery handoffs explicit until implemented."""
import unittest
from pathlib import Path

ADR = Path(__file__).resolve().parents[2] / "docs/adr/0120-api-and-bot.md"


class Adr0120Recovery(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = ADR.read_text(encoding="utf-8")

    def section(self, start, end):
        _, marker, rest = self.text.partition(start)
        self.assertTrue(marker, f"Missing ADR section start: {start}")
        part, marker, _ = rest.partition(end)
        self.assertTrue(marker, f"Missing ADR section end: {end}")
        return part

    def assert_in_order(self, part, *terms):
        for term in terms:
            self.assertIn(term, part)
            part = part.split(term, 1)[1]

    def test_live_diagnostics_are_redacted(self):
        row = next(x for x in self.text.splitlines() if x.startswith('| Discord webhook retry'))
        for term in ('opaque correlation ID', 'arrival times', 'classified outcomes', 'synthetic signed requests', 'never log live bodies'):
            self.assertIn(term, row)
        self.assertNotIn('logs raw deliveries', row)

    def test_rollback_uses_delivered_ids(self):
        part = self.section('**Command registration and rollback**', '### 3.')
        for term in ('disable the entire affected delivered command ID', 'distinct IDs for incompatible revisions', 'read back each registration scope', 'Keep any reused ID disabled', 'no definition version'):
            self.assertIn(term, part)

    def test_snowflake_time_alone_cannot_prove_invocation_context(self):
        evidence = self.section('## Evidence', '### 1. API transport')
        self.assertIn('https://docs.discord.com/developers/reference#snowflakes', evidence)
        self.assertIn('1420070400000', evidence)
        first = self.section('1. Upon first authenticated', '2. On any **repeated')
        self.assert_in_order(
            first, 'invocation to ID creation', 'unproven', 'verified upper bound',
            'subtract', 'clock uncertainty', 'fail closed', 'earliest plausible invocation time through admission',
            'recovery cut', 'earliest plausible invocation time', 'Once proven',
        )
        self.assertRegex(self.text, r'channel default between invocation and ID creation.*missing bound.*recovery.*no binding or mutation')

    def test_missing_binding_recovery_and_retention(self):
        part = self.section('1. Upon first authenticated', '2. On any **repeated')
        for term in ('independently verify the recovery cut', 'trusted interaction age', 'could not have been admitted', 'creation time encoded in the signed Discord interaction ID', 'not the delivery signature timestamp', 'Reject command interactions whose creation time is older than 300 seconds', 'DEPENDENCY_UNAVAILABLE', 'Retain bindings through the entire period'):
            self.assertIn(term, part)

    def test_missing_receipt_uses_coverage(self):
        part = self.section('3. Apply the shared service', '**Discord 3-second deadline')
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
        self.assertIn('For creation, use the frozen target under the guild capacity and target policy fences', self.text)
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

    def test_first_delivery_requires_invocation_context_across_ordinary_restore(self):
        first = self.section('1. Upon first authenticated', '2. On any **repeated')
        self.assert_in_order(
            first, 'Under the same scope fence', 'earliest plausible invocation time through admission',
            'channel-default mapping', 'guild/board/member policy components',
            'ordinary document restore', 'no admission, receipt lookup or command execution',
            'Once proven', 'durably freeze',
        )
        retry = self.section('2. On any **repeated', '3. Apply the shared service')
        self.assertIn('uses the frozen target for current authorization and original receipt reconciliation', retry)

    def test_creation_retries_require_current_board_read(self):
        part = self.section('3. Apply the shared service', '4. For HTTP, WebSocket and Discord')
        self.assert_in_order(
            part, 'use the frozen target', 'Before looking up or releasing any creation receipt',
            'require current scoped board read', 'same receipt-independent denial on matching and conflicting retries',
            'No guild-only creation acknowledgment', 'current `board.create` authority',
            'evidence independent of receipts', 'A missing board row alone cannot prove this',
            'Only the boardless `/setup` bootstrap/recovery result uses a guild-only gate',
        )
        self.assertIn('whether through `/board create` or `/v1`', self.text)

    def test_authority_is_rechecked_after_waiting_for_fence_before_lookup(self):
        part = self.section('4. **Handler / Shared Command Service Commit Fence', '### 2.')
        self.assert_in_order(
            part, 'acquire the scoped board/policy SQL serialization fence',
            'recheck current caller identity (session or verified interaction), membership freshness and scoped read',
            'before accessing any receipt inventory or comparing digests',
            'receipt-independent denial without a lookup',
            'decide the retained receipt', '5. **`onSend`', 'Serialize every release',
        )

    def test_discord_uses_verified_inventory_for_hits_conflicts_and_misses(self):
        part = self.section('2. On any **repeated', '**Discord 3-second deadline')
        self.assert_in_order(
            part, 'For HTTP, WebSocket and Discord',
            'same fenced verification of the current serving receipt inventory against independent authority',
            'before deciding a hit, conflict or miss', 'With current read and verified inventory',
            'IDEMPOTENCY_CONFLICT', 'matching retained receipt', 'coverage after a verified miss',
        )

    def test_registration_and_rollback_preserve_guild_overwrites(self):
        part = self.section('**Command registration and rollback**', '### 3.')
        self.assert_in_order(
            part, 'in-place updates by ID for compatible definitions',
            'Before either rollout or rollback', 'for each affected guild and scope',
            'including guilds using affected global IDs', 'before any destructive step',
            'block that replacement or removal', 'authorized guild administrators restore',
            'verify readback and effective Discord invocation permissions',
            "registration credentials cannot restore", 'restored guild overwrites before enabling',
        )

    def test_activity_handler_is_verified_at_activation_and_registration(self):
        ingress = self.section('**Signed HTTP interactions only', '**Slash command surface')
        self.assert_in_order(
            ingress, 'Before enabling the interaction endpoint', 'global command `GET` readback',
            '`DISCORD_LAUNCH_ACTIVITY` (handler `2`', '`APP_HANDLER` (handler `1`) blocks activation',
        )
        registration = self.section('**Command registration and rollback**', '### 3.')
        self.assertIn('entry point and handler in global readback during staged rollout, promotion and rollback', registration)

    def test_deferral_persists_resumable_work_and_expiring_reply_reference(self):
        part = self.section('**Discord 3-second deadline', '### Alternatives evaluated')
        self.assert_in_order(
            part, 'durable commit of the admission binding and one bounded pending work item',
            'protected, expiring reply reference', 'Persist this atomically before returning',
            'Store the token encrypted', 'reply expiry no later than 15 minutes',
            'fenced reclaim after a crash', 'resume without Discord redelivery',
            'original-identity receipt reconciliation on every resume', 'read-delivery check',
            'Purge reply credentials and queued reply data on completion or expiry',
        )

    def test_upload_and_command_limits_are_selected_at_ingress(self):
        part = self.section('1. **`onRequest`', '3. **`preHandler`')
        self.assert_in_order(
            part, 'Select the byte limit by registered route before checking declared `Content-Length`',
            'JSON commands use `64 KiB`', 'binary uploads use the approved T5/T9 streaming byte limit',
            'Reject declared lengths above the selected limit', 'Count actual encoded bytes at ingress',
            'matching route limits at Nginx and in the application', 'bypass the JSON parser',
        )
        failures = self.section('**Oversized, compressed, or malformed payloads**', '**Missing or stale authority**')
        self.assertIn('discard partial upload quarantine data on size failure', failures)

    def test_registration_renders_and_verifies_each_scope(self):
        part = self.section('**Staged rollout**', '**Two-stage rollback**')
        self.assert_in_order(
            part, 'one set of command names, types, options and permission defaults',
            'Omit both fields from guild create and edit payloads',
            'require `integration_types: [0]` and `contexts: [0]` in the global payload',
            'verify each scope against its own payload',
            'global readback must explicitly verify both arrays',
            'before enabling affected production IDs',
        )
        self.assertNotIn('promote the identical manifest', part)
        rollback = self.section('**Two-stage rollback**', '### 3.')
        self.assertIn('same scope-specific payloads and readback gates', rollback)

    def test_registration_and_rollback_preserve_concurrent_unrelated_edits(self):
        part = self.section('**Command registration and rollback**', '### 3.')
        for term in (
            'Both rollout and rollback use only targeted writes',
            '`PATCH` and `DELETE` by affected chat-input ID',
            'Discord treats create as a name-based upsert',
            'exclusive control of writes to the affected IDs and names',
            'Scope-wide bulk `PUT` is prohibited',
        ):
            self.assertIn(term, part)
        self.assertIn('Change an unrelated command between the CLI snapshot and write', self.text)

    def test_deferred_mutations_require_durable_discord_acknowledgement(self):
        part = self.section('**Discord 3-second deadline', '### Alternatives evaluated')
        self.assert_in_order(
            part, 'persisted as `PENDING_ACK`', 'Send type 5 via the Discord interaction callback',
            'Discord callback success for this interaction',
            'positive `GET` readback of this interaction\'s original ephemeral response',
            'transition from `PENDING_ACK` to `ACK_CONFIRMED`',
            'commit fence requires authoritative `ACK_CONFIRMED` state before any fresh mutation',
        )
        for term in (
            'A local send or HTTP `202` is insufficient',
            'one exclusive send claim', 'verifying that it is the deferred loading response',
            'never resets either deadline', 'terminate unconfirmed work without a fresh mutation',
            'positive proof permits one mutation; missing proof permits none',
        ):
            self.assertIn(term, self.text)

    def test_nginx_returns_canonical_ingress_errors_and_streams_before_auth(self):
        part = self.section('**Nginx API ingress**', '**Where authentication and authorization')
        for term in (
            'edge-generated `413`', '`application/json`',
            'fresh canonical lowercase UUID', 'code: "PAYLOAD_TOO_LARGE", retryable: false',
            'preserve Fastify\'s rejection', '`proxy_request_buffering off`',
            '`proxy_http_version 1.1`', 'including chunked requests',
            'without waiting for the complete body',
        ):
            self.assertIn(term, part)
        self.assertIn('withhold the final chunk', self.text)
        self.assertIn('before releasing the rest of the upload', self.text)

    def test_guild_mutation_receipts_are_authorized_at_lookup_commit_and_release(self):
        part = self.section('**Guild-only HTTP mutations**', '**Idempotency, retries')
        self.assert_in_order(
            part, '`POST /v1/guild/mappings` (set and remove)',
            '`POST /v1/guild/recovery/cancel`', '`POST /v1/guild/recovery/withdraw`',
            '`POST /v1/guild/lockdown/engage`', '`lockdown.engage`',
            '`POST /v1/guild/lockdown/lift`', '`lockdown.lift`',
            '`(guildId, actorUserId, kind, operationId)`', 'verified session',
            'action kind, payload and guild preconditions', 'Exclude `requestId`',
            '`preHandler`', 'current action-specific guild outcome visibility',
            'For both guild lockdown actions', "original actor's current `configure`",
            'independent of lockdown state',
            'Under the guild configuration and policy SQL fence',
            'before inventory access or digest comparison', 'verified receipt and coverage rules',
            'exact match returns the original outcome', 'On a proven miss',
            'current action authority', 'commit guild state, receipt and required audit atomically',
            'At each serialized release', 'recheck the same guild outcome visibility',
            'receipt-independent denial',
        )
        self.assertIn('Repeat for mapping set, mapping remove, recovery cancel, recovery withdraw, guild `lockdown.engage` and guild `lockdown.lift`', self.text)
        self.assertIn('lose the HTTP response after commit', self.text)
        self.assertIn('revoke guild outcome access before lookup and after lookup but before release', self.text)

    def test_discord_conceals_board_continuity_at_admission_and_acknowledgement(self):
        first = self.section('1. Upon first authenticated', '2. On any **repeated')
        self.assert_in_order(
            first, 'Before using any continuity result', 'require current scoped board read',
            'missing, foreign or unreadable', 'same receipt-independent board denial',
            'earliest plausible invocation time through admission', 'Missing or ambiguous proof',
            'disclose `DEPENDENCY_UNAVAILABLE` only after current scope authorization',
            'no admission, receipt lookup or command execution', 'Once proven', 'durably freeze',
        )
        acknowledgement = self.section('**Discord 3-second deadline', '### Alternatives evaluated')
        self.assert_in_order(
            acknowledgement, 'same generic ephemeral `type: 4` denial',
            'same acknowledgement deadline and response scheduling',
            'independent of continuity, recovery or receipt state', 'do not defer a concealed board denial',
        )
        self.assertIn('Recheck current scope authority at the type 5 release fence', acknowledgement)
        self.assertIn('compare the public response and acknowledgement for missing, foreign and unreadable boards', self.text)

    def test_asset_and_export_delivery_rechecks_every_asset_for_every_release(self):
        egress = self.section('5. **`onSend`', '### 2.')
        self.assert_in_order(
            egress, 'asset and export metadata and every queued chunk',
            'current scoped read authority for the board and each included asset',
            'asset deletion and asset access changes', 'including under backpressure',
            'fence cannot be enforced', 'suppress that release and all later queued protected chunks',
        )
        handoff = self.section('4. **`ADR 0110`', '5. **`packages/collaboration`')
        self.assertIn('per-asset scoped read', handoff)
        self.assertIn('every asset/export metadata and chunk release', handoff)
        self.assertIn('revoke access to one included asset while board read remains allowed', self.text)

    def test_fragmented_websocket_commands_use_the_complete_message_byte_limit(self):
        ingress = self.section('**64 KiB command limit and raw JSON defense**', '**Safe error mapping**')
        self.assert_in_order(
            ingress, '65,536', 'complete `guildboard.v1` command message',
            '4 KiB', 'After binding', '256 KiB', 'per frame',
            'count encoded payload bytes across all fragments', '1009',
            'bounded lexical scan', 'no reply pending', '64 KiB', 'PAYLOAD_TOO_LARGE',
            'keep the socket open', 'no JSON parsing, lookup or dispatch',
        )
        validation = self.section('2. **`preParsing`', '3. **`preHandler`')
        self.assertIn('outer limit during reassembly', validation)
        self.assertIn('each complete inbound message', validation)
        failure = self.section('**Oversized, compressed, or malformed payloads**', '**Missing or stale authority**')
        self.assertRegex(failure, r'4 KiB.*256 KiB.*1009.*64 KiB.*PAYLOAD_TOO_LARGE.*open')
        acceptance = self.section('Runtime acceptance also requires these focused cases', '### Review and consumer handoffs')
        self.assert_in_order(
            acceptance, 'fragmented valid command of exactly 65,536 encoded bytes',
            '65,537 and 262,144 bytes', 'whole and fragmented', 'PAYLOAD_TOO_LARGE',
            'same socket', '262,145 bytes', 'single frame', 'fragmented', '1009',
        )
        self.assertNotIn('Require immediate `1009` once the sum crosses the limit', acceptance)

    def test_pre_lineage_receipt_keys_are_scoped_by_action_kind(self):
        idempotency = self.section('**Idempotency, retries, and opaque bot interaction admission**', '1. Upon first authenticated')
        self.assert_in_order(
            idempotency,
            'action-scoped pre-lineage receipt keys `(guildId, actorUserId, kind, operationId)`',
            'distinct enumerated action kinds for `/setup` and `board.create`',
            'separate action-specific receipt namespaces',
            'never collide or disclose each other',
        )
        self.assertNotIn('`(guildId, actorUserId, operationId)`', self.text)
        database = self.section('2. **`database/`', '3. **`ADR 0100`')
        self.assertIn('`(guild_id, actor_user_id, kind, operation_id)`', database)
        self.assertIn('without cross-action collision', database)
        acceptance = self.section('Runtime acceptance also requires these focused cases', '### Review and consumer handoffs')
        self.assertIn('revoke the actor\'s **ADR 0110** `/setup` outcome visibility while retaining `board.create` authority', acceptance)
        self.assertIn("using `/setup`'s deterministically derived `operationId`", acceptance)
        self.assertIn('zero collision with the `/setup` receipt', acceptance)


if __name__ == '__main__':
    unittest.main()
