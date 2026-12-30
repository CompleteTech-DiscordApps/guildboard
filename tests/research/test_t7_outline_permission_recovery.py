"""Static control, label and feedback destinations in the outline exercise."""
from collections import Counter
from html.parser import HTMLParser
from pathlib import Path
import re
import unittest

ROOT = Path(__file__).resolve().parents[2]
HTML_PATH = ROOT / 'docs/research/t7-outline-prototype.html'
GUIDE_PATH = ROOT / 'docs/verification/t7-outline-permission-recovery.md'


class Elements(HTMLParser):
    VOID = {'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link',
            'meta', 'param', 'source', 'track', 'wbr'}

    def __init__(self, source):
        super().__init__(convert_charrefs=True)
        self.nodes = []
        self.stack = []
        self.feed(source)
        self.close()

    def handle_starttag(self, tag, attrs):
        node = {'tag': tag, 'attrs': dict(attrs), 'text': ''}
        self.nodes.append(node)
        if tag not in self.VOID:
            self.stack.append(node)

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag not in self.VOID:
            self.stack.pop()

    def handle_endtag(self, tag):
        for index in range(len(self.stack) - 1, -1, -1):
            if self.stack[index]['tag'] == tag:
                del self.stack[index:]
                break

    def handle_data(self, data):
        for node in self.stack:
            node['text'] += data


def validate(guide, html):
    nodes = Elements(html).nodes
    by_id = {}
    for node in nodes:
        identifier = node['attrs'].get('id')
        if identifier:
            by_id.setdefault(identifier, []).append(node)

    rows = re.findall(r'^\| `([\w-]+)` \| `(button|textarea|input|p|h2|ol)` \| ([^|]+) \|$', guide, re.M)
    expected = {
        'object-list', 'object-text', 'object-x', 'object-y', 'queue', 'permission',
        'disconnect', 'reconnect', 'verify', 'accept', 'reject', 'status', 'error',
        'lab-heading',
    }
    ids = [row[0] for row in rows]
    if set(ids) != expected or len(ids) != len(expected) or any(count != 1 for count in Counter(ids).values()):
        raise ValueError('missing, duplicate or unexpected guide control reference')

    for identifier, expected_tag, purpose in rows:
        matches = by_id.get(identifier, [])
        if len(matches) != 1 or matches[0]['tag'] != expected_tag:
            raise ValueError('reference must identify one element of expected type: ' + identifier)
        node = matches[0]
        if expected_tag in {'textarea', 'input'}:
            labels = [candidate for candidate in nodes
                      if candidate['tag'] == 'label' and candidate['attrs'].get('for') == identifier]
            if len(labels) != 1 or labels[0]['text'].strip() != purpose.strip():
                raise ValueError('label mismatch: ' + identifier)
        elif expected_tag == 'button' and node['text'].strip() != purpose.strip():
            raise ValueError('button name mismatch: ' + identifier)
        elif expected_tag == 'h2' and node['text'].strip() != purpose.strip():
            raise ValueError('heading name mismatch: ' + identifier)

    if by_id['permission'][0]['attrs'].get('tabindex') != '-1':
        raise ValueError('permission explanation is not a focus destination')
    status = by_id['status'][0]['attrs']
    if status.get('role') != 'status' or status.get('aria-live') != 'polite' or status.get('aria-atomic') != 'true':
        raise ValueError('status is not the polite atomic live region')
    if by_id['error'][0]['attrs'].get('role') != 'alert':
        raise ValueError('error destination is not an alert')
    if by_id['lab-heading'][0]['attrs'].get('tabindex') != '-1':
        raise ValueError('fixture heading is not programmatically focusable')

    for fragment in (
        "const permissionFocus=!canEdit()&&(active===$('queue')||active===$('accept'))",
        "if(permissionFocus) $('permission').focus()",
        "const labFocus=!pending&&(active===$('accept')||active===$('reject'))",
        "if(labFocus) $('lab-heading').focus()",
        "$('status').textContent = text",
        "$('error').textContent=draftError",
    ):
        if fragment not in html:
            raise ValueError('focus or feedback destination missing: ' + fragment)


class OutlinePermissionRecoveryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.guide = GUIDE_PATH.read_text(encoding='utf-8')
        cls.html = HTML_PATH.read_text(encoding='utf-8')

    def test_references_labels_and_destinations_match_prototype(self):
        validate(self.guide, self.html)

    def test_negative_markup_examples_are_rejected(self):
        cases = {
            'missing referenced control': (self.guide, self.html.replace('id="reconnect"', 'id="no-reconnect"')),
            'wrong control type': (self.guide, self.html.replace('<button id="verify">', '<p id="verify">', 1).replace('</button>\n    </div>', '</p>\n    </div>', 1)),
            'duplicate target': (self.guide, self.html.replace('<button id="reject">', '<button id="verify">', 1)),
            'missing label association': (self.guide, self.html.replace('for="object-x"', 'for="other-x"', 1)),
            'wrong label text': (self.guide, self.html.replace('Horizontal position</label>', 'Horizontal coordinate</label>', 1)),
            'missing permission focusability': (self.guide, self.html.replace('id="permission" tabindex="-1"', 'id="permission"', 1)),
            'status not polite': (self.guide, self.html.replace('aria-live="polite"', 'aria-live="assertive"', 1)),
            'missing status destination': (self.guide, self.html.replace("$('lab-heading').focus()", "$('other').focus()", 1)),
            'missing result focusability': (self.guide, self.html.replace('id="lab-heading" tabindex="-1"', 'id="lab-heading"', 1)),
            'missing alert role': (self.guide, self.html.replace('id="error" role="alert"', 'id="error" role="note"', 1)),
            'missing live feedback update': (self.guide, self.html.replace("$('status').textContent = text", "$('status').textContent = ''", 1)),
        }
        for name, (guide, html) in cases.items():
            with self.subTest(name=name):
                with self.assertRaises(ValueError):
                    validate(guide, html)


if __name__ == '__main__':
    unittest.main()
