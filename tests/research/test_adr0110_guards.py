"""Check consistency of ADR 0110 before its runtime consumers exist."""
from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[2]
ADR = (ROOT / 'docs/adr/0110-roles-permissions-onboarding.md').read_text(encoding='utf-8')
T2 = (ROOT / 'docs/workstreams/T2.md').read_text(encoding='utf-8')
INDEX = (ROOT / 'docs/adr/README.md').read_text(encoding='utf-8')


def section(heading):
    _, separator, remainder = ADR.partition(f'{heading}\n')
    if not separator:
        raise AssertionError(f'Missing ADR section {heading}')
    return remainder.split('\n##', 1)[0]


def row(table, label):
    for line in table.splitlines():
        if line.startswith(f'| {label} |'):
            return [cell.strip() for cell in line.strip('|').split('|')]
    raise AssertionError(f'Missing table row {label}')


class RolesDecisionGuards(unittest.TestCase):
    def test_create_authorizes_the_board_and_checks_fresh_identity(self):
        order = section('### D2. Order of checks and public outcomes')
        self.assertIn('board for each create', row(order, '`edit`')[-1])
        self.assertIn('Resolve creates against the board', row(order, '10')[1])
        self.assertIn('board permission for creates', row(order, '13')[1])
        self.assertIn('`expectedElementRevision: "0"`', order)
        self.assertIn('unused in both live records and tombstones', order)
        cases = section('### Abuse cases and expected outcomes')
        self.assertIn('first stroke on an empty', row(cases, '64')[1])
        self.assertIn('Allowed', row(cases, '64')[-1])
        self.assertIn('`CONFLICT`', row(cases, '65')[-1])

    def test_mixed_edit_checks_the_entire_compound(self):
        order = section('### D2. Order of checks and public outcomes')
        self.assertIn('every existing target and reference', row(order, '10')[1])
        self.assertIn('edit permission for every existing object changed', row(order, '13')[1])
        self.assertIn('references in the proposed final state', order)
        case = row(section('### Abuse cases and expected outcomes'), '66')
        self.assertIn('create and an update', case[1])
        for outcome in ('one revision', '`FORBIDDEN`', '`NOT_FOUND`', 'neither change'):
            self.assertIn(outcome, case[-1])

    def test_pending_request_match_follows_scope_and_authority(self):
        order = section('### D2. Order of checks and public outcomes')
        self.assertIn('requester', row(order, '10')[1])
        self.assertEqual(row(order, '10')[-1], '`NOT_FOUND`')
        self.assertIn('pending match in D5', row(order, '13')[1])
        grants = section('### D5. Temporary grants and request-to-draw')
        guard = next(line for line in grants.splitlines() if '`request.withdraw`' in line)
        for term in ('`request.approve`', '`request.deny`', 'requester', '`requestId`',
                     'current `modeEpoch`', 'active lineage', 'missing or replaced', '`CONFLICT`'):
            self.assertIn(term, guard)
        self.assertNotIn('`NOT_FOUND` for an unknown or foreign request', grants)
        cases = section('### Abuse cases and expected outcomes')
        self.assertEqual(row(cases, '19')[-1], '`NOT_FOUND`')
        self.assertIn('hidden', row(cases, '19')[1])
        self.assertIn('replacement', row(cases, '67')[-1])
        self.assertIn('`CONFLICT`', row(cases, '67')[-1])
        acceptance = section('### Acceptance tests the consumers must add (before the behaviour)')
        tenant = next(line for line in acceptance.splitlines() if line.startswith('- Cross-tenant'))
        self.assertIn('foreign and unknown `requestId`', tenant)
        self.assertIn('`CONFLICT`', tenant)

    def test_role_selectors_distinguish_absence_from_missing_evidence(self):
        setup = section('### D3. The first administrator and `/setup`')
        recovery = section('### D4. Changing and recovering mappings')
        cases = section('### Abuse cases and expected outcomes')
        self.assertIn('A malformed role ID gives `INVALID_MESSAGE` at D2 step 1', setup)
        self.assertIn('absent from the verified guild, return `NOT_FOUND`', setup)
        self.assertIn('Unavailable evidence gives `DEPENDENCY_UNAVAILABLE`', setup)
        self.assertIn('Apply D3 item 4 at both proposal and confirmation', recovery)
        missing = row(cases, '33')
        for scenario in ('setup', 'recovery', 'unknown', 'foreign'):
            self.assertIn(scenario, missing[1])
        self.assertEqual(missing[-1], '`NOT_FOUND` in every case. No command effects')
        self.assertIn('`INVALID_MESSAGE`', row(cases, '49')[-1])
        self.assertIn('`DEPENDENCY_UNAVAILABLE`', row(cases, '50')[-1])

    def test_encoded_size_precedes_schema_validation(self):
        order = section('### D2. Order of checks and public outcomes')
        _, check, outcome = row(order, '1')
        self.assertIn('encoded byte limit before parsing', check)
        self.assertIn('`PAYLOAD_TOO_LARGE` for excess bytes', outcome)
        self.assertIn('`INVALID_MESSAGE` for invalid schema or out-of-range fields', outcome)
        self.assertIn('`UNSUPPORTED_VERSION` for an unsupported version', outcome)
        cases = section('### Abuse cases and expected outcomes')
        self.assertEqual(row(cases, '21')[-1], '`INVALID_MESSAGE`')
        self.assertIn('`PAYLOAD_TOO_LARGE` before parsing', row(cases, '48')[-1])

    def test_retained_board_commands_stop_before_write_checks(self):
        order = section('### D2. Order of checks and public outcomes')
        steps = re.findall(r'^\| (\d+[a-z]?) \|', order, re.M)
        self.assertEqual(steps[steps.index('6'):steps.index('8') + 1], ['6', '7', '7a', '7b', '7c', '8'])
        _, lookup, result = row(order, '7a')
        self.assertIn('(guildId, boardId, lineageId, actorUserId, operationId)', lookup)
        self.assertIn('even for a retired lineage', lookup)
        self.assertIn('original receipt on a match', result)
        self.assertIn('`IDEMPOTENCY_CONFLICT` on a mismatch', result)
        self.assertIn('Stop without checking write permission', result)
        self.assertIn('Recheck current read authority at the serialized release fence', order)
        cases = section('### Abuse cases and expected outcomes')
        self.assertIn('lockdown', row(cases, '52')[1])
        self.assertIn('`IDEMPOTENCY_CONFLICT`', row(cases, '52')[-1])
        self.assertIn('neither receipt nor digest result', row(cases, '53')[-1])

    def test_board_receipt_miss_requires_coverage_before_lineage_rejection(self):
        order = section('### D2. Order of checks and public outcomes')
        _, check, result = row(order, '7b')
        self.assertIn('persisted receipt coverage', check)
        self.assertIn('unknown (`DEPENDENCY_UNAVAILABLE`)', result)
        self.assertIn('proven absence in an inactive lineage gives `LINEAGE_CHANGED`', result)
        self.assertIn('Only a new command in the active lineage proceeds to steps 7c–14', result)
        case = row(section('### Abuse cases and expected outcomes'), '54')
        self.assertIn('unrecognized lineage', case[1])
        self.assertIn('`DEPENDENCY_UNAVAILABLE`', case[-1])
        self.assertIn('`LINEAGE_CHANGED`', case[-1])

    def test_new_edits_check_generation_before_restrictions_and_targets(self):
        order = section('### D2. Order of checks and public outcomes')
        _, check, outcome = row(order, '7c')
        self.assertIn('For `edit` only', check)
        self.assertIn('expected policy generation equals the authoritative generation', check)
        self.assertIn('`POLICY_STALE`', outcome)
        self.assertIn('without resolving targets', outcome)
        self.assertIn('For control actions only', row(order, '12')[1])
        _, denial, result = row(order, '8')
        self.assertIn('restriction', denial)
        self.assertIn('emergency lockdown', denial)
        self.assertEqual(result, '`FORBIDDEN`')
        cases = section('### Abuse cases and expected outcomes')
        for number, transition in [('7', 'edit restriction'), ('8', 'emergency lockdown')]:
            with self.subTest(transition=transition):
                _, scenario, expected = row(cases, number)
                self.assertIn(transition, scenario)
                self.assertIn('keeps read', scenario)
                self.assertIn('old generation gives `POLICY_STALE`', expected)
                self.assertIn('current generation gives `FORBIDDEN`', expected)

    def test_policy_and_recovery_follow_the_verified_installation(self):
        mapping = section('### D1. Role mapping and capability union')
        self.assertIn('(guildId, installationId, roleId)', mapping)
        setup = section('### D3. The first administrator and `/setup`')
        self.assertIn('unique key on `(guildId, installationId)`', setup)
        self.assertIn('within 30 days', setup)
        self.assertIn('T1 and T2 verify current authority', setup)
        self.assertIn('fresh installation starts `unconfigured`', setup)
        recovery = section('### D4. Changing and recovering mappings')
        self.assertIn('one pending proposal per `(guildId, installationId)`', recovery)
        self.assertIn('inspect, cancel or confirm only within that installation', recovery)
        order = section('### D2. Order of checks and public outcomes')
        self.assertIn('retries to their original installation', order)
        self.assertIn('before policy lookup and again at commit and release', order)
        resume = row(section('### Abuse cases and expected outcomes'), '69')
        self.assertIn('Stay fenced with no setup until verified', resume[-1])
        self.assertIn('existing mappings and route `/setup` to recovery', resume[-1])
        probe = row(section('## Platform validation still pending'), 'U11')[-1]
        self.assertIn('only verified resumption preserves mappings', probe)
        t5 = next(line for line in section('## Needed from other parts').splitlines()
                  if line.startswith('- T5 '))
        self.assertIn('(guildId, installationId)', t5)
        self.assertIn('old purge', t5)
        self.assertNotIn('retained guild row keeps it', t5)

    def test_interrupted_purge_does_not_block_or_authorize_fresh_setup(self):
        cases = section('### Abuse cases and expected outcomes')
        _, scenario, expected = row(cases, '68')
        self.assertIn('Pause uninstall purge after 30 days', scenario)
        self.assertIn('same guild', scenario)
        self.assertIn('old administrator has no authority', expected)
        self.assertIn('initial setup succeeds once', expected)
        self.assertIn('purges only the old installation', expected)

    def test_grant_times_are_server_only(self):
        cases = section('### Abuse cases and expected outcomes')
        grants = section('### D5. Temporary grants and request-to-draw')
        self.assertIn('Reject any client expiry or clock field at D2 step 1 with `INVALID_MESSAGE`', grants)
        self.assertIn('The server sets `expiresAt = issuedAt + lifetime`', grants)
        invalid = row(cases, '10')
        for field in ('`expiresAt`', '`clock`'):
            self.assertIn(field, invalid[1])
        self.assertEqual(invalid[-1], '`INVALID_MESSAGE` at step 1. No grant or other command effects')
        valid = row(cases, '51')
        self.assertIn('10-minute lifetime', valid[1])
        self.assertIn('server transaction time', valid[-1])
        self.assertIn('`expiresAt = issuedAt + 10 minutes`', valid[-1])

    def test_one_server_observation_keeps_two_guild_validation_pending(self):
        evidence = section('## Evidence')
        limits = section('## Platform validation still pending')
        observation = section('### Observed once')
        decision = T2.split('### Decision record\n', 1)[1].split('\n## ', 1)[0]
        self.assertIn('These Python runs used only local fixtures', evidence)
        self.assertIn('limited evidence for U2 and U5', limits)
        self.assertIn('two controlled test guilds', limits)
        self.assertIn('26 December 2026', observation)
        self.assertIn('The script and its output are absent from the repository', observation)
        self.assertIn('two-guild validation remains pending', ' '.join(decision.split()))

    def test_pending_recovery_read_requires_current_guild_authority(self):
        order = section('### D2. Order of checks and public outcomes')
        self.assertEqual(row(order, '`recovery.inspect`')[1:], [
            'guild', '`configure`', 'pending proposal in this guild',
        ])
        self.assertIn('recheck `configure` in the verified guild at the serialized release fence', order)
        self.assertIn('strict evidence (D8)', order)
        recovery = section('### D4. Changing and recovering mappings')
        self.assertIn('`recovery.inspect`', recovery)
        self.assertIn('proposed administrator role IDs', recovery)
        cases = section('### Abuse cases and expected outcomes')
        self.assertIn('no proposal is pending at release', recovery)
        self.assertIn('cancelled or expires', row(cases, '59')[1])
        self.assertEqual(row(cases, '59')[-1], 'Return an empty result')
        for number, scenario, outcome in (
            ('55', 'without board access', 'proposed administrator role IDs'),
            ('56', 'loses `configure` before release', '`FORBIDDEN`'),
            ('57', 'foreign guild', '`NOT_FOUND`'),
            ('58', 'proposer without `configure`', '`FORBIDDEN`'),
        ):
            with self.subTest(case=number):
                _, request, result = row(cases, number)
                self.assertIn('`recovery.inspect`', request)
                self.assertIn(scenario, request)
                self.assertIn(outcome, result)
                if number != '55':
                    self.assertIn('no proposal data or existence signal', result)

    def test_eligible_proposer_can_cancel_without_configure(self):
        order = section('### D2. Order of checks and public outcomes')
        recovery = section('### D4. Changing and recovering mappings')
        self.assertEqual(row(order, '`recovery.cancel`')[1:], [
            'guild', '`configure`', 'pending proposal in this guild',
        ])
        self.assertEqual(row(order, '`recovery.withdraw`')[1:], [
            'guild', 'fresh Discord owner or Administrator evidence (D3 item 3)',
            "the actor's pending proposal in this guild",
        ])
        self.assertIn('checks Discord eligibility at step 9 before resolving the proposal', order)
        self.assertIn('checks the proposer at step 11', order)
        self.assertIn('The proposer can use `recovery.withdraw` without `configure`', recovery)
        for route in ('cancel', 'withdraw'):
            self.assertIn(f'POST /v1/guild/recovery/{route}', recovery)
        case = row(section('### Abuse cases and expected outcomes'), '39')
        self.assertIn('The pending proposal is cleared', case[-1])
        self.assertIn('a new proposal can be made', case[-1])
        self.assertIn('`FORBIDDEN`', row(section('### Abuse cases and expected outcomes'), '40')[-1])

    def test_setup_requires_guild_invocation_and_matching_installation(self):
        order = section('### D2. Order of checks and public outcomes')
        setup = section('### D3. The first administrator and `/setup`')
        self.assertIn('Before admission, require the signed guild invocation and installation checks of D3', order)
        self.assertIn('`context == 0`', setup)
        self.assertIn('`authorizing_integration_owners["0"]` must equal the signed `guild_id`', setup)
        case = row(section('### Abuse cases and expected outcomes'), '32')
        self.assertIn('mismatched guild installation', case[1])
        self.assertIn('no admission row', case[-1])
        probe = row(section('## Platform validation still pending'), 'U4')
        for scenario in (case[1], probe[-1]):
            self.assertIn('user-only installation with `guild_id` and `member`', scenario)

    def test_mapped_role_loss_revokes_even_with_read(self):
        grants = section('### D5. Temporary grants and request-to-draw')
        self.assertIn('removal of any mapped Discord role from a member', grants)
        self.assertIn('void all their active grants across the guild in the same transaction', grants)
        self.assertIn('even if another role preserves `read`', grants)
        case = row(section('### Abuse cases and expected outcomes'), '44')
        self.assertIn('loses writer but keeps viewer', case[1])
        self.assertIn('fresh edit at the new generation', case[1])
        self.assertIn('before expiry', case[1])
        self.assertIn('`FORBIDDEN`', case[-1])
        self.assertIn('every board', case[-1])

    def test_grant_eligibility_after_restriction(self):
        cases = section('### Abuse cases and expected outcomes')
        denied = row(cases, '20')
        self.assertIn('a `read` or `edit` restriction', denied[1])
        self.assertIn('`FORBIDDEN`', denied[-1])
        allowed = row(cases, '45')
        self.assertIn('only `moderate`', allowed[1])
        self.assertIn('another moderator', allowed[1])
        self.assertIn('Allowed', allowed[-1])
        self.assertIn('old grant stays revoked', allowed[-1])
        self.assertIn('A `moderate` restriction alone does not block a fresh grant or approval',
                      section('### D5. Temporary grants and request-to-draw'))

    def test_routine_mapping_changes_exclude_every_role_the_actor_holds(self):
        rule = section('### D4. Changing and recovering mappings')
        self.assertIn('Self-effect rule (D2 step 11)', rule)
        self.assertIn('every role ID whose mapping the command adds, changes or removes', rule)
        self.assertIn('If the actor holds any of those roles, reject the entire command with `FORBIDDEN`', rule)
        self.assertIn("even when the actor's capability union stays the same or shrinks", rule)
        cases = section('### Abuse cases and expected outcomes')
        self.assertIn('already holds a writer role', row(cases, '23')[1])
        self.assertIn('`FORBIDDEN`', row(cases, '23')[-1])
        self.assertIn('`FORBIDDEN` at step 11', row(cases, '24')[-1])
        duplicate = row(cases, '46')
        self.assertIn('holds administrator role A and viewer role B', duplicate[1])
        self.assertIn('remaps B to administrator', duplicate[1])
        self.assertIn('unheld role C', duplicate[1])
        self.assertEqual(duplicate[-1], '`FORBIDDEN`. Neither mapping changes. No command effects')
        self.assertIn('Allowed', row(cases, '47')[-1])

    def test_mapping_changes_void_grants_before_read_returns(self):
        grants = section('### D5. Temporary grants and request-to-draw')
        generation = section('### D7. Policy generation and immediate revocation')
        self.assertIn('A mapping change or recovery confirmation', grants)
        self.assertIn('in the same transaction across every board in the guild', grants)
        self.assertIn('whole replacement mapping set', grants)
        self.assertIn('cannot establish that the recipient retains mapped `read`, void their active grants', grants)
        self.assertIn('Restoring read never restores a voided grant', grants)
        self.assertIn('The guild generation advance fences those grant revocations on every affected board', generation)
        case = row(section('### Abuse cases and expected outcomes'), '41')
        self.assertIn('before the old grant expires', case[1])
        self.assertIn('fresh edit using the current generation', case[1])
        self.assertIn('`FORBIDDEN`', case[-1])
        self.assertIn('retains read through another role keeps their grant', case[-1])

    def test_restriction_targets_use_mapped_capabilities(self):
        order = section('### D2. Order of checks and public outcomes')
        restrictions = section('### D6. Restrictions and lockdown')
        self.assertNotIn('`restriction.apply`, `restriction.lift`', order)
        self.assertEqual(row(order, '`restriction.apply` for `read` or `edit`')[2:], [
            '`moderate`',
            'target is not the actor and its mapped union contains neither `moderate` nor `configure`',
        ])
        self.assertEqual(row(order, '`restriction.apply` for `moderate`')[2:], [
            '`configure`',
            'target is not the actor and its mapped union lacks `configure`',
        ])
        self.assertIn('before restrictions and grants', restrictions)
        self.assertIn('A `moderate` restriction therefore cannot make a mapped moderator eligible', restrictions)
        case42 = row(section('### Abuse cases and expected outcomes'), '42')
        self.assertIn('applies a `read` or `edit` restriction on a mapped moderator', case42[1])
        self.assertIn('moderator without `configure` attempts to lift', case42[1])
        self.assertIn('`FORBIDDEN`', case42[-1])
        self.assertIn('Allowed', row(section('### Abuse cases and expected outcomes'), '43')[-1])

    def test_configure_can_lift_existing_restrictions_on_promoted_distinct_targets(self):
        order = section('### D2. Order of checks and public outcomes')
        restrictions = section('### D6. Restrictions and lockdown')
        lift_re = row(order, '`restriction.lift` for `read` or `edit`')
        self.assertEqual(lift_re[1:3], ['board', '`moderate` or `configure`'])
        for phrase in (
            'target is not the actor',
            'without `configure`',
            'contains neither `moderate` nor `configure`',
            'a `configure` caller may lift any existing `read` or `edit` restriction on a distinct target '
            "regardless of the target's current mapped roles",
        ):
            self.assertIn(phrase, lift_re[3])
        lift_mod = row(order, '`restriction.lift` for `moderate`')
        self.assertEqual(lift_mod[1:3], ['board', '`configure`'])
        self.assertIn('target is not the actor', lift_mod[3])
        self.assertIn("regardless of the target's current mapped roles", lift_mod[3])
        self.assertNotIn('lacks `configure`', lift_mod[3])
        self.assertIn('`restriction.apply` for `read` or `edit` still requires `moderate`', order)
        for phrase in (
            'For lifting an existing restriction (`restriction.lift`)',
            'a caller with `configure` may lift any existing `read`, `edit` or `moderate` restriction '
            "on a distinct target (`target != actor`) regardless of the target's current mapped roles",
            'a caller acting on `moderate` without `configure` may lift only a `read` or `edit` restriction',
            'forbidding self-lift',
        ):
            self.assertIn(phrase, restrictions)
        case = row(section('### Abuse cases and expected outcomes'), '78')
        for phrase in (
            'indefinite `read` or `edit` restriction',
            'gains `Moderator` or `Administrator`',
            'indefinite `moderate` restriction',
            'gains `Administrator`',
            'Another administrator with `configure`',
            'lift their own restriction',
            '`moderate`-only caller',
        ):
            self.assertIn(phrase, case[1])
        for outcome in (
            'Allowed for the distinct `configure` caller',
            'advancing B',
            '`FORBIDDEN` for self-lift (`target == actor`)',
            'for the `moderate`-only caller',
            'restriction active and B unchanged',
        ):
            self.assertIn(outcome, case[-1])

    def test_adr_index_lists_each_record_once_in_numeric_order(self):
        records = sorted(path.name[:4] for path in (ROOT / 'docs/adr').glob('[0-9][0-9][0-9][0-9]-*.md'))
        table = INDEX.split('## ADR index', 1)[1].split('| Number |', 1)[1]
        entries = []
        for line in table.splitlines()[2:]:
            if not line.startswith('|'):
                break
            entries.append(line.split('|')[1].strip())
        self.assertEqual(entries, [f'`{number}`' for number in records])

    def test_adr_index_and_workstream_use_the_current_decision(self):
        entry = row(INDEX, '`0110`')
        self.assertIn('0110-roles-permissions-onboarding.md', entry[1])
        self.assertIn('once merged', entry[2])
        self.assertIn('#66', entry[3])
        self.assertIn('#67', entry[3])
        self.assertIn('through `/setup`', ' '.join(T2.split()))

    def test_related_decisions_match_the_adr_index(self):
        related = section('### Related decisions')
        for number in ('0100', '0120', '0200', '0202', '0301'):
            link = row(INDEX, f'`{number}`')[1].split('](')[1]
            self.assertIn(f'[ADR {number}]({link}', related)
            self.assertNotIn(f'ADR {number} (', related)
        self.assertNotIn('pending and not yet merged', related)
        self.assertNotRegex(INDEX, r'(?m)^(<<<<<<<|=======|>>>>>>>)')

    def test_identity_fence_covers_delayed_losses_and_signed_commands(self):
        evidence = section('### D8. Evidence freshness and Discord privileges')
        self.assertIn('publish losses and conflicts before discarding a delayed reply', evidence)
        self.assertIn('compatible source versions', evidence)
        self.assertIn('all control actions', evidence)
        self.assertIn('strict evidence of current Administrator permission',
                      section('### D3. The first administrator and `/setup`'))
        self.assertIn('losses and conflicts', row(section('### Abuse cases and expected outcomes'), '16')[-1])

    def test_moderated_requests_and_lockdown_cleanup(self):
        grants = section('### D5. Temporary grants and request-to-draw')
        self.assertIn('only in `moderated` mode', grants)
        self.assertIn('no moderator authority and no active grant', grants)
        self.assertIn('clears any pending request for the recipient', grants)
        self.assertIn('clears all pending requests and voids all active grants in its scope in the same commit',
                      section('### D6. Restrictions and lockdown'))

    def test_member_erasure_preserves_generation_order(self):
        rule = section('### D7. Policy generation and immediate revocation')
        self.assertNotIn('Component counters are never deleted', rule)
        self.assertIn('F = max(F, M + 1)', rule)
        self.assertIn('erase the member link in the same transaction', rule)
        self.assertIn('Initialize each new M from the current guild floor F, including on rejoin', rule)
        self.assertIn('strictly above every prior M in the guild', rule)
        self.assertIn('raise each surviving M to at least F', rule)
        self.assertIn('independent of the backup', rule)
        self.assertIn('keep the restore isolated', rule)
        handoffs = section('## Needed from other parts')
        t5 = next(line for line in handoffs.splitlines() if line.startswith('- T5 '))
        self.assertNotIn('never deleted', t5)
        self.assertIn('guild floor F', t5)
        self.assertIn('D7', t5)
        acceptance = section('### Acceptance tests the consumers must add (before the behaviour)')
        self.assertIn('restore a backup taken before deletion', acceptance)
        self.assertIn('pre-deletion commands', acceptance)

    def test_fixture_handoff_distinguishes_departure_from_hidden_scope(self):
        differences = section('### Differences from existing material')
        self.assertNotIn("fixture's outcomes are unchanged", differences)
        self.assertIn('fixture returns `NOT_FOUND` for verified guild departure', differences)
        self.assertIn('end the existing session and return `UNAUTHENTICATED` at step 2', differences)
        self.assertIn('a non-member interaction and a hidden board still return `NOT_FOUND` at step 5',
                      differences)

    def test_session_removal_is_decided_in_the_check_order(self):
        order = ' '.join(section('### D2. Order of checks and public outcomes').split())
        self.assertIn('When verified evidence shows loss of guild membership or access to the session channel, '
                      'end the session and return `UNAUTHENTICATED` at step 2.', order)
        self.assertIn('Step 5 still returns `NOT_FOUND` for a hidden board and for an interaction '
                      'from a caller who is no longer a member.', order)
        self.assertIn('The guild is the signed `guild_id`.', order)

    def test_evidence_classes_and_scope_are_decided_in_d8(self):
        evidence = ' '.join(section('### D8. Evidence freshness and Discord privileges').split())
        self.assertIn('send each required Discord lookup after the action request arrived, '
                      'without using cached evidence or joining an in-flight lookup.', evidence)
        self.assertIn('Set its deadline from the observation time plus the configured validity window.',
                      evidence)
        self.assertIn('The configured validity window is capped at 60 seconds and defaults to 60 seconds.',
                      evidence)
        self.assertIn('Evidence expires at its deadline.', evidence)
        self.assertIn('Unknown or expired evidence gives `DEPENDENCY_UNAVAILABLE`.', evidence)
        self.assertIn('Request only the `identify` user OAuth scope. '
                      'The server uses the bot to obtain membership, role and channel-access evidence.', evidence)

    def test_transport_distinguishes_commands_from_discord_envelopes(self):
        order = section('### D2. Order of checks and public outcomes')
        self.assertIn('Reject unknown fields', row(order, '1')[1])
        self.assertIn('ignores unknown additive Discord fields', order)
        self.assertIn('conceal step 6 board read denials as `NOT_FOUND`', order)
        self.assertIn('same generic ephemeral denial as for missing boards', order)

    def test_setup_uses_only_server_role_evidence(self):
        setup = section('### D3. The first administrator and `/setup`')
        self.assertIn('at admission and commit', setup)
        self.assertIn('Ignore interaction `member.permissions` and `data.resolved.roles`', setup)
        self.assertIn('server-fetched role definitions as `BigInt`', setup)
        self.assertNotIn('at issuance', setup)

    def test_guild_outcome_visibility_and_creation_follow_0120(self):
        order = section('### D2. Order of checks and public outcomes')
        for rule in ('(guildId, actorUserId, kind, operationId)',
                     'before receipt lookup and again at serialized release',
                     'mapping set, mapping remove and recovery cancel require `configure`',
                     'withdrawal and `/setup` require current D3 item 3 eligibility',
                     'independent of the current proposal or mapping',
                     'require current board read on the frozen target'):
            self.assertIn(rule, order)

    def test_guild_lockdown_outcome_visibility(self):
        order = section('### D2. Order of checks and public outcomes')
        mutations = order.split('For guild mutations,', 1)[1].split('\n\n', 1)[0]
        self.assertIn("original actor's own board-free outcome", mutations)
        self.assertIn('before receipt lookup and again at serialized release', mutations)
        self.assertIn('Guild `lockdown.engage` and `lockdown.lift` require current `configure` '
                      'regardless of lockdown state', mutations)
        self.assertIn('Only a proven miss proceeds', mutations)

    def test_guild_lockdown_first_commit_retry_and_revocation(self):
        cases = section('### Abuse cases and expected outcomes')
        _, scenario, result = row(cases, '72')
        self.assertIn('guild `lockdown.engage` and `lockdown.lift`', scenario)
        self.assertIn('proven miss', scenario)
        self.assertIn('retry after the state changes', scenario)
        self.assertIn('original receipt', result)
        self.assertIn('one G advance and one audit event', result)
        _, scenario, result = row(cases, '73')
        self.assertIn('lose `configure` before lookup or after lookup but before release', scenario)
        self.assertIn('no receipt access', result)
        self.assertIn('`FORBIDDEN`', result)
        self.assertIn('no disclosure', result)
        self.assertIn('earlier commit stands', result)

    def test_denied_interaction_admission_is_private_and_frozen(self):
        order = ' '.join(section('### D2. Order of checks and public outcomes').split())
        self.assertIn('require current scoped read before first admission', order)
        self.assertIn('Failed scope or continuity checks leave no new admission row', order)
        self.assertNotIn('record first admission before the current-read check', order)
        self.assertIn('Retries keep the original binding.', order)
        self.assertIn('Failed authentication or provenance creates no admission row.', order)
        self.assertIn('Current read authority is required to disclose a protected receipt or digest conflict.', order)
        self.assertIn('A later denial may retain the private binding and ADR 0120 reply delivery metadata only within their retention limits.', order)
        for heading in ('### Abuse cases and expected outcomes', '### Failure behaviour',
                        '### Acceptance tests the consumers must add (before the behaviour)'):
            with self.subTest(heading=heading):
                self.assertIn('admission', section(heading))

    def test_presentation_changes_use_presentation_epoch_not_component_b(self):
        generation = section('### D7. Policy generation and immediate revocation')
        b_line = next(line for line in generation.splitlines() if line.startswith('- B: '))
        self.assertNotIn('mode, presenter and lock changes', b_line)
        self.assertIn('mode and lock changes (T6)', b_line)
        self.assertIn('do not advance B or `policyGeneration`', b_line)
        self.assertIn("ADR 0202's separate `presentationEpoch`", b_line)
        differences = section('### Differences from existing material')
        self.assertNotIn('policy_generation', differences)
        self.assertIn('`presentationEpoch`', differences)
        handoffs = section('## Needed from other parts')
        t6 = next(line for line in handoffs.splitlines() if line.startswith('- T6.'))
        self.assertNotIn('policy_generation', t6)
        self.assertIn('`policyGeneration` as component B', t6)
        self.assertIn('`presentationEpoch`', t6)
        case = row(section('### Abuse cases and expected outcomes'), '60')
        self.assertIn('expectedPolicyGeneration = G + B + M', case[1])
        self.assertIn('presenter', case[1])
        self.assertIn('`presentationEpoch`', case[-1])
        self.assertIn('edit succeeds', case[-1])
        adr_0202 = (ROOT / 'docs/adr/0202-modes-and-presentation.md').read_text(encoding='utf-8')
        self.assertIn('without incrementing `policyGeneration`', adr_0202)

    def test_t6_board_controls_and_policy_inspect_require_moderate(self):
        order = section('### D2. Order of checks and public outcomes')
        self.assertNotIn('"moderator or administrator"', ADR)
        self.assertNotIn('as T6 requires', ADR)
        self.assertEqual(
            row(order, '`mode.set`, `presenter.set`, `presenter.stop`, `board.lock`, `board.unlock`')[1:],
            ['board', '`moderate`', 'ADR 0202 (T6) rules'],
        )
        self.assertEqual(
            row(order, '`policy.inspect` (active grants, pending draw requests, restrictions)')[1:],
            ['board', '`moderate`', 'none'],
        )
        self.assertIn('recheck that capability alongside current read authority at the serialized release fence',
                      order)
        self.assertIn(
            '`moderate` or `configure` suffices only for engaging a board lockdown (`lockdown.engage`) '
            'and lifting a `read` or `edit` restriction (`restriction.lift`',
            order,
        )
        self.assertIn('`configure` alone is denied (`FORBIDDEN`)', order)
        differences = section('### Differences from existing material')
        self.assertNotIn('shared board controls', differences)
        handoffs = section('## Needed from other parts')
        t6 = next(line for line in handoffs.splitlines() if line.startswith('- T6.'))
        self.assertNotIn('`moderate`-or-`configure`', t6)
        self.assertIn('`moderate` (`canModerateBoard`)', t6)
        case = row(section('### Abuse cases and expected outcomes'), '61')
        self.assertIn('without `moderate`', case[1])
        for action in ('`mode.set`', '`presenter.set`', '`board.lock`', '`board.unlock`', '`policy.inspect`'):
            self.assertIn(action, case[1])
        self.assertIn('`FORBIDDEN`', case[-1])
        self.assertIn('no state change or queue disclosure', case[-1])

    def test_initial_setup_preserves_member_generation(self):
        api = (ROOT / 'docs/adr/0120-api-and-bot.md').read_text(encoding='utf-8')
        binding = next(line for line in api.splitlines() if 'durably freeze' in line
                       and 'observedPolicyGeneration' in line)
        self.assertNotIn('0 for an unconfigured guild', binding)
        self.assertIn('G + M for guild actions including initial `/setup`', binding)
        generation = section('### D7. Policy generation and immediate revocation')
        self.assertIn('freeze G + M at admission', generation)
        self.assertIn('compare it with the current G + M at step 12', generation)
        setup = section('### D3. The first administrator and `/setup`')
        self.assertIn('sets G to 1 without resetting M', setup)
        self.assertIn('frozen stage check precedes step 12 and returns `CONFLICT`', setup)
        case = row(section('### Abuse cases and expected outcomes'), '70')
        self.assertIn('channel access', case[1])
        self.assertIn('G = 0 and M = 2', case[1])
        self.assertIn('Freeze 2', case[-1])
        self.assertIn('setup succeeds', case[-1])
        self.assertIn('`POLICY_STALE`', case[-1])
        self.assertIn('no mappings', case[-1])

    def test_direct_grant_cannot_replace_an_active_grant(self):
        modes = (ROOT / 'docs/adr/0202-modes-and-presentation.md').read_text(encoding='utf-8')
        transition = row(modes, '`moderated` (`NoRequestOrGrant` / `RequestPending`)')
        self.assertIn('Direct grant', transition[1])
        grants = section('### D5. Temporary grants and request-to-draw')
        self.assertIn('only from `NoRequestOrGrant` or `RequestPending`', grants)
        self.assertIn('reject a new `grant.issue` with `CONFLICT` at step 13', grants)
        self.assertNotIn('replaces it in the same commit', grants)
        case = row(section('### Abuse cases and expected outcomes'), '71')
        self.assertIn('five minutes left', case[1])
        self.assertIn('`CONFLICT`', case[-1])
        self.assertIn('deadline and B stay unchanged', case[-1])
        self.assertIn('after revocation or at expiry', case[-1])

    def test_grant_revoke_requires_moderate_on_distinct_target(self):
        order = section('### D2. Order of checks and public outcomes')
        self.assertEqual(row(order, '`grant.revoke`')[1:], [
            'board',
            '`moderate`',
            'grant in this board; recipient is not the actor (`target != actor`)',
        ])
        self.assertNotIn("one's own request, grant or recovery proposal", row(order, '11')[1])
        self.assertNotIn('alternatives for grant revocation', order)
        grants = section('### D5. Temporary grants and request-to-draw')
        self.assertNotIn('The recipient may revoke their own grant', grants)
        self.assertIn('`target != actor`', grants)
        self.assertIn('cannot revoke their own grant', grants)
        self.assertIn('`FORBIDDEN` with no state change or generation advance', grants)
        differences = section('### Differences from existing material')
        self.assertNotIn('grant revocation', differences)
        cases = section('### Abuse cases and expected outcomes')
        non_mod = row(cases, '62')
        self.assertIn('without `moderate`', non_mod[1])
        self.assertIn('`grant.revoke`', non_mod[1])
        self.assertIn('`FORBIDDEN` at step 9', non_mod[-1])
        self.assertIn('B is unchanged', non_mod[-1])
        mod_self = row(cases, '63')
        self.assertIn('moderator holding an active draw grant', mod_self[1])
        self.assertIn('`grant.revoke`', mod_self[1])
        self.assertIn('`FORBIDDEN` at step 11', mod_self[-1])
        self.assertIn('Allowed for the other moderator', mod_self[-1])

    def test_any_role_set_change_advances_member_generation_without_expanding_grant_voiding(self):
        identity = (ROOT / 'docs/adr/0100-identity-membership-sessions.md').read_text(encoding='utf-8')
        self.assertIn('A member removal or role change bumps the member generation', identity)
        generation = section('### D7. Policy generation and immediate revocation')
        m_line = next(line for line in generation.splitlines() if line.startswith('- M: '))
        self.assertNotIn('set of mapped roles', m_line)
        self.assertIn("changes that member's Discord role set (including unmapped roles", m_line)
        self.assertIn("D5's separate mapped-role rule continues to govern voiding grants", m_line)
        grants = section('### D5. Temporary grants and request-to-draw')
        self.assertIn('removal of any mapped Discord role from a member', grants)
        self.assertIn(
            'Changes to unmapped roles alone advance M (D7) without voiding grants under this rule',
            grants,
        )
        cases = section('### Abuse cases and expected outcomes')
        mapping_case = row(cases, '74')
        for phrase in ('unheld, unmapped role', 'adds U', 'removes U', 'both observations commit'):
            self.assertIn(phrase, mapping_case[1])
        for outcome in (
            'advances M',
            'Step 11 passes again',
            'step 12 returns `POLICY_STALE`',
            'no mapping change or command effects',
            'fresh command at the current G + M is allowed',
        ):
            self.assertIn(outcome, mapping_case[-1])
        grant_case = row(cases, '75')
        for phrase in ('active draw grant', 'unmapped Discord role', 'all mapped roles unchanged'):
            self.assertIn(phrase, grant_case[1])
        for outcome in (
            'advances M without voiding the grant under D5',
            '`POLICY_STALE`',
            'fresh edit at the new generation is allowed',
        ):
            self.assertIn(outcome, grant_case[-1])

    def test_edit_authorization_uses_mode_aware_matrix_a(self):
        modes = (ROOT / 'docs/adr/0202-modes-and-presentation.md').read_text(encoding='utf-8')
        writer_matrix_row = row(
            modes,
            'Writer (mapped T2 edit capability, no moderator authority or active grant)',
        )
        self.assertEqual(writer_matrix_row[1:4], ['**Allow**', '**Deny** (`FORBIDDEN`)', '**Deny** (`FORBIDDEN`)'])
        self.assertNotIn('modeAllowsEdit', ADR)
        constraints = section('## Question and constraints')
        self.assertIn('ADR 0202 Matrix A', constraints)
        self.assertIn('`open`, `moderated`, `locked`', constraints)
        order = section('### D2. Order of checks and public outcomes')
        step13 = row(order, '13')[1]
        for phrase in (
            'ADR 0202 Matrix A',
            '`open` mode, mapped `edit` (grants are inactive)',
            '`moderated` mode, either both effective `moderate` (no `moderate` restriction) and mapped `edit`',
            'valid active grant (D5) for `(guildId, boardId, lineageId, modeEpoch)`',
            '`locked` mode, deny all edits',
        ):
            self.assertIn(phrase, step13)
        edit_needs = row(order, '`edit`')[2]
        self.assertNotEqual(edit_needs, 'mapped `edit`, or a valid grant')
        for phrase in (
            'ADR 0202 Matrix A',
            '`open` needs mapped `edit` (grants inactive)',
            '`moderated` needs effective `moderate` and mapped `edit`, or a valid active grant for `(guildId, boardId, lineageId, modeEpoch)`',
            '`locked` denies all',
        ):
            self.assertIn(phrase, edit_needs)
        differences = section('### Differences from existing material')
        self.assertIn('mode-aware edit rule', differences)
        self.assertIn('ADR 0202 Matrix A', differences)
        handoffs = section('## Needed from other parts')
        t6 = next(line for line in handoffs.splitlines() if line.startswith('- T6.'))
        self.assertIn('active board mode (`open`, `moderated` or `locked`)', t6)
        self.assertIn("ADR 0202 Matrix A's mode-aware edit rule", t6)
        cases = section('### Abuse cases and expected outcomes')
        writer_case = row(cases, '76')
        for phrase in (
            'mapped `Writer`',
            'no `moderate`',
            'no active grant',
            '`Writer`+`Administrator`',
            '`moderated` mode',
        ):
            self.assertIn(phrase, writer_case[1])
        for outcome in (
            '`FORBIDDEN` at step 13',
            'no command effects',
            'Allowed in `open` mode',
            'granted viewer and an unrestricted `Moderator`+`Writer` are allowed in `moderated` mode',
            'all are `FORBIDDEN` in `locked` mode',
        ):
            self.assertIn(outcome, writer_case[-1])
        restricted_mod_case = row(cases, '77')
        for phrase in (
            '`Moderator`+`Writer`',
            'active `moderate` restriction',
            'no active grant',
            '`moderated` mode',
        ):
            self.assertIn(phrase, restricted_mod_case[1])
        for outcome in (
            '`FORBIDDEN` at step 13',
            'no command effects',
            'valid active grant in `moderated` mode',
            'without a grant in `open` mode',
        ):
            self.assertIn(outcome, restricted_mod_case[-1])


if __name__ == '__main__':
    unittest.main()
