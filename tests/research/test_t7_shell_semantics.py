"""Static navigation semantics for the offline T7 manual scenarios.

This parses markup only; it does not run JavaScript or establish browser focus,
actual announcements, or assistive-technology support.
"""
from collections import Counter
from html.parser import HTMLParser
from pathlib import Path
import unittest


FIXTURE = Path(__file__).resolve().parents[2] / 'research-fixtures/t7-shell/index.html'
VOID = {'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link',
        'meta', 'param', 'source', 'track', 'wbr'}


class Element:
    def __init__(self, tag, attrs, parent):
        self.tag = tag
        self.attrs = dict(attrs)
        self.parent = parent
        self.children = []
        self.text = ''

    def content(self):
        return ' '.join((self.text + ' ' + ' '.join(c.content() for c in self.children)).split())

    def inside(self, ancestor):
        node = self.parent
        while node is not None:
            if node is ancestor:
                return True
            node = node.parent
        return False


class ShellParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.root = Element('root', [], None)
        self.stack = [self.root]
        self.elements = []

    def handle_starttag(self, tag, attrs):
        node = Element(tag, attrs, self.stack[-1])
        self.stack[-1].children.append(node)
        self.elements.append(node)
        if tag not in VOID:
            self.stack.append(node)

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        if tag not in VOID:
            self.stack.pop()

    def handle_endtag(self, tag):
        for index in range(len(self.stack) - 1, 0, -1):
            if self.stack[index].tag == tag:
                del self.stack[index:]
                break

    def handle_data(self, data):
        if self.stack[-1].tag not in ('script', 'style'):
            self.stack[-1].text += data


def semantic_errors(markup):
    parser = ShellParser()
    parser.feed(markup)
    elements = parser.elements
    errors = []
    counts = Counter(e.attrs['id'] for e in elements if 'id' in e.attrs)
    for identifier, count in counts.items():
        if count != 1:
            errors.append(f'K1/K2/K3/SR2: duplicate ID {identifier} ({count} elements)')

    def by_id(identifier, task):
        matches = [e for e in elements if e.attrs.get('id') == identifier]
        if len(matches) != 1:
            errors.append(f'{task}: expected one target #{identifier}, found {len(matches)}')
            return None
        return matches[0]

    def check(condition, task, detail):
        if not condition:
            errors.append(f'{task}: {detail}')

    def named_region(identifier, tag, title_id, title, task):
        region = by_id(identifier, task)
        heading = by_id(title_id, task)
        if region and heading:
            check(region.tag == tag, task, f'#{identifier} must be a {tag}')
            check(region.attrs.get('aria-labelledby', '').split() == [title_id], task,
                  f'#{identifier} must reference #{title_id} for its name')
            check(heading.inside(region) and heading.tag in ('h1', 'h2', 'h3', 'h4', 'h5', 'h6')
                  and heading.content() == title, task,
                  f'#{title_id} must be the {title} heading inside #{identifier}')
        return region, heading

    outline_title = by_id('outline-title', 'SR2 Accepted note')
    outline = outline_title.parent if outline_title else None
    check(bool(outline and outline.tag == 'section' and
               outline.attrs.get('aria-labelledby', '').split() == ['outline-title'] and
               outline_title.tag in ('h1', 'h2', 'h3', 'h4', 'h5', 'h6') and
               outline_title.content() == 'Accepted note'), 'SR2 Accepted note',
          'section must be named by its Accepted note heading')
    editor_title = by_id('object-editor', 'K1/K2/SR2 Note editor')
    editor = editor_title.parent if editor_title else None
    check(bool(editor and editor.tag == 'section' and
               editor.attrs.get('aria-labelledby', '').split() == ['object-editor'] and
               editor_title.tag in ('h1', 'h2', 'h3', 'h4', 'h5', 'h6') and
               editor_title.content() == 'Note editor' and
               editor_title.attrs.get('tabindex') == '-1'), 'K1/K2/SR2 Note editor',
          'section must name its focusable Note editor heading')
    skip = by_id('skip-to-object', 'K1/K2 skip link')
    check(bool(skip and skip.tag == 'a' and skip.content() == 'Skip to note editor' and
               skip.attrs.get('href') == '#object-editor' and editor_title),
          'K1/K2 skip link', 'link must target the Note editor heading')

    dialog, _ = named_region('details-dialog', 'dialog', 'details-title', 'Board details',
                             'K3/SR3 Board details')
    trigger = by_id('board-details', 'K3/SR3 Board details')
    close = by_id('details-close', 'K3/SR3 Board details')
    check(bool(trigger and trigger.tag == 'button' and trigger.content() == 'Board details'),
          'K3/SR3 Board details', 'opening control must be a Board details button')
    check(bool(close and dialog and close.inside(dialog) and close.tag == 'button' and
               close.content() == 'Close' and 'autofocus' in close.attrs and
               'disabled' not in close.attrs), 'K3/SR3 Board details',
          'initial focus control must be the enabled autofocus Close button in the dialog')
    autofocus = [e for e in elements if dialog and e.inside(dialog) and 'autofocus' in e.attrs]
    check(autofocus == [close], 'K3/SR3 Board details', 'dialog must have only one autofocus control')

    controls = []
    for identifier, label, input_type in [('note-text', 'Note text', 'text'),
                                           ('note-x', 'Horizontal position', 'number')]:
        task = f'K1/K2 {label}'
        control = by_id(identifier, task)
        labels = [e for e in elements if e.tag == 'label' and e.content() == label]
        check(bool(control and control.tag == 'input' and control.attrs.get('type') == input_type
                   and editor and control.inside(editor)), task,
              f'#{identifier} must be a native {input_type} input in the editor')
        check(len(labels) == 1 and labels[0].attrs.get('for') == identifier and
              control is not None and counts[identifier] == 1, task,
              f'visible label {label} must target #{identifier} uniquely')
        controls.append(control)
    save = by_id('save', 'K1/K2 Save note')
    check(bool(save and save.tag == 'button' and save.attrs.get('type') == 'submit' and
               save.content() == 'Save note' and editor and save.inside(editor)),
          'K1/K2 Save note', 'Save note must be a submit button in the editor')
    ordered = [skip, trigger, *controls, save]
    check(all(ordered) and [elements.index(e) for e in ordered] ==
          sorted(elements.index(e) for e in ordered), 'K2 viewer navigation',
          'skip, Board details, Note text, Horizontal position and Save note must be in order')

    for identifier, role, in_dialog, task in [
        ('save-status', 'status', False, 'SR4/SR5/SR6 shell status'),
        ('save-error', 'alert', False, 'K5/SR5/SR6 shell alert'),
        ('details-status', 'status', True, 'SR4 Board details status'),
        ('details-error', 'alert', True, 'SR5 Board details alert'),
    ]:
        region = by_id(identifier, task)
        check(bool(region and dialog and region.attrs.get('role') == role and
                   region.attrs.get('aria-atomic') == 'true' and
                   region.inside(dialog) == in_dialog), task,
              f'#{identifier} must be an atomic {role} '
              f'{"inside" if in_dialog else "outside"} Board details')
    return errors


class ShellSemanticsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.markup = FIXTURE.read_text(encoding='utf-8')

    def test_real_fixture(self):
        self.assertEqual([], semantic_errors(self.markup))

    def assert_mutation(self, old, new, *diagnostic_parts):
        self.assertEqual(self.markup.count(old), 1, 'mutation must identify one fixture fragment')
        errors = semantic_errors(self.markup.replace(old, new, 1))
        self.assertTrue(any(all(part in error for part in diagnostic_parts) for error in errors), errors)

    def test_duplicate_id_reports_affected_target(self):
        self.assert_mutation('id="note-x"', 'id="note-text"', 'duplicate ID', 'note-text')

    def test_swapped_labels_report_each_affected_task(self):
        markup = self.markup.replace('for="note-text"', 'for="TEMP"', 1)
        markup = markup.replace('for="note-x"', 'for="note-text"', 1)
        markup = markup.replace('for="TEMP"', 'for="note-x"', 1)
        errors = semantic_errors(markup)
        for task in ('K1/K2 Note text', 'K1/K2 Horizontal position'):
            self.assertTrue(any(task in error and 'label' in error for error in errors), errors)

    def test_missing_heading_target_reports_skip_task(self):
        self.assert_mutation('id="object-editor"', 'id="missing-editor"', 'K1/K2 skip link')

    def test_misplaced_feedback_reports_dialog_task(self):
        self.assert_mutation('<p id="details-status" role="status" aria-atomic="true"></p>',
                             '', 'SR4 Board details status')
        markup = self.markup.replace('<p id="details-status" role="status" aria-atomic="true"></p>', '', 1)
        markup = markup.replace('<main id="shell">', '<main id="shell"><p id="details-status" role="status" aria-atomic="true"></p>', 1)
        self.assertTrue(any('SR4 Board details status' in error and 'inside' in error
                            for error in semantic_errors(markup)))


if __name__ == '__main__':
    unittest.main()
