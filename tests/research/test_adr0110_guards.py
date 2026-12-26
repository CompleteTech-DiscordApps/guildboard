"""Check consistency of ADR 0110 before its runtime consumers exist."""
from pathlib import Path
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

    def test_eligible_proposer_can_cancel_without_configure(self):
        order = section('### D2. Order of checks and public outcomes')
        recovery = section('### D4. Changing and recovering mappings')
        self.assertEqual(row(order, '`recovery.cancel`')[1:], [
            'guild',
            '`configure`, or fresh Discord owner or Administrator evidence (D3 items 1 to 3)',
            'pending proposal in this guild. The Discord eligibility path is limited to its proposer',
        ])
        self.assertIn('checks either form of eligibility at step 9 before resolving the proposal', order)
        self.assertIn('checks the proposer at step 11', order)
        self.assertIn('The proposer can use `recovery.cancel` without `configure`', recovery)
        case = row(section('### Abuse cases and expected outcomes'), '39')
        self.assertIn('The pending proposal is cleared', case[-1])
        self.assertIn('a new proposal can be made', case[-1])
        self.assertIn('`FORBIDDEN`', row(section('### Abuse cases and expected outcomes'), '40')[-1])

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
        self.assertEqual(row(order, '`restriction.apply`, `restriction.lift` for `read` or `edit`')[2:], [
            '`moderate`',
            'target is not the actor and its mapped union contains neither `moderate` nor `configure`',
        ])
        self.assertEqual(row(order, '`restriction.apply`, `restriction.lift` for `moderate`')[2:], [
            '`configure`',
            'target is not the actor and its mapped union lacks `configure`',
        ])
        self.assertIn('before restrictions and grants', restrictions)
        self.assertIn('A `moderate` restriction therefore cannot make a mapped moderator eligible', restrictions)
        self.assertIn('`FORBIDDEN`', row(section('### Abuse cases and expected outcomes'), '42')[-1])
        self.assertIn('Allowed', row(section('### Abuse cases and expected outcomes'), '43')[-1])

    def test_adr_index_and_workstream_use_the_current_decision(self):
        entry = row(INDEX, '`0110`')
        self.assertIn('0110-roles-permissions-onboarding.md', entry[1])
        self.assertIn('once merged', entry[2])
        self.assertIn('#66', entry[3])
        self.assertIn('#67', entry[3])
        self.assertIn('through `/setup`', ' '.join(T2.split()))


if __name__ == '__main__':
    unittest.main()
