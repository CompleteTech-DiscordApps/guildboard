"""Static relationships in the T7 outline fixture; no browser execution."""

from html.parser import HTMLParser
from pathlib import Path
import unittest


PROTOTYPE = Path(__file__).resolve().parents[2] / 'docs/research/t7-outline-prototype.html'
VOID = {'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'}


class Node:
    def __init__(self, tag, attrs, parent=None):
        self.tag, self.attrs, self.parent = tag, dict(attrs), parent
        self.children = []
        self.text = ''

    def content(self):
        return ' '.join((self.text + ' ' + ' '.join(c.content() for c in self.children)).split())

    def within(self, ancestor):
        node = self.parent
        while node:
            if node is ancestor:
                return True
            node = node.parent
        return False


class Tree(HTMLParser):
    def __init__(self, source):
        super().__init__(convert_charrefs=True)
        self.root = Node('root', [])
        self.stack = [self.root]
        self.nodes = []
        self.feed(source)
        self.close()

    def handle_starttag(self, tag, attrs):
        node = Node(tag, attrs, self.stack[-1])
        self.stack[-1].children.append(node)
        self.nodes.append(node)
        if tag not in VOID:
            self.stack.append(node)

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag not in VOID:
            self.stack.pop()

    def handle_endtag(self, tag):
        for i in range(len(self.stack) - 1, 0, -1):
            if self.stack[i].tag == tag:
                del self.stack[i:]
                break

    def handle_data(self, data):
        self.stack[-1].text += data


def check_structure(source):
    tree = Tree(source)

    def require(condition, message):
        if not condition:
            raise AssertionError(message)

    def target(identifier):
        matches = [n for n in tree.nodes if n.attrs.get('id') == identifier]
        require(len(matches) == 1, 'unique target: ' + identifier)
        return matches[0]

    skip = [n for n in tree.nodes if n.tag == 'a' and 'skip' in n.attrs.get('class', '').split()]
    require(len(skip) == 1 and skip[0].content() == 'Skip to objects', 'skip link')
    href = skip[0].attrs.get('href', '')
    require(href == '#objects', 'skip destination')
    heading = target(href[1:])
    require(heading.tag == 'h2' and heading.attrs.get('tabindex') == '-1'
            and heading.content() == 'Objects in reading order', 'reading-order heading')
    section = target('object-section')
    objects = target('object-list')
    require(section.tag == 'section' and section.attrs.get('aria-labelledby') == 'objects'
            and heading.within(section) and objects.within(section) and objects.tag == 'ol'
            and tree.nodes.index(heading) < tree.nodes.index(objects), 'ordered object list')

    editor = target('editor')
    require(editor.tag == 'form', 'editor form')
    for identifier, label_text, tag, control_type in [
        ('object-text', 'Object text', 'textarea', None),
        ('object-x', 'Horizontal position', 'input', 'number'),
        ('object-y', 'Vertical position', 'input', 'number'),
    ]:
        control = target(identifier)
        labels = [n for n in tree.nodes if n.tag == 'label' and n.attrs.get('for') == identifier]
        require(len(labels) == 1 and labels[0].content() == label_text
                and labels[0].within(editor) and control.within(editor)
                and control.tag == tag and (control_type is None or control.attrs.get('type') == control_type),
                'editor label and control: ' + identifier)

    queue, limits = target('queue'), target('limits')
    require(queue.tag == 'button' and queue.attrs.get('type') == 'submit' and queue.within(editor)
            and queue.attrs.get('aria-describedby', '').split() == ['limits']
            and limits.within(editor) and 'Positions: 0–1000 local units.' in limits.content()
            and 'Text: 1–200 characters.' in limits.content(), 'queue description')
    error, status = target('error'), target('status')
    require(error is not status and error.attrs.get('role') == 'alert' and error.within(editor)
            and status.attrs.get('role') == 'status' and status.attrs.get('aria-live') == 'polite'
            and status.attrs.get('aria-atomic') == 'true', 'separate feedback regions')

    guide, guide_heading, close = target('guide'), target('guide-heading'), target('close-guide')
    require(guide.tag == 'dialog' and guide.attrs.get('aria-labelledby') == 'guide-heading'
            and guide_heading.within(guide) and guide_heading.tag == 'h2' and guide_heading.content()
            and close.within(guide) and close.tag == 'button' and 'autofocus' in close.attrs
            and close.content() == 'Close guide', 'named guide and close button')
    permission, lab = target('permission'), target('lab-heading')
    require(permission.tag == 'p' and permission.attrs.get('tabindex') == '-1'
            and permission.content() and lab.tag == 'h2' and lab.attrs.get('tabindex') == '-1'
            and lab.content() == 'Fixture state controls', 'focus destinations')


class OutlineStructureTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.source = PROTOTYPE.read_text(encoding='utf-8')

    def test_original_structure(self):
        check_structure(self.source)

    def test_mutations_are_rejected(self):
        mutations = {
            'swapped coordinates': self.source.replace('for="object-x">Horizontal position', 'for="object-y">Horizontal position').replace('for="object-y">Vertical position', 'for="object-x">Vertical position'),
            'duplicate skip target': self.source.replace('<h2 id="objects"', '<p id="objects"></p><h2 id="objects"'),
            'duplicate label target': self.source.replace('id="object-x" type=', 'id="object-y" type='),
            'broken description': self.source.replace('aria-describedby="limits"', 'aria-describedby="missing"'),
            'duplicate description target': self.source.replace('<small id="limits">', '<small id="limits"></small><small id="limits">'),
            'missing permission destination': self.source.replace('id="permission"', 'id="missing-permission"'),
            'missing fixture destination': self.source.replace('id="lab-heading" tabindex="-1"', 'id="missing-lab" tabindex="-1"'),
            'unfocusable fixture destination': self.source.replace('id="lab-heading" tabindex="-1"', 'id="lab-heading"'),
            'unnamed dialog': self.source.replace('aria-labelledby="guide-heading"', 'aria-labelledby="missing"'),
            'missing autofocus': self.source.replace('id="close-guide" autofocus', 'id="close-guide"'),
            'status no longer polite': self.source.replace('aria-live="polite"', 'aria-live="assertive"'),
        }
        for name, mutated in mutations.items():
            with self.subTest(name=name):
                self.assertNotEqual(mutated, self.source)
                with self.assertRaises(AssertionError):
                    check_structure(mutated)


if __name__ == '__main__':
    unittest.main()
