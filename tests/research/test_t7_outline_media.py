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
            for name, value in attrs:
                if name == 'media' and (value or '').strip(' \t\n\r\f').lower() not in ('', 'all'):
                    raise AssertionError('restricted stylesheet media')
            self.in_style = True
            self.styles.append('')

    def handle_endtag(self, tag):
        if tag == 'style':
            self.in_style = False

    def handle_data(self, data):
        if self.in_style:
            self.styles[-1] += data


# Consume comments as separate tokens so they neither join identifiers nor
# introduce descendant combinators. Ignore delimiters inside comments.
TOKEN = re.compile(
    r"/\*.*?\*/|\s+|(?:[+-]?(?:\d*\.)?\d+)(?:[a-zA-Z_][\w-]*|%)?|"
    r"#[\w-]+|@?[a-zA-Z_-][\w-]*|.", re.S
)


def tokenize(css):
    return [part for part in TOKEN.findall(css) if not part.startswith('/*')]


def normalized(parts):
    return tuple(part.lower() for part in parts if not part.isspace())


def split(parts, delimiter):
    start = 0
    for index, part in enumerate(parts):
        if part == delimiter:
            yield parts[start:index]
            start = index + 1
    yield parts[start:]


def blocks(parts):
    """Read balanced simple blocks; nested content is kept for media rules."""
    pos = depth = 0
    for index, part in enumerate(parts):
        if part == '{':
            if depth == 0:
                prelude = parts[pos:index]
                if not normalized(prelude):
                    raise AssertionError('invalid CSS block')
                start = index + 1
            depth += 1
        elif part == '}':
            if not depth:
                raise AssertionError('invalid CSS block')
            depth -= 1
            if depth == 0:
                yield prelude, parts[start:index]
                pos = index + 1
    if depth or normalized(parts[pos:]):
        raise AssertionError('invalid CSS block')


def compact_selector(parts):
    # Whitespace outside attribute syntax can be the descendant combinator.
    # Preserve it, but allow formatting around attribute delimiters and '='.
    result = []
    space = False
    for part in parts:
        if part.isspace():
            space = True
            continue
        if space and result and result[-1] not in ('[', '=') and part not in (']', '='):
            result.append(' ')
        result.append(part)
        space = False
    return tuple(result)


def has_selector(prelude, selector):
    expected = compact_selector(tokenize(selector))
    return any(compact_selector(part) == expected for part in split(prelude, ','))


def declarations(body):
    result = {}
    for item in split(body, ';'):
        if not normalized(item):
            continue
        if ':' not in item:
            raise AssertionError('invalid declaration')
        colon = item.index(':')
        name = ' '.join(normalized(item[:colon]))
        if name in result:
            raise AssertionError('duplicate declaration: ' + name)
        result[name] = normalized(item[colon + 1:])
    return result


