"""Synthetic checks for the participant undo and history walkthrough."""
from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[2]
DOCUMENT = ROOT / 'docs/verification/t13-undo-recovery.md'


class UndoRecoveryWalkthrough(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.text = DOCUMENT.read_text(encoding='utf-8')

    def test_walkthrough_links_required_guidance(self):
        self.assertRegex(self.text, r'\]\(\.\./board-user-guide\.md(?:#[^)]+)?\)')
        self.assertRegex(self.text, r'\]\(\.\./adr/0120-api-and-bot\.md(?:#[^)]+)?\)')
        self.assertRegex(self.text, r'\]\(\.\./specifications/GB-T5-S1-persistence-recovery-contract\.md(?:#[^)]+)?\)')

    def test_timeline_covers_the_uncertain_shared_edit_sequence(self):
        timeline = self.text.split('## Timeline', 1)[1].split('\n## ', 1)[0]
        ordered = [
            r'\*\*Tentative local change\.',
            r'\*\*Confirmed acceptance\.',
            r'\*\*Another person edits later\.',
            r'\*\*The target is deleted\.',
            r'\*\*Lost response\.',
        ]
        positions = [re.search(item, timeline).start() for item in ordered]
        self.assertEqual(positions, sorted(positions))

    def test_discards_undo_and_history_help_are_distinct(self):
        lower = self.text.lower()
        self.assertIn('discard a draft', lower)
        self.assertIn('ask to undo an accepted change', lower)
        self.assertIn('request help with board history', lower)
        self.assertRegex(lower, r'discarding a\s+draft does not reverse an accepted operation')

    def test_conflicts_do_not_overwrite_or_resurrect(self):
        self.assertRegex(self.text.lower(), r'(?s)later edit.{0,280}(?:conflict|refus)')
        self.assertRegex(self.text.lower(), r'(?s)target is deleted.{0,280}(?:not make that deleted identity live|new identity)')
        self.assertIn('no overwrite', self.text.lower())
        self.assertIn('no resurrection', self.text.lower())

    def test_lost_response_never_claims_saved_without_receipt(self):
        self.assertIn('lost response', self.text.lower())
        self.assertRegex(self.text.lower(), r'(?s)lost response.{0,300}(?:unknown|unresolved)')
        self.assertIn('not “saved”', self.text.lower())
        self.assertIn('no false save confirmation', self.text.lower())

    def test_lost_undo_does_not_freeze_later_accepted_state(self):
        lost_response = self.text.split('**Lost response.**', 1)[1].split('\n\n## ', 1)[0].lower()
        self.assertIn("that undo operation's outcome as unresolved", lost_response)
        self.assertIn('does not freeze other', lost_response)
        self.assertIn('authorized accepted events in', lost_response)
        self.assertIn('current lineage', lost_response)
        self.assertIn('settles only the original undo operation', lost_response)

        cases = self.text.split('## Synthetic case expectations', 1)[1].split('\n## ', 1)[0].lower()
        self.assertIn('restore or later accepted edit arrives while the undo response is lost', cases)
        self.assertIn('apply ordered authorized updates', cases)
        self.assertIn('no frozen or stale accepted view', cases)

    def test_viewer_and_access_loss_branches_keep_authority_server_side(self):
        self.assertIn('viewer branch', self.text.lower())
        self.assertIn('access-loss branch', self.text.lower())
        self.assertRegex(self.text.lower(), r'(?s)viewer branch.{0,400}(?:cannot|no write|read-only)')
        self.assertRegex(self.text.lower(), r'(?s)access-loss branch.{0,400}(?:stop submitting edits|refuse further writes)')

    def test_keyboard_path_is_labeled_as_a_local_alternative(self):
        self.assertIn('Keyboard alternative', self.text)
        self.assertIn('Tab', self.text)
        keyboard = self.text.split('## Keyboard alternative', 1)[1].split('\n## ', 1)[0].lower()
        self.assertIn('enter removed the edit and moved', keyboard)
        self.assertIn('focus to the page body', keyboard)
        self.assertIn('space kept the scene and undo focus without undoing', keyboard)
        self.assertRegex(keyboard, r'activation and focus\s+behavior is tested')
        self.assertNotIn('standard keyboard action', keyboard)
        self.assertIn('the keyboard path remains unverified until the product', keyboard)
        self.assertIn('do not establish support across browsers', keyboard)
        self.assertIn('assistive technologies, or screen readers', keyboard)

    def test_unproven_runtime_claims_are_explicit(self):
        self.assertIn('Unresolved behavior', self.text)
        self.assertRegex(self.text.lower(), r'(?s)synthetic.{0,200}(?:does not|cannot).{0,200}(?:prove|verify)')


if __name__ == '__main__':
    unittest.main()
