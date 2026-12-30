"""Source-level contrast checks for the separate T7 outline prototype.

This reads only its simple inline stylesheet. Rendered checks remain necessary
for hover and selected-hover combinations, disabled opacity, link states,
focus outlines against their adjacent surfaces, dialog/backdrop compositing,
and forced-colors mappings. Human inspection is still needed for perceived
contrast and actual browser/system behavior. No computed browser styles or WCAG
conformance are claimed here.
"""
from html.parser import HTMLParser
from pathlib import Path
import re
import unittest


FIXTURE = Path(__file__).resolve().parents[2] / 'docs/research/t7-outline-prototype.html'
THRESHOLD = 4.5


class InlineStyles(HTMLParser):
    def __init__(self):
        super().__init__()
        self.active = False
        self.styles = []

    def handle_starttag(self, tag, attrs):
        if tag == 'style':
            self.active = True
            self.styles.append('')

    def handle_endtag(self, tag):
        if tag == 'style':
            self.active = False

    def handle_data(self, data):
        if self.active:
            self.styles[-1] += data


def stylesheet(markup):
    reader = InlineStyles()
    reader.feed(markup)
    reader.close()
    if len(reader.styles) != 1:
        raise ValueError('expected exactly one inline stylesheet')
    return reader.styles[0]


def rules(css):
    found = []
    # This deliberately supports flat declaration blocks only. Nested media
    # content is not used to claim colors for rendered forced-color states.
    for match in re.finditer(r'([^{}]+)\{([^{}]*)\}', css):
        selector_text, body = match.groups()
        if selector_text.lstrip().startswith('@'):
            continue
        declarations = {}
        for declaration in body.split(';'):
            if declaration.strip():
                name, value = declaration.split(':', 1)
                declarations[name.strip().lower()] = value.strip()
        for selector in selector_text.split(','):
            found.append((selector.strip(), declarations))
    return found


def declared(css, selector, prop):
    value = None
    for current, declarations in rules(css):
        if current == selector:
            value = declarations.get(prop, value)
    return value


def color(value, description):
    if value and value.lower() == 'white':
        return '#ffffff'
    if value and re.fullmatch(r'#[0-9a-fA-F]{3}', value):
        return '#' + ''.join(character * 2 for character in value[1:]).lower()
    if value and re.fullmatch(r'#[0-9a-fA-F]{6}', value):
        return value.lower()
    raise ValueError(f'unresolved {description}: {value!r}')


def luminance(value):
    channels = [int(value[index:index + 2], 16) / 255 for index in (1, 3, 5)]
    linear = [channel / 12.92 if channel <= 0.04045
              else ((channel + 0.055) / 1.055) ** 2.4 for channel in channels]
    return sum(channel * weight for channel, weight in
               zip(linear, (0.2126, 0.7152, 0.0722)))


def ratio(foreground, background):
    low, high = sorted((luminance(foreground), luminance(background)))
    return (high + 0.05) / (low + 0.05)


def contrast_pairs(markup):
    css = stylesheet(markup)
    root_color = color(declared(css, ':root', 'color'), ':root color')
    root_background = color(declared(css, ':root', 'background'), ':root background')

    def inherited(selector, prop, fallback):
        # The prototype's supported inheritance is limited to its root values.
        return color(declared(css, selector, prop) or fallback, f'{selector} {prop}')

    raw = (
        ('normal body text', inherited('body', 'color', root_color),
         inherited('body', 'background', root_background)),
        ('normal button text', inherited('button', 'color', root_color),
         inherited('button', 'background', root_background)),
        ('selected button text', inherited('button[aria-current=true]', 'color',
                                            inherited('button', 'color', root_color)),
         inherited('button[aria-current=true]', 'background',
                   inherited('button', 'background', root_background))),
        ('status feedback text', inherited('.feedback', 'color', root_color),
         inherited('.feedback', 'background', root_background)),
        ('error feedback text', inherited('#error', 'color', root_color),
         inherited('#error', 'background', root_background)),
    )
    return [(label, foreground, background, ratio(foreground, background), THRESHOLD)
            for label, foreground, background in raw]


class OutlineContrastTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.source = FIXTURE.read_text(encoding='utf-8')

    def test_fixture_text_pairs_meet_normal_text_threshold(self):
        pairs = contrast_pairs(self.source)
        self.assertEqual([pair[0] for pair in pairs], [
            'normal body text', 'normal button text', 'selected button text',
            'status feedback text', 'error feedback text',
        ])
        for label, foreground, background, measured, required in pairs:
            with self.subTest(pair=label):
                self.assertTrue(foreground.startswith('#'))
                self.assertTrue(background.startswith('#'))
                self.assertGreaterEqual(measured, required)

    def test_inherited_foreground_uses_root_color(self):
        pairs = dict((item[0], item) for item in contrast_pairs(self.source))
        status = pairs['status feedback text']
        self.assertEqual(status[1], '#172c33')
        self.assertEqual(status[2], '#ffffff')
        self.assertGreaterEqual(status[3], THRESHOLD)

    def test_dim_foreground_fails_without_rounding(self):
        dim = self.source.replace('color:#172c33; background:#f7f5ee',
                                  'color:#777777; background:#f7f5ee', 1)
        body = dict((item[0], item) for item in contrast_pairs(dim))['normal body text']
        self.assertLess(body[3], THRESHOLD)

    def test_changed_feedback_background_is_remeasured(self):
        changed = self.source.replace('.feedback { border-left:5px solid #a23e00; padding:10px 16px; background:#fff;',
                                      '.feedback { border-left:5px solid #a23e00; padding:10px 16px; background:#172c33;', 1)
        status = dict((item[0], item) for item in contrast_pairs(changed))['status feedback text']
        self.assertEqual(status[2], '#172c33')
        self.assertLess(status[3], THRESHOLD)

    def test_missing_root_foreground_is_unresolved(self):
        missing = self.source.replace('color:#172c33; background:#f7f5ee',
                                      'background:#f7f5ee', 1)
        with self.assertRaisesRegex(ValueError, r'unresolved :root color'):
            contrast_pairs(missing)


if __name__ == '__main__':
    unittest.main()