def check_media(source):
    reader = Styles()
    reader.feed(source)
    reader.close()
    if len(reader.styles) != 1:
        raise AssertionError('expected one inline stylesheet')
    rules = list(blocks(tokenize(reader.styles[0])))

    def media(condition):
        expected = normalized(tokenize('@media(' + condition + ')'))
        matches = [body for prelude, body in rules if normalized(prelude) == expected]
        if len(matches) != 1:
            raise AssertionError('top-level media: ' + condition)
        return list(blocks(matches[0]))

    motion = media('prefers-reduced-motion:reduce')
    expected = {'animation': 'none!important', 'transition': 'none!important',
                'scroll-behavior': 'auto!important'}
    for selector in ('*', '*::before', '*::after'):
        matches = [declarations(body) for prelude, body in motion
                   if has_selector(prelude, selector)]
        if len(matches) != 1:
            raise AssertionError('reduced motion selector: ' + selector)
        for name, value in expected.items():
            if matches[0].get(name) != normalized(tokenize(value)):
                raise AssertionError('reduced motion ' + selector + ' ' + name)

    forced = media('forced-colors:active')
    for selector, prop, value in (
        ('button[aria-current=true]', 'border', '3px solid Highlight'),
        ('.feedback', 'border-color', 'canvastext'),
    ):
        matches = [declarations(body) for prelude, body in forced
                   if has_selector(prelude, selector)]
        if len(matches) != 1 or matches[0].get(prop) != normalized(tokenize(value)):
            raise AssertionError('forced colors ' + selector + ' ' + prop)
    feedback = [declarations(body) for prelude, body in rules
                if compact_selector(prelude) == ('.', 'feedback')]
    if len(feedback) != 1 or feedback[0].get('border-left') != normalized(tokenize('5px solid #a23e00')):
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
        source = source.replace('<style>', '<style media=" ALL ">')
        source = source.replace('button[aria-current=true]', 'button/**/[aria-current=true]')
        source = source.replace('5px solid', '5px/* ; } */solid')
        self.assertNotEqual(source, self.source)
        check_media(source)

    def test_regressions(self):
        motion = '@media(prefers-reduced-motion:reduce) { *,*::before,*::after { animation:none!important; transition:none!important; scroll-behavior:auto!important; } }'
        forced = '@media(forced-colors:active) { button[aria-current=true] { border:3px solid Highlight; } .feedback { border-color:CanvasText; } }'
        cases = (
            ('<style>', '<style media="(max-width:650px)">', 'restricted stylesheet media'),
            ('button[aria-current=true] { border:3px', 'button /**/[aria-current=true] { border:3px',
             'forced colors button[aria-current=true] border'),
            ('@media(forced-colors', '@me/**/dia(forced-colors', 'top-level media: forced-colors:active'),
            ('animation:none!important', 'animation:n/**/one!important', 'reduced motion * animation'),
            ('animation:none!important', 'ani/**/mation:none!important', 'reduced motion * animation'),
            ('.feedback { border-color:', '.feed/**/back { border-color:', 'forced colors .feedback border-color'),
            ('border-left:5px solid #a23e00', 'border-left:5p/**/x solid #a23e00', 'feedback base visible border'),
            ('*,*::before,*::after', '*::before,*::after', 'reduced motion selector: *'),
            ('*,*::before,*::after', '*,*::after', 'reduced motion selector: *::before'),
            ('*,*::before,*::after', '*,*::before', 'reduced motion selector: *::after'),
            (motion, '@media(max-width:650px) { ' + motion + ' }', 'top-level media: prefers-reduced-motion:reduce'),
            (forced, '@media(max-width:650px) { ' + forced + ' }', 'top-level media: forced-colors:active'),
            ('animation:none!important', 'animation:none', 'reduced motion * animation'),
            ('animation:none!important', 'animation:n one!important', 'reduced motion * animation'),
            ('transition:none!important', 'transition:all!important', 'reduced motion * transition'),
            ('scroll-behavior:auto!important', 'scroll-behavior:smooth!important', 'reduced motion * scroll-behavior'),
            ('border:3px solid Highlight', 'border:3pxsolid Highlight', 'forced colors button[aria-current=true] border'),
            ('border:3px solid Highlight', 'border:0 solid Highlight', 'forced colors button[aria-current=true] border'),
            ('border:3px solid Highlight', 'border:3px solid #000', 'forced colors button[aria-current=true] border'),
            ('.feedback { border-color:CanvasText', '.feed back { border-color:CanvasText', 'forced colors .feedback border-color'),
            ('.feedback { border-color:CanvasText', '.Feedback { border-color:CanvasText', 'forced colors .feedback border-color'),
            ('.feedback { border-left:', '.Feedback { border-left:', 'feedback base visible border'),
            ('border-color:CanvasText', 'border-color:#000', 'forced colors .feedback border-color'),
            ('border-left:5px solid #a23e00', 'border-left:5pxsolid #a23e00', 'feedback base visible border'),
            ('border-left:5px solid #a23e00', 'border-left:0', 'feedback base visible border'),
        )
        for before, after, message in cases:
            with self.subTest(after=after):
                self.assertIn(before, self.source)
                mutated = self.source.replace(before, after, 1)
                with self.assertRaises(AssertionError) as error:
                    check_media(mutated)
                self.assertEqual(str(error.exception), message)


if __name__ == '__main__':
    unittest.main()
