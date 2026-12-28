"""Static checks of the T7 fixture CSS, not rendered or human accessibility evidence.

The parser deliberately handles this fixture's simple rule blocks, not arbitrary CSS.
Contrast follows the sRGB calculation used by shell.test.mjs and the 4.5/3
thresholds in docs/workstreams/T7.md. Forced colors are checked as mappings,
not as numeric colors: their actual appearance depends on the user's system.
"""
from html.parser import HTMLParser
from pathlib import Path
import re
import unittest


FIXTURE = Path(__file__).resolve().parents[2] / 'research-fixtures/t7-shell/index.html'


class StyleReader(HTMLParser):
    def __init__(self):
        super().__init__()
        self.in_style = False
        self.styles = []

    def handle_starttag(self, tag, attrs):
        if any(name == 'style' for name, _ in attrs):
            raise ValueError(f'inline style attribute on <{tag}>')
        if tag == 'style':
            self.in_style = True
            self.styles.append('')

    def handle_endtag(self, tag):
        if tag == 'style':
            self.in_style = False

    def handle_data(self, data):
        if self.in_style:
            self.styles[-1] += data


def blocks(css):
    """Yield top-level prelude/body pairs, retaining nested media blocks."""
    css = re.sub(r'/\*.*?\*/', '', css, flags=re.S)
    pos = 0
    while pos < len(css):
        start = css.find('{', pos)
        if start < 0:
            if css[pos:].strip():
                raise ValueError('unexpected text after CSS block')
            break
        prelude = ' '.join(css[pos:start].split())
        depth, end = 1, start + 1
        while end < len(css) and depth:
            depth += (css[end] == '{') - (css[end] == '}')
            end += 1
        if depth:
            raise ValueError(f'unclosed block: {prelude}')
        yield prelude, css[start + 1:end - 1]
        pos = end


def declaration_list(body):
    result = []
    for declaration in body.split(';'):
        if declaration.strip():
            name, value = declaration.split(':', 1)
            name = name.strip()
            result.append((name if name.startswith('--') else name.lower(), value.strip()))
    return result


def declarations(body):
    return dict(declaration_list(body))


def rules(markup):
    reader = StyleReader()
    reader.feed(markup)
    if len(reader.styles) != 1:
        raise ValueError('expected exactly one inline stylesheet')
    groups = {'light': [], 'dark': [], 'forced colors': []}
    roots = []
    for prelude, content in blocks(reader.styles[0]):
        if prelude.startswith('@media'):
            theme = {'@media (prefers-color-scheme: dark)': 'dark',
                     '@media (forced-colors: active)': 'forced colors'}.get(prelude, prelude)
            entries = blocks(content)
        elif prelude.startswith('@'):
            raise ValueError(f'unsupported conditional or at-rule {prelude}')
        else:
            theme = 'light'  # Unconditional rules apply to every palette.
            entries = [(prelude, content)]
        for selector, body in entries:
            if selector.startswith('@') or '{' in body or '}' in body:
                raise ValueError(f'unsupported nested rule {selector}')
            groups.setdefault(theme, []).append((selector, body))
            if selector == ':root':
                roots.append((theme, declarations(body)))
    return groups, roots


def root_palette(roots, scheme, forced=False):
    # All supported roots have equal specificity. Replay matching rules in
    # stylesheet order, including the scheme when forced colors are active.
    palette = {}
    for theme, values in roots:
        if theme in ('light', scheme) or (forced and theme == 'forced colors'):
            palette.update(values)
    return palette


def property_for(group, selector, prop):
    """Find the last explicit declaration for this fixture's exact selector."""
    value = None
    for selectors, body in group:
        if selector in [item.strip() for item in selectors.split(',')]:
            value = declarations(body).get(prop, value)
    return value


