"""Check static forced-colors review cases against the T7 shell fixture.

These checks read source markup and CSS. They do not render system colors or
establish browser, device, keyboard, or assistive-technology behavior.
"""
from html.parser import HTMLParser
from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[2]
FIXTURE = ROOT / 'research-fixtures/t7-shell/index.html'
GUIDE = ROOT / 'docs/verification/t7-forced-colors.md'


class Fixture(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.elements = []
        self.styles = []
        self.in_style = False

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        self.elements.append((tag, attrs))
        if tag == 'style':
            self.in_style = True
            self.styles.append('')

    def handle_endtag(self, tag):
        if tag == 'style':
            self.in_style = False

    def handle_data(self, data):
        if self.in_style:
            self.styles[-1] += data


def evidence_errors(markup, guide):
    """Return missing source anchors required by the documented review."""
    parsed = Fixture()
    parsed.feed(markup)
    ids = {attrs.get('id'): (tag, attrs) for tag, attrs in parsed.elements if attrs.get('id')}
    text = ' '.join(markup.split())
    css = '\n'.join(parsed.styles)
    errors = []

    def require(condition, name):
        if not condition:
            errors.append(name)

    require('forced-colors: active' in css, 'forced-colors media query')
    for prop, value in (
        ('--surface', 'Canvas'), ('--backdrop', 'Canvas'),
        ('--text', 'CanvasText'), ('--muted', 'CanvasText'),
        ('--accent', 'ButtonFace'), ('--on-accent', 'ButtonText'),
        ('--focus', 'Highlight'), ('--border', 'ButtonText'),
        ('--error', 'CanvasText'),
    ):
        require(re.search(rf'{re.escape(prop)}\s*:\s*{value}\s*;', css) is not None,
                f'forced-colors mapping {prop}={value}')

    for selector, declaration in (
        (':focus-visible, #object-editor:focus', 'outline: var(--focus-width) solid var(--focus)'),
        ('.panel, dialog', 'border: 1px solid var(--border)'),
        ('[aria-invalid="true"]', 'border-color: var(--error)'),
        ('#save-error, #details-error', 'color: var(--error)'),
        ('button[aria-disabled="true"], #save[aria-disabled="true"], input[readonly]',
         'background: var(--backdrop)'),
    ):
        require(selector in css and declaration in css,
                f'style rule {selector} {declaration}')

    for identifier, tag, attribute, value in (
        ('save-status', 'p', 'role', 'status'),
        ('save-error', 'p', 'role', 'alert'),
        ('details-status', 'p', 'role', 'status'),
        ('details-error', 'p', 'role', 'alert'),
        ('note-text', 'input', 'type', 'text'),
        ('note-x', 'input', 'type', 'number'),
        ('save', 'button', 'type', 'submit'),
        ('details-dialog', 'dialog', 'aria-labelledby', 'details-title'),
        ('details-close', 'button', 'autofocus', None),
        ('skip-to-object', 'a', 'href', '#object-editor'),
    ):
        element = ids.get(identifier)
        valid = bool(element and element[0] == tag and
                     (attribute in element[1] if value is None else element[1].get(attribute) == value))
        require(valid, f'markup #{identifier} {attribute}={value}')

    for identifier in ('note-text', 'note-x'):
        element = ids.get(identifier)
        require(bool(element and 'readonly' in element[1]),
                f'markup #{identifier} readonly cue')
    require('input.setAttribute("aria-invalid", "true")' in markup and
            'input.setAttribute("aria-describedby", error.id)' in markup,
            'invalid field programmatic cues')
    for phrase in (
        'View only. Editing requires the editor role.',
        'Saved revision ',
        'Waiting for a simulated receipt.',
        'Connection interrupted. Save outcome unknown.',
        'Board unavailable.',
        'Enter 1 to 80 characters of note text.',
        'Enter a whole-number position from 0 to 100.',
    ):
        require(phrase in markup, f'feedback text {phrase}')

    for phrase in (
        'outline', 'invalid', 'Viewer', 'unavailable', 'simulated receipt',
        'keyboard-only', 'system colors', 'aria-describedby',
    ):
        require(phrase.casefold() in guide.casefold(), f'worksheet coverage {phrase}')
    require('The unavailable fixture says “Board unavailable.”' in guide,
            'worksheet unavailable fixture status text')

    return errors


class ForcedColorsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.markup = FIXTURE.read_text(encoding='utf-8')
        cls.guide = GUIDE.read_text(encoding='utf-8') if GUIDE.exists() else ''

    def test_documented_cases_match_fixture_source(self):
        self.assertEqual(evidence_errors(self.markup, self.guide), [])

    def test_mutations_detect_loss_of_color_independent_cues(self):
        cases = (
            ('id="save-error" role="alert"', 'id="save-error"', 'markup #save-error role=alert'),
            ('id="save-status" tabindex="-1" role="status"',
             'id="save-status" tabindex="-1"', 'markup #save-status role=status'),
            ('readonly id="note-text" type="text" required',
             'id="note-text" type="text" required', 'markup #note-text readonly cue'),
            ('input.setAttribute("aria-describedby", error.id);',
             'input.removeAttribute("aria-describedby");', 'invalid field programmatic cues'),
            ('View only. Editing requires the editor role.',
             'Editing requires the editor role.', 'feedback text View only. Editing requires the editor role.'),
            ('outline: var(--focus-width) solid var(--focus);',
             'outline: none;', 'style rule :focus-visible, #object-editor:focus outline: var(--focus-width) solid var(--focus)'),
            ('<p id="save-error" role="alert" aria-atomic="true"></p>',
             '<p id="save-error" aria-atomic="true"></p>', 'markup #save-error role=alert'),
        )
        for before, after, expected in cases:
            with self.subTest(expected=expected):
                self.assertIn(before, self.markup)
                mutated = self.markup.replace(before, after, 1)
                self.assertIn(expected, evidence_errors(mutated, self.guide))

    def test_mutation_detects_non_system_forced_color_mapping(self):
        before = '--focus: Highlight;'
        self.assertIn(before, self.markup)
        mutated = self.markup.replace(before, '--focus: #000;', 1)
        self.assertIn('forced-colors mapping --focus=Highlight',
                      evidence_errors(mutated, self.guide))

    def test_mutation_detects_incorrect_unavailable_status_in_worksheet(self):
        before = 'The unavailable fixture says “Board unavailable.”'
        self.assertIn(before, self.guide)
        mutated = self.guide.replace(before, 'The unavailable fixture says “Shell unavailable.”', 1)
        self.assertIn('worksheet unavailable fixture status text',
                      evidence_errors(self.markup, mutated))


if __name__ == '__main__':
    unittest.main()
