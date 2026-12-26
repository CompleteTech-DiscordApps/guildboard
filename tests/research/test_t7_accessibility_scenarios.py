"""Guard the input-specific instructions in the T7 manual scenarios."""
from pathlib import Path
import unittest

GUIDE = (Path(__file__).resolve().parents[2] / 'docs/verification/t7-accessibility-scenarios.md').read_text()


def scenario(identifier):
    return next(line for line in GUIDE.splitlines() if line.startswith(f'| {identifier}'))


class ManualScenarioGuards(unittest.TestCase):
    def test_each_case_and_viewer_skip_trial_start_without_a_fragment(self):
        self.assertIn('open the fixture URL in a fresh tab', GUIDE)
        self.assertIn('only the specified query and no fragment', GUIDE)
        viewer = scenario('K2 / SR2:')
        self.assertIn('fresh tab with `?mode=viewer` and no fragment', viewer)
        for case in ('K2 / SR2:', 'K6 / SR6:', 'K8 / P8:'):
            self.assertNotIn('reload', scenario(case).lower())

    def test_keyboard_and_pointer_focus_expectations_are_distinct(self):
        edit = scenario('K1 / P1:')
        for phrase in ('For K1, confirm visible focus', 'For P1, verify each action works with one pointer',
                       'record any unexpected focus movement', 'a pointer click need not show a focus indicator'):
            self.assertIn(phrase, edit)
        motion = scenario('K8 / P8:')
        self.assertIn('visible focus during keyboard navigation', motion)
        self.assertIn('a pointer click need not show a focus indicator', motion)

    def test_viewer_navigation_distinguishes_tab_skip_and_browse(self):
        viewer = scenario('K2 / SR2:')
        self.assertIn('Tab through **Skip to note editor**, **Board details**, **Note text**, '
                      '**Horizontal position** and **Save note** in that order', viewer)
        self.assertIn('activate **Skip to note editor** to focus the **Note editor** heading', viewer)
        self.assertIn('check **Accepted note** as visible content', viewer)
        self.assertIn('use heading or browse navigation to read **Accepted note**', viewer)


if __name__ == '__main__':
    unittest.main()