def luminance(color):
    if not re.fullmatch(r'#[0-9a-fA-F]{6}', color):
        raise ValueError(f'expected six-digit hex color, got {color!r}')
    channels = [int(color[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    linear = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
              for c in channels]
    return sum(c * weight for c, weight in zip(linear, (0.2126, 0.7152, 0.0722)))


def contrast(first, second):
    a, b = sorted((luminance(first), luminance(second)))
    return (b + 0.05) / (a + 0.05)


def contrast_errors(markup):
    try:
        groups, roots = rules(markup)
    except ValueError as exc:
        return [f'unsupported CSS: {exc}']
    errors = []
    # Only these selectors are understood for measured declarations. Other
    # selectors may overlap them (including ancestors and pseudo-classes), so
    # reject them instead of guessing which fixture elements they match.
    known = {
        ':root', 'body', '.panel', 'dialog', '.context', '.hint', 'dt',
        'button', 'input', '.skip-link', 'input[readonly]',
        'button[aria-disabled="true"]', '#save', '#save[aria-disabled="true"]',
        '[aria-invalid="true"]', '#save-error', '#details-error', 'dialog::backdrop',
    }
    for theme, group in groups.items():
        for selectors, body in group:
            for prop, value in declaration_list(body):
                # Any selector could affect a measured element or its ancestor.
                # Text fill overrides color; only full opacity keeps the model valid.
                full_opacity = r'(?:1(?:\.0+)?|100(?:\.0+)?%)'
                if (prop == '-webkit-text-fill-color'
                        or (prop == 'opacity' and not re.fullmatch(full_opacity, value))
                        or (prop in ('filter', '-webkit-filter') and value != 'none')):
                    errors.append(f'{theme} unsupported {selectors} {prop}: {value}')
                tracked = prop in ('all', 'color', 'background', 'background-color',
                                   'border', 'border-color') or prop.startswith(('border-', 'background-'))
                # Radius does not change the existence or color of a border.
                if prop.startswith('border-') and prop.endswith('radius'):
                    tracked = False
                geometry = prop.startswith('border-') and prop != 'border-color' and tracked
                unknown = any(item.strip() not in known for item in selectors.split(','))
                important = re.search(r'!\s*important\b', value, re.I)
                palette_token = prop in ('--surface', '--backdrop', '--text', '--muted',
                                         '--border', '--error')
                if ((tracked and (unknown or geometry or prop == 'all' or
                                  prop.startswith('background-') and prop != 'background-color'))
                        or (important and (tracked or palette_token)) or '\\' in prop):
                    errors.append(f'{theme} unsupported {selectors} {prop}: {value}')
    # These exact declarations guard the relationships whose colors are measured.
    bindings = [
        ('.panel', 'background', '--surface', 'panel background'),
        ('.context', 'color', '--muted', 'context text'),
        ('.hint', 'color', '--muted', 'hint text'),
        ('dt', 'color', '--muted', 'definition term text'),
        ('button', 'border', '--border', 'control border'),
        ('input', 'border', '--border', 'control border'),
        ('input', 'background', '--surface', 'invalid field border against field'),
        ('input[readonly]', 'background', '--backdrop', 'read-only field background'),
        ('input[readonly]', 'color', '--text', 'read-only field text'),
        ('button[aria-disabled="true"]', 'background', '--backdrop', 'unavailable button background'),
        ('button[aria-disabled="true"]', 'color', '--text', 'unavailable button text'),
        ('#save[aria-disabled="true"]', 'background', '--backdrop', 'unavailable save background'),
        ('#save[aria-disabled="true"]', 'color', '--text', 'unavailable save text'),
        ('[aria-invalid="true"]', 'border-color', '--error', 'invalid field border'),
    ]
    for selector, prop, token, label in bindings:
        value = property_for(groups['light'], selector, prop)
        expected = f'var({token})'
        # The border shorthand also contains its width and style.
        valid = value == expected if prop != 'border' else value == f'1px solid {expected}'
        if not valid:
            for theme in ('light', 'dark', 'forced colors'):
                errors.append(f'{theme} {label}: {selector} {prop} must use {token}, got {value!r}')

        # The simple parser does not model the cascade across media blocks.
        # Reject theme-specific declarations affecting a measured binding rather
        # than silently assuming that the base declaration still applies.
        related = {'background': ('background', 'background-color'),
                   'border': ('border', 'border-color'),
                   'border-color': ('border', 'border-color')}.get(prop, (prop,))
        # Shorthands and longhands reset one another, so neither can be
        # evaluated independently when both occur on the same selector.
        for other in related:
            if other == prop:
                continue
            value = property_for(groups['light'], selector, other)
            if value is not None:
                for theme in ('light', 'dark', 'forced colors'):
                    errors.append(f'{theme} {label}: unsupported {selector} '
                                  f'{other} override {value!r}')
        for theme, group in groups.items():
            if theme == 'light':
                continue
            for overridden in related:
                value = property_for(group, selector, overridden)
                if value is not None:
                    errors.append(f'{theme} {label}: unsupported {selector} '
                                  f'{overridden} override {value!r}')

    # Save still matches #save while unavailable. Invalid fields must keep
    # their editable or read-only fill, and muted text must show the panel.
    unsupported = [
        (selector, prop, label)
        for selector, label in (
            ('input[readonly]', 'read-only field border'),
            ('button[aria-disabled="true"]', 'unavailable button border'),
            ('#save', 'unavailable save border'),
            ('#save[aria-disabled="true"]', 'unavailable save border'),
        )
        for prop in ('border', 'border-color')
    ] + [
        (selector, prop, label)
        for selector, label in (
            ('.context', 'context text'),
            ('.hint', 'hint text'),
            ('dt', 'definition term text'),
            ('[aria-invalid="true"]', 'invalid field border against field'),
        )
        for prop in ('background', 'background-color')
    ]
    for theme, group in groups.items():
        for selector, prop, label in unsupported:
            value = property_for(group, selector, prop)
            if value is not None:
                errors.append(f'{theme} {label}: unsupported {selector} '
                              f'{prop} override {value!r}')

    names = ('--surface', '--backdrop', '--text', '--muted', '--border', '--error')
    pairs = [
        ('context text', '--muted', '--surface', 4.5),
        ('hint text', '--muted', '--surface', 4.5),
        ('definition term text', '--muted', '--surface', 4.5),
        ('read-only field text', '--text', '--backdrop', 4.5),
        ('unavailable button text', '--text', '--backdrop', 4.5),
        ('read-only field border', '--border', '--surface', 3),
        ('unavailable button border', '--border', '--surface', 3),
        ('invalid field border against field', '--error', '--surface', 3),
        ('invalid read-only field border against field', '--error', '--backdrop', 3),
        ('invalid field border against panel', '--error', '--surface', 3),
    ]

    def affected_pairs(token):
        return ', '.join(label for label, fg, bg, _ in pairs if token in (fg, bg))

    # The palette calculation assumes all measured tokens come from :root.
    # A local declaration can shadow one on a control or any of its ancestors.
    for theme, group in groups.items():
        for selectors, body in group:
            if selectors == ':root' and theme in ('light', 'dark', 'forced colors'):
                continue
            for name in sorted(declarations(body).keys() & names):
                errors.append(f'{theme} {affected_pairs(name)}: unsupported '
                              f'{selectors} override of {name}')

    for theme in ('light', 'dark'):
        palette = root_palette(roots, theme)
        for label, foreground, background, threshold in pairs:
            try:
                ratio = contrast(palette.get(foreground), palette.get(background))
                if ratio < threshold:
                    errors.append(f'{theme} {label}: {foreground} on {background} '
                                  f'contrast {ratio:.6f} is below {threshold}:1')
            except (TypeError, ValueError) as exc:
                errors.append(f'{theme} {label}: {foreground} on {background}: {exc}')

    forced = {'--surface': 'Canvas', '--backdrop': 'Canvas', '--text': 'CanvasText',
              '--muted': 'CanvasText', '--border': 'ButtonText', '--error': 'CanvasText'}
    for scheme in ('light', 'dark'):
        palette = root_palette(roots, scheme, forced=True)
        for name, expected in forced.items():
            value = palette.get(name)
            if value != expected:
                errors.append(f'forced colors ({scheme}) {affected_pairs(name)}: '
                              f'{name} must be {expected}, got {value!r}')
    return errors


class ShellContrastTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.markup = FIXTURE.read_text(encoding='utf-8')

    def test_fixture(self):
        self.assertEqual([], contrast_errors(self.markup))

    def assert_mutation(self, old, new, *parts):
        self.assertEqual(self.markup.count(old), 1)
        errors = contrast_errors(self.markup.replace(old, new, 1))
        self.assertTrue(any(all(part in error for part in parts) for error in errors), errors)
        return errors

    def test_inline_style_overrides_are_rejected(self):
        self.assert_mutation('<p class="hint">', '<p class="hint" style="color: var(--surface)">',
                             'unsupported', 'style attribute', '<p>')
        self.assert_mutation('<body>', '<body STYLE="--muted: var(--surface)">',
                             'unsupported', 'style attribute', '<body>')

    def test_light_muted_regression_does_not_implicate_dark(self):
        errors = self.assert_mutation('--muted: #4a566c;', '--muted: #eeeeee;',
                                      'light', 'context text', '--muted', '--surface')
        self.assertFalse(any(error.startswith('dark ') for error in errors), errors)
        for label in ('hint text', 'definition term text'):
            self.assertTrue(any('light' in error and label in error for error in errors), errors)

    def test_dark_muted_regression_does_not_implicate_light(self):
        errors = self.assert_mutation('--muted: #c1cde0;', '--muted: #222222;',
                                      'dark', 'context text', '--muted', '--surface')
        self.assertFalse(any(error.startswith('light ') for error in errors), errors)

    def test_late_base_token_wins_in_dark_and_forced_colors(self):
        errors = self.assert_mutation('</style>', ':root { --border: #192438; }</style>',
                                      'dark read-only field border', 'contrast 1.000000')
        for scheme in ('light', 'dark'):
            self.assertTrue(any(f'forced colors ({scheme})' in error and '--border' in error
                                for error in errors), errors)

    def test_dark_tokens_can_override_earlier_forced_colors(self):
        dark = self.markup.index('@media (prefers-color-scheme: dark)')
        forced = self.markup.index('@media (forced-colors: active)')
        end = self.markup.index('* { box-sizing:', forced)
        errors = self.assert_mutation(self.markup[dark:end],
                                      self.markup[forced:end] + self.markup[dark:forced],
                                      'forced colors (dark)', 'context text', '--muted', '#c1cde0')
        self.assertFalse(any('forced colors (light)' in error for error in errors), errors)

    def test_faded_unavailable_and_read_only_controls_are_rejected(self):
        self.assert_mutation('cursor: default;', 'cursor: default; opacity: 0.1;',
                             'button[aria-disabled="true"]', 'input[readonly]', 'opacity', '0.1')

    def test_opacity_on_controls_and_ancestors_in_each_theme(self):
        for selector, value in (('body', '50%'), ('.panel', 'var(--fade)'),
                                ('#note-form', '0'), ('.hint', 'inherit'), ('input', '.2')):
            self.assert_override_in_each_theme(selector, 'opacity', value, 'unsupported')
        self.assert_mutation('</style>', '@media (min-width: 48rem) { main { OPACITY: .2 } }</style>',
                             'min-width', 'main', 'opacity')

    def test_opacity_filters_are_rejected(self):
        self.assert_override_in_each_theme('main', 'filter', 'opacity(10%)', 'unsupported')
        self.assert_override_in_each_theme('input', '-webkit-filter', 'var(--effect)', 'unsupported')

    def test_text_fill_overrides_are_rejected(self):
        self.assert_mutation('cursor: default;',
                             'cursor: default; -webkit-text-fill-color: var(--backdrop);',
                             'button[aria-disabled="true"]', 'input[readonly]',
                             '-webkit-text-fill-color', 'var(--backdrop)')
        for selector in ('body', '.panel', 'main', '.hint', 'input',
                         'button[aria-disabled="true"]'):
            self.assert_override_in_each_theme(selector, '-webkit-text-fill-color',
                                               'var(--backdrop)', 'unsupported')
        self.assert_mutation('</style>',
                             '@media (min-width: 48rem) { main { -WEBKIT-TEXT-FILL-COLOR: '
                             'var(--backdrop) !important; } }</style>',
                             'min-width', 'main', '-webkit-text-fill-color')

    def test_explicit_full_opacity_is_supported(self):
        rule = 'main { opacity: 100%; } input { opacity: 1.0; }'
        self.assertEqual([], contrast_errors(self.markup.replace('</style>', rule + '</style>')))

    def test_missing_unavailable_save_override(self):
        self.assert_mutation('#save[aria-disabled="true"], ', '',
                             'light', 'unavailable save background')

    def test_fixed_color_in_forced_colors(self):
        self.assert_mutation('--muted: CanvasText;', '--muted: #000000;',
                             'forced colors', 'context text', '--muted')

    def test_theme_selector_overrides_are_reported(self):
        for media, theme in (('prefers-color-scheme: dark', 'dark'),
                             ('forced-colors: active', 'forced colors')):
            with self.subTest(theme=theme):
                markup = self.markup.replace('</style>',
                    f'@media ({media}) {{ .hint {{ color: var(--surface); }} }}</style>')
                errors = contrast_errors(markup)
                self.assertTrue(any(theme in error and 'hint text' in error
                                    for error in errors), errors)

    def test_editable_field_fill_is_checked(self):
        for prop in ('background', 'background-color'):
            with self.subTest(prop=prop):
                markup = self.markup.replace('</style>',
                    f'input {{ {prop}: var(--error); }}</style>')
                errors = contrast_errors(markup)
                self.assertTrue(any('light' in error and
                                    'invalid field border against field' in error
                                    for error in errors), errors)

    def test_border_shorthand_and_state_overrides_are_reported(self):
        cases = (
            ('[aria-invalid="true"]', 'border', 'invalid field border'),
            ('input', 'border-color', 'control border'),
            ('button', 'border-color', 'control border'),
            ('input[readonly]', 'border', 'read-only field border'),
            ('input[readonly]', 'border-color', 'read-only field border'),
            ('button[aria-disabled="true"]', 'border', 'unavailable button border'),
            ('#save[aria-disabled="true"]', 'border-color', 'unavailable save border'),
        )
        for selector, prop, label in cases:
            value = '1px solid var(--surface)' if prop == 'border' else 'var(--surface)'
            self.assert_override_in_each_theme(selector, prop, value, label)

    def assert_override_in_each_theme(self, selector, prop, value, label):
        for media, theme in (('', 'light'), ('prefers-color-scheme: dark', 'dark'),
                             ('forced-colors: active', 'forced colors')):
            with self.subTest(selector=selector, prop=prop, theme=theme):
                rule = f'{selector} {{ {prop}: {value}; }}'
                if media:
                    rule = f'@media ({media}) {{ {rule} }}'
                self.assert_mutation('</style>', rule + '</style>', theme, label, selector, prop)

    def test_muted_text_fills_are_reported(self):
        for selector, label in (('.hint', 'hint text'), ('.context', 'context text'),
                                ('dt', 'definition term text')):
            for prop in ('background', 'background-color'):
                self.assert_override_in_each_theme(selector, prop, 'var(--muted)', label)

    def test_invalid_field_fills_are_reported(self):
        for prop in ('background', 'background-color'):
            self.assert_override_in_each_theme('[aria-invalid="true"]', prop, 'var(--error)',
                                               'invalid field border against field')

    def test_save_border_overrides_are_reported(self):
        for prop, value in (('border', '1px solid var(--surface)'),
                            ('border-color', 'var(--surface)')):
            self.assert_override_in_each_theme('#save', prop, value, 'unavailable save border')

    def test_local_palette_overrides_are_reported(self):
        for selector, token, label in (
            ('.hint', '--muted', 'hint text'),
            ('.panel', '--surface', 'context text'),
            ('main', '--backdrop', 'read-only field text'),
            ('#note-form', '--text', 'unavailable button text'),
            ('#save', '--border', 'unavailable button border'),
            ('input', '--error', 'invalid field border'),
        ):
            self.assert_override_in_each_theme(selector, token, '#ffffff', label)

    def test_wide_layout_cannot_override_measured_colors(self):
        media = '@media (min-width: 48rem)'
        for rule, label in (
            ('.hint { --muted: #ffffff; }', 'hint text'),
            (':root { --border: #ffffff; }', 'read-only field border'),
            ('#save { border-color: var(--surface); }', 'unavailable save border'),
            ('[aria-invalid="true"] { background: var(--error); }', 'invalid field border'),
            ('.panel { background: var(--muted); }', 'panel background'),
        ):
            with self.subTest(rule=rule):
                self.assert_mutation('</style>', f'{media} {{ {rule} }}</style>', media, label)

    def test_unrecognized_selectors_and_conditional_rules_fail_closed(self):
        for rule in (
            '.panel .hint { color: var(--surface); }',
            'p.hint { color: var(--surface); }',
            '* { background-color: var(--muted); }',
            '.hint { color: var(--surface) !important; color: var(--muted); }',
            ':root { --muted: #ffffff ! important; --muted: #4a566c; }',
            '.hint { background-image: linear-gradient(white, white); }',
            '@supports (display: grid) { .hint { color: var(--surface); } }',
            '@media (min-width: 1px) { @supports (display: grid) { .hint { color: var(--surface); } } }',
        ):
            with self.subTest(rule=rule):
                self.assert_mutation('</style>', rule + '</style>', 'unsupported')

    def test_border_geometry_overrides_fail_closed(self):
        for selector in ('input', 'input[readonly]', '[aria-invalid="true"]',
                         'button[aria-disabled="true"]', '#save'):
            for prop in ('border-style', 'border-width', 'border-top',
                         'border-left-style', 'border-right-width',
                         'border-inline-start-width', 'border-block-end-style', 'BORDER-STYLE'):
                for media in ('', '@media (prefers-color-scheme: dark)',
                              '@media (forced-colors: active)', '@media (min-width: 48rem)'):
                    rule = f'{selector} {{ {prop}: 0; }}'
                    if media:
                        rule = f'{media} {{ {rule} }}'
                    with self.subTest(selector=selector, prop=prop, media=media):
                        self.assert_mutation('</style>', rule + '</style>', 'unsupported', prop.lower())

    def test_contrast_is_not_rounded_before_comparison(self):
        ratio = contrast('#777777', '#ffffff')
        self.assertLess(ratio, 4.5)
        self.assertEqual(round(ratio, 1), 4.5)
        self.assertAlmostEqual(contrast('#000000', '#ffffff'), 21.0)


if __name__ == '__main__':
    unittest.main()
