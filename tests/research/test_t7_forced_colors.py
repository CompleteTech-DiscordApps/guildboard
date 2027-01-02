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

    # This intentionally small reader handles the fixture's flat rules and media
    # blocks. Relevant CSS outside that grammar is rejected rather than ignored.
    clean_css = re.sub(r'/\*.*?\*/', '', css, flags=re.S)

    def blocks(source, context='normal'):
        found = []
        pos = 0
        while pos < len(source):
            while pos < len(source) and (source[pos].isspace() or source[pos] == ';'):
                pos += 1
            if pos == len(source):
                break
            opening = source.find('{', pos)
            if opening < 0:
                if source[pos:].strip():
                    errors.append('unsupported CSS syntax')
                break
            head = source[pos:opening].strip()
            depth, end = 1, opening + 1
            while end < len(source) and depth:
                if source[end] == '{': depth += 1
                elif source[end] == '}': depth -= 1
                end += 1
            if depth:
                errors.append('unclosed CSS block')
                break
            body = source[opening + 1:end - 1]
            if head.startswith('@media '):
                condition = head[7:].strip()
                if condition in ('(forced-colors: active)', '(prefers-color-scheme: dark)', '(min-width: 48rem)'):
                    nested_context = 'forced' if condition == '(forced-colors: active)' else context
                    found.extend(blocks(body, nested_context))
                else:
                    errors.append('unsupported media condition ' + condition)
            elif head.startswith('@'):
                errors.append('unsupported CSS at-rule ' + head)
            else:
                selectors = [s.strip() for s in head.split(',')]
                declarations = []
                for declaration in body.split(';'):
                    if not declaration.strip():
                        continue
                    if ':' not in declaration:
                        errors.append('unsupported declaration syntax')
                        continue
                    prop, value = declaration.split(':', 1)
                    important = bool(re.search(r'\s*!important\s*$', value, re.I))
                    value = re.sub(r'\s*!important\s*$', '', value, flags=re.I).strip()
                    declarations.append((prop.strip(), value, important))
                found.append((context, selectors, declarations))
            pos = end
        return found

    rules = blocks(clean_css)
    forced_rules = [r for r in rules if r[0] == 'forced']
    require(bool(forced_rules), 'forced-colors media query')

    def declarations_for(selector, context=None):
        return [d for rule_context, selectors, declarations in rules
                if context is None or rule_context == context
                for rule_selector in selectors if rule_selector == selector
                for d in declarations]

    def has_declaration(selector, prop, value, context=None):
        return (prop, value) in [(p, v) for p, v, _ in declarations_for(selector, context)]

    def winner(selector, prop):
        candidates = []
        for order, (rule_context, selectors, declarations) in enumerate(rules):
            if rule_context != 'normal' or selector not in selectors:
                continue
            candidates.extend((important, order, value) for name, value, important in declarations
                              if name == prop)
        return max(candidates, default=(False, -1, None))
    for prop, value in (
        ('--surface', 'Canvas'), ('--backdrop', 'Canvas'),
        ('--text', 'CanvasText'), ('--muted', 'CanvasText'),
        ('--accent', 'ButtonFace'), ('--on-accent', 'ButtonText'),
        ('--focus', 'Highlight'), ('--border', 'ButtonText'),
        ('--error', 'CanvasText'),
    ):
        require(has_declaration(':root', prop, value, 'forced'),
                f'forced-colors mapping {prop}={value}')

    for selector, declaration in (
        (':focus-visible, #object-editor:focus', 'outline: var(--focus-width) solid var(--focus)'),
        ('.panel, dialog', 'border: 1px solid var(--border)'),
        ('[aria-invalid="true"]', 'border-color: var(--error)'),
        ('#save-error, #details-error', 'color: var(--error)'),
        ('button[aria-disabled="true"], #save[aria-disabled="true"], input[readonly]',
         'background: var(--backdrop)'),
    ):
        selector_list = [s.strip() for s in selector.split(',')]
        prop, value = declaration.split(': ', 1)
        require(all(has_declaration(s, prop, value) for s in selector_list),
                f'style rule {selector} {declaration}')

    # Verify the actual fixture's hidden targets and keyboard focus behavior,
    # including the higher-priority hidden override and the revealed skip link.
    hidden_important, _, hidden_display = winner('[hidden]', 'display')
    require(hidden_important and hidden_display == 'none',
            'hidden targets are suppressed with important display rule')
    require(has_declaration('.skip-link:focus', 'clip-path', 'none'),
            'focused skip link is revealed')
    require('id="skip-to-object" href="#object-editor"' in text and
            '<div hidden id="workspace">' in text and
            '<section hidden id="simulation"' in text,
            'actual hidden target and ancestor visibility anchors')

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

    def test_mutations_detect_unscoped_or_misattached_css(self):
        cases = (
            ('--focus: Highlight;', '--focus: #000;', 'forced-colors mapping --focus=Highlight'),
            ('outline: var(--focus-width) solid var(--focus);',
             'outline: none;', 'style rule :focus-visible, #object-editor:focus outline: var(--focus-width) solid var(--focus)'),
            ('.skip-link:focus { clip-path: none; }',
             '.skip-link:focus { clip-path: inset(50%); }', 'focused skip link is revealed'),
        )
        for before, after, expected in cases:
            with self.subTest(expected=expected):
                self.assertIn(before, self.markup)
                mutated = self.markup.replace(before, after, 1)
                self.assertIn(expected, evidence_errors(mutated, self.guide))

    def test_css_comments_do_not_hide_or_create_required_rules(self):
        commented = self.markup.replace(
            ':focus-visible, #object-editor:focus {',
            '/* focus selector */ :focus-visible, #object-editor:focus {', 1)
        self.assertEqual(evidence_errors(commented, self.guide), [])
        moved = self.markup.replace(
            ':focus-visible, #object-editor:focus {\n      outline: var(--focus-width) solid var(--focus);\n      outline-offset: 3px;\n    }',
            ':focus-visible, #object-editor:focus {\n      outline-offset: 3px;\n    }\n    .panel { outline: var(--focus-width) solid var(--focus); }', 1)
        self.assertIn('style rule :focus-visible, #object-editor:focus outline: var(--focus-width) solid var(--focus)',
                      evidence_errors(moved, self.guide))

    def test_important_hidden_rule_wins_over_later_duplicate(self):
        mutated = self.markup.replace(
            '[hidden] { display: none !important; }',
            '[hidden] { display: none; }\n    [hidden] { display: block; }', 1)
        self.assertIn('hidden targets are suppressed with important display rule',
                      evidence_errors(mutated, self.guide))

    def test_mutation_detects_incorrect_unavailable_status_in_worksheet(self):
        before = 'The unavailable fixture says “Board unavailable.”'
        self.assertIn(before, self.guide)
        mutated = self.guide.replace(before, 'The unavailable fixture says “Shell unavailable.”', 1)
        self.assertIn('worksheet unavailable fixture status text',
                      evidence_errors(self.markup, mutated))

    def test_keyboard_routes_are_documented_in_document_order(self):
        board = self.guide.index('Tab to **Board details** first')
        skip = self.guide.index('Tab to **Skip to note editor**')
        retry = self.guide.index('press Shift+Tab repeatedly until **Retry save**')
        self.assertLess(board, skip)
        self.assertGreater(retry, skip)
        self.assertIn('Reloading restarts the route', self.guide)


if __name__ == '__main__':
    unittest.main()
