"""Check the outline walkthrough's references against its local fixture."""
from collections import Counter
from html.parser import HTMLParser
from pathlib import Path
import re
import unittest

ROOT = Path(__file__).resolve().parents[2]
HTML = (ROOT / 'docs/research/t7-outline-prototype.html').read_text()
GUIDE_PATH = ROOT / 'docs/verification/t7-outline-drafts.md'


class Elements(HTMLParser):
    def __init__(self, source):
        super().__init__()
        self.elements = []
        self.stack = []
        self.feed(source)

    def handle_starttag(self, tag, attrs):
        node = {'tag': tag, 'attrs': dict(attrs), 'text': ''}
        self.elements.append(node)
        if tag not in {'input', 'meta', 'link', 'br', 'hr', 'img'}:
            self.stack.append(node)

    def handle_endtag(self, tag):
        for i in range(len(self.stack) - 1, -1, -1):
            if self.stack[i]['tag'] == tag:
                del self.stack[i:]
                break

    def handle_data(self, data):
        for node in self.stack:
            node['text'] += data


def validate(guide, html):
    elements = Elements(html).elements
    by_id = {}
    for node in elements:
        if 'id' in node['attrs']:
            by_id.setdefault(node['attrs']['id'], []).append(node)
    rows = re.findall(r'^\| `([\w-]+)` \| `(button|textarea|input|p|h2|ol)` \| ([^|]+) \|$', guide, re.M)
    expected = {'object-list', 'object-text', 'object-x', 'object-y', 'queue',
                'accept', 'reject', 'status', 'error', 'lab-heading'}
    ids = [row[0] for row in rows]
    if set(ids) != expected or any(n != 1 for n in Counter(ids).values()):
        raise ValueError('missing, duplicate or unexpected guide reference')
    for ident, tag, name in rows:
        matches = by_id.get(ident, [])
        if len(matches) != 1 or matches[0]['tag'] != tag:
            raise ValueError('reference must identify one element of the expected type: ' + ident)
        node = matches[0]
        if tag in {'textarea', 'input'}:
            labels = [n for n in elements if n['tag'] == 'label' and n['attrs'].get('for') == ident]
            if len(labels) != 1 or labels[0]['text'].strip() != name.strip():
                raise ValueError('label mismatch: ' + ident)
        elif tag in {'button', 'h2'} and node['text'].strip() != name.strip():
            raise ValueError('name mismatch: ' + ident)
    if by_id['status'][0]['attrs'].get('role') != 'status' or by_id['status'][0]['attrs'].get('aria-live') != 'polite':
        raise ValueError('status is not a polite live region')
    if by_id['error'][0]['attrs'].get('role') != 'alert':
        raise ValueError('error is not an alert')
    if by_id['lab-heading'][0]['attrs'].get('tabindex') != '-1':
        raise ValueError('focus destination is not programmatically focusable')
    # Object buttons are created at runtime, so they cannot be found as static tags.
    for fragment in ("document.createElement('button')", "button.dataset.object=object.id", "button.textContent=object.name", "name:'Kickoff note'", "name:'Next step'", "$('object-text').focus()", "$('lab-heading').focus()"):
        if fragment not in html:
            raise ValueError('dynamic control or focus reference missing: ' + fragment)


class OutlineDraftReferences(unittest.TestCase):
    def test_guide_references_fixture(self):
        validate(GUIDE_PATH.read_text(), HTML)

    def test_broken_references_are_rejected(self):
        guide = GUIDE_PATH.read_text()
        cases = [
            (guide.replace('`object-x` | `input`', '`missing-x` | `input`'), HTML),
            (guide, HTML.replace('id="queue"', 'id="missing-queue"')),
            (guide, HTML.replace('id="queue"', 'id="queue" id="queue"', 1).replace('<button id="reject"', '<button id="queue"')),
            (guide, HTML.replace('for="object-x"', 'for="other"')),
            (guide, HTML.replace('role="status"', 'role="note"')),
            (guide, HTML.replace('id="lab-heading" tabindex="-1"', 'id="lab-heading"')),
            (guide, HTML.replace("$('lab-heading').focus()", "$('other').focus()")),
        ]
        for bad_guide, bad_html in cases:
            with self.subTest(sample=bad_html[:60], changed=bad_guide != guide):
                with self.assertRaises(ValueError):
                    validate(bad_guide, bad_html)


if __name__ == '__main__':
    unittest.main()
