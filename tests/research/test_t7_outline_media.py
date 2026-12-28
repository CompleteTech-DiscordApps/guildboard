"""Static checks for the outline fixture's media CSS; no rendering or AT evidence.

This deliberately parses only the fixture's simple inline rules, not general CSS.
"""
from html.parser import HTMLParser
from pathlib import Path
import re
import unittest


FIXTURE = Path(__file__).resolve().parents[2] / 'docs/research/t7-outline-prototype.html'


class Styles(HTMLParser):
    def __init__(self):
        super().__init__()
        self.in_style = False
        self.styles = []

    def handle_starttag(self, tag, attrs):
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
    """Read balanced simple blocks; nested content is kept for media rules."""
    pos = 0
    while css[pos:].strip():
        start = css.find('{', pos)
        if start < 0:
            raise AssertionError('invalid CSS block')
        prelude = css[pos:start].strip()
        depth, end = 1, start + 1
        while end < len(css) and depth:
            if css[end] == '{':
                depth += 1
            elif css[end] == '}':
                depth -= 1
            end += 1
        if depth or not prelude:
            raise AssertionError('invalid CSS block')
        yield prelude, css[start + 1:end - 1]
        pos = end


def compact(value):
    return re.sub(r'\s+', '', value).lower()


def declarations(body):
    result = {}
    for item in body.split(';'):
        if not item.strip():
            continue
        if ':' not in item:
            raise AssertionError('invalid declaration')
        name, value = item.split(':', 1)
        name = name.strip().lower()
        if name in result:
            raise AssertionError('duplicate declaration: ' + name)
        result[name] = compact(value)
    return result


def check_media(source):
    reader = Styles()
    reader.feed(source)
    reader.close()
    if len(reader.styles) != 1:
        raise AssertionError('expected one inline stylesheet')
    css = re.sub(r'/\*.*?\*/', '', reader.styles[0], flags=re.S)
    rules = list(blocks(css))

    def media(condition):
        matches = [body for prelude, body in rules if compact(prelude) == '@media(' + condition + ')']
        if len(matches) != 1:
            raise AssertionError('top-level media: ' + condition)
        return list(blocks(matches[0]))

    motion = media('prefers-reduced-motion:reduce')
    expected = {'animation': 'none!important', 'transition': 'none!important',
                'scroll-behavior': 'auto!important'}
    for selector in ('*', '*::before', '*::after'):
        matches = [declarations(body) for prelude, body in motion
                   if selector in [compact(part) for part in prelude.split(',')]]
        if len(matches) != 1:
            raise AssertionError('reduced motion selector: ' + selector)
        for name, value in expected.items():
            if matches[0].get(name) != value:
                raise AssertionError('reduced motion ' + selector + ' ' + name)

    forced = media('forced-colors:active')
    for selector, prop, value in (
        ('button[aria-current=true]', 'border', '3pxsolidhighlight'),
        ('.feedback', 'border-color', 'canvastext'),
    ):
        matches = [declarations(body) for prelude, body in forced
                   if selector in [compact(part) for part in prelude.split(',')]]
        if len(matches) != 1 or matches[0].get(prop) != value:
            raise AssertionError('forced colors ' + selector + ' ' + prop)
    feedback = [declarations(body) for prelude, body in rules if compact(prelude) == '.feedback']
    if len(feedback) != 1 or feedback[0].get('border-left') != '5pxsolid#a23e00':
        raise AssertionError('feedback base visible border')


class OutlineMediaTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.source = FIXTURE.read_text(encoding='utf-8')

    def test_fixture(self):
        check_media(self.source)

    def test_whitespace_and_comments(self):
        source = self.source.replace('@media(prefers-reduced-motion:reduce)',
                                     '@media /* comment */ ( prefers-reduced-motion : reduce )')
        source = source.replace('*,*::before,*::after', '* , /* comment */ *::before , *::after')
        source = source.replace('none!important', 'none /* comment */ ! important')
        self.assertNotEqual(source, self.source)
        check_media(source)

    def test_regressions(self):
        motion = '@media(prefers-reduced-motion:reduce) { *,*::before,*::after { animation:none!important; transition:none!important; scroll-behavior:auto!important; } }'
        forced = '@media(forced-colors:active) { button[aria-current=true] { border:3px solid Highlight; } .feedback { border-color:CanvasText; } }'
        cases = (
            ('*,*::before,*::after', '*::before,*::after', 'reduced motion selector: *'),
            ('*,*::before,*::after', '*,*::after', 'reduced motion selector: *::before'),
            ('*,*::before,*::after', '*,*::before', 'reduced motion selector: *::after'),
            (motion, '@media(max-width:650px) { ' + motion + ' }', 'top-level media: prefers-reduced-motion:reduce'),
            (forced, '@media(max-width:650px) { ' + forced + ' }', 'top-level media: forced-colors:active'),
            ('animation:none!important', 'animation:none', 'reduced motion * animation'),
            ('transition:none!important', 'transition:all!important', 'reduced motion * transition'),
            ('scroll-behavior:auto!important', 'scroll-behavior:smooth!important', 'reduced motion * scroll-behavior'),
            ('border:3px solid Highlight', 'border:0 solid Highlight', 'forced colors button[aria-current=true] border'),
            ('border:3px solid Highlight', 'border:3px solid #000', 'forced colors button[aria-current=true] border'),
            ('border-color:CanvasText', 'border-color:#000', 'forced colors .feedback border-color'),
            ('border-left:5px solid #a23e00', 'border-left:0', 'feedback base visible border'),
        )
        for before, after, message in cases:
            with self.subTest(message=message):
                self.assertIn(before, self.source)
                mutated = self.source.replace(before, after, 1)
                with self.assertRaises(AssertionError) as error:
                    check_media(mutated)
                self.assertEqual(str(error.exception), message)


if __name__ == '__main__':
    unittest.main()
