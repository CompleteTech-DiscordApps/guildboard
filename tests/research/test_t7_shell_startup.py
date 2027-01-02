"""Inspect the offline shell's initial markup, before its script executes.

These checks do not establish computed visibility, assistive technology behavior,
script execution, or server-side access control.
"""
from html.parser import HTMLParser
from pathlib import Path
import unittest


FIXTURE = Path(__file__).resolve().parents[2] / 'research-fixtures/t7-shell/index.html'
INIT_ID = 'shell-init'
INIT_TAG = f'<script id="{INIT_ID}">'
VOID = {'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link',
        'meta', 'param', 'source', 'track', 'wbr'}
# HTML tree construction, "The rules for parsing tokens in foreign content".
FOREIGN_BREAKOUT = {
    'b', 'big', 'blockquote', 'body', 'br', 'center', 'code', 'dd', 'div', 'dl', 'dt',
    'em', 'embed', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'head', 'hr', 'i', 'img', 'li',
    'listing', 'menu', 'meta', 'nobr', 'ol', 'p', 'pre', 'ruby', 's', 'small', 'span',
    'strong', 'strike', 'sub', 'sup', 'table', 'tt', 'u', 'ul', 'var',
}
TEXT_ONLY = ('script', 'style', 'xmp', 'iframe', 'noembed', 'noframes', 'textarea', 'title')
# Classic JavaScript MIME types recognized by HTML.
JAVASCRIPT_TYPES = {
    'application/ecmascript', 'application/javascript', 'application/x-ecmascript',
    'application/x-javascript', 'text/ecmascript', 'text/javascript', 'text/javascript1.0',
    'text/javascript1.1', 'text/javascript1.2', 'text/javascript1.3', 'text/javascript1.4',
    'text/javascript1.5', 'text/jscript', 'text/livescript', 'text/x-ecmascript',
    'text/x-javascript',
}
SIMULATION = ('accept', 'reject', 'stale-receipt', 'interrupt', 'reconnect',
              'lose-write', 'lose-read')


class Node:
    def __init__(self, tag, attrs, parent):
        self.tag, self.parent = tag, parent
        # HTML ignores later occurrences of the same attribute.
        self.attrs = {}
        for name, value in attrs:
            self.attrs.setdefault(name, value)
        self.namespace = parent.child_namespace(tag) if parent else 'html'
        # Track foreign content in templates without exposing the fragment.
        self.is_template = self.is_html('template')
        self.in_template = self.is_template or (parent is not None and parent.in_template)
        # Require the instruction outside selects, regardless of option state.
        # Supporting browsers suppress the other elements' child text.
        self.hidden = (tag in ('audio', 'video', 'iframe', 'noembed', 'noframes', 'rp',
                               'select', 'datalist', 'progress', 'meter', 'title') or
                       (self.namespace == 'svg' and tag in (
                           'desc', 'metadata', 'defs', 'symbol', 'clippath', 'mask', 'marker',
                           'pattern')) or
                       (self.namespace == 'math' and tag == 'mphantom') or
                       (self.namespace == 'math' and parent.tag == 'semantics' and
                        tag in ('annotation', 'annotation-xml')) or
                       'hidden' in self.attrs or
                       'popover' in self.attrs or
                       (tag == 'dialog' and 'open' not in self.attrs) or
                       (self.attrs.get('aria-hidden') or '').lower() == 'true' or
                       (parent is not None and parent.hidden))
        self.closed_details = tag == 'details' and 'open' not in self.attrs
        self.summary_seen = False
        if parent is not None and parent.closed_details:
            # Only the first direct summary escapes the collapsed body.
            if tag == 'summary' and not parent.summary_seen:
                parent.summary_seen = True
            else:
                self.hidden = True
        self.implicit_form = None
        self.has_child_element = False
        self.text = ''
        self.readable_text = ''

    def is_html(self, tag):
        return self.namespace == 'html' and self.tag == tag

    def initialization_kind(self):
        if self.attrs.get('id') != INIT_ID or 'src' in self.attrs or not self.text.strip():
            return None
        kind = self.attrs.get('type')
        if 'type' not in self.attrs and self.attrs.get('language'):
            kind = 'text/' + self.attrs['language']
        if not kind:
            kind = 'text/javascript'
        kind = kind.strip(' \t\n\r\f').lower()
        if kind == 'module':
            return 'module'
        if kind in JAVASCRIPT_TYPES and 'nomodule' not in self.attrs:
            return 'classic'
        return None

    def is_submitter(self):
        kind = (self.attrs.get('type') or '').lower()
        if self.is_html('input'):
            return kind in ('submit', 'image')
        if not self.is_html('button') or kind in ('button', 'reset'):
            return False
        # In the Auto state, command buttons and select children do not submit.
        return kind == 'submit' or ('command' not in self.attrs and
                                    'commandfor' not in self.attrs and
                                    not self.parent.is_html('select'))

    def allows_text(self):
        # SVG text spans and links need an enclosing text element.
        node = self
        while node.namespace == 'svg' and node.tag in ('tspan', 'textpath', 'a'):
            node = node.parent
        return node.namespace != 'svg' or node.tag in ('text', 'foreignobject')

    def child_namespace(self, tag):
        # HTML children at foreign integration points follow HTML slash rules.
        if self.namespace == 'svg' and self.tag not in ('foreignobject', 'desc', 'title'):
            return 'svg'
        if self.namespace == 'math':
            if self.tag in ('mi', 'mo', 'mn', 'ms', 'mtext'):
                if tag in ('mglyph', 'malignmark'):
                    return 'math'
            elif self.tag == 'annotation-xml':
                encoding = (self.attrs.get('encoding') or '').lower()
                if tag != 'svg' and encoding not in ('text/html', 'application/xhtml+xml'):
                    return 'math'
            else:
                return 'math'
        return tag if tag in ('svg', 'math') else 'html'

    def content(self, *, readable_only=False):
        text = self.readable_text if readable_only else self.text
        return ' '.join(text.split())

    def inside(self, ancestor):
        node = self.parent
        while node:
            if node is ancestor:
                return True
            node = node.parent
        return False


class StartupParser(HTMLParser):
    # Older HTMLParser versions only tokenize script and style as text.
    # Use their raw text mode for element detection, preserving native
    # character reference handling where RCDATA is supported.
    if not hasattr(HTMLParser, 'RCDATA_CONTENT_ELEMENTS'):
        CDATA_CONTENT_ELEMENTS = TEXT_ONLY

    def __init__(self, *, scripting=True):
        super().__init__(convert_charrefs=True)
        # Use raw text even on Python versions without HTMLParser(scripting=...).
        if scripting:
            self.CDATA_CONTENT_ELEMENTS = (*self.CDATA_CONTENT_ELEMENTS, 'noscript')
        self.check_startup = scripting
        self.root = Node('root', [], None)
        self.stack = [self.root]
        self.nodes = []
        self.active_form = None
        self.init_id_count = 0
        self.script_seen = False
        self.module_seen = False
        self.plaintext = False

    def set_cdata_mode(self, elem, **kwargs):
        # HTMLParser switches by tag name alone, even for SVG title and style.
        if self.stack[-1].namespace == 'html':
            super().set_cdata_mode(elem, **kwargs)

    def leave_foreign_content(self, tag):
        # Breakout tags become HTML children at the nearest integration point
        # or HTML ancestor, even through multiple levels of SVG or MathML.
        while self.stack[-1].child_namespace(tag) != 'html':
            self.stack.pop()

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs, trailing_slash=True)

    def handle_starttag(self, tag, attrs, *, trailing_slash=False):
        if self.plaintext:
            return
        if tag in FOREIGN_BREAKOUT or (tag == 'font' and any(
                name in ('color', 'face', 'size') for name, _ in attrs)):
            self.leave_foreign_content(tag)
        node = Node(tag, attrs, self.stack[-1])
        html = node.namespace == 'html'
        # HTMLParser skips its usual text mode switch for slash-terminated tags.
        if trailing_slash and html and (tag in TEXT_ONLY or tag in self.CDATA_CONTENT_ELEMENTS):
            self.set_cdata_mode(tag)
        # Even a literal </plaintext> cannot resume markup parsing.
        self.plaintext = html and tag == 'plaintext'
        active = not node.in_template
        if active and node.is_html('form'):
            # HTML ignores a second start tag while the form pointer is set,
            # even if an ancestor end tag popped the form from the stack.
            if self.active_form is not None:
                return
            self.active_form = node
        if (active and html and 'form' not in node.attrs and
                tag in ('button', 'fieldset', 'input', 'object', 'output', 'select', 'textarea')):
            # The parser's form pointer can outlive the form's stack entry.
            node.implicit_form = self.active_form
        # Keep tracking ID uniqueness after a classic script, but freeze startup markup.
        if active and node.attrs.get('id') == INIT_ID:
            self.init_id_count += 1
        if not self.script_seen:
            node.parent.has_child_element = True
            if active:
                self.nodes.append(node)
        # Only foreign elements honor the slash. HTML void elements never open.
        if (html and tag not in VOID) or (not html and not trailing_slash):
            self.stack.append(node)

    def handle_endtag(self, tag):
        if self.plaintext:
            return
        if tag in ('br', 'p'):
            self.leave_foreign_content(tag)
        for i in range(len(self.stack) - 1, 0, -1):
            node = self.stack[i]
            if node.tag == tag:
                if self.check_startup and node.is_html('script') and node in self.nodes:
                    kind = node.initialization_kind()
                    # Modules do not block parsing. Keep checking later markup.
                    if kind == 'module':
                        self.module_seen = True
                    elif kind == 'classic':
                        self.script_seen = True
                if node is self.active_form:
                    # HTML removes just the form, leaving open children in place.
                    self.active_form = None
                    del self.stack[i]
                else:
                    del self.stack[i:]
                return
            if node.is_template:
                return  # Inert markup cannot close an active form.
        if tag == 'form':
            # The active form may already have been popped with its parent.
            self.active_form = None

    def handle_data(self, data):
        current = self.stack[-1]
        if self.script_seen or current.in_template:
            return
        if current.tag == 'script':
            current.text += data
        elif current.tag != 'style':
            # Bare text inside details also belongs to the disclosure body.
            readable = not current.hidden and not current.closed_details and current.allows_text()
            for node in self.stack:
                node.text += data
                if readable:
                    node.readable_text += data


def startup_errors(markup):
    parser = StartupParser()
    parser.feed(markup)
    errors = []

    def require(condition, message):
        if not condition:
            errors.append(message)

    def target(identifier):
        found = [n for n in parser.nodes if n.attrs.get('id') == identifier]
        require(len(found) == 1, f'#{identifier}: expected exactly one element before script')
        return found[0] if len(found) == 1 else None

    require(parser.init_id_count <= 1, 'duplicate #shell-init')
    require(parser.script_seen or parser.module_seen, 'missing initialization script')
    # Only the scripting-disabled parse can tell which fallback text is readable.
    fallback = StartupParser(scripting=False)
    fallback.feed(markup)
    noscripts = [n for n in fallback.nodes if n.is_html('noscript')]
    require(sum(n.is_html('noscript') for n in parser.nodes) == 1 and
            len(noscripts) == 1 and
            noscripts[0].content(readable_only=True) == 'Enable JavaScript to run the shell fixture.',
            'noscript: readable JavaScript instruction required')

    for identifier in ('role-label', 'accepted-text', 'accepted-x', 'accepted-revision',
                       'save-status', 'save-error', 'details-status', 'details-error'):
        node = target(identifier)
        require(bool(node and not node.has_child_element and not node.content() and
                     not node.attrs.get('value')), f'#{identifier}: must start empty')

    skip = target('skip-to-object')
    require(bool(skip and skip.is_html('a') and 'hidden' in skip.attrs and
                 skip.attrs.get('href') == '#object-editor' and skip.content()),
            '#skip-to-object: hidden skip link required')
    details = target('board-details')
    require(bool(details and details.is_html('button') and 'hidden' in details.attrs and
                 details.attrs.get('type') == 'button' and details.content() == 'Board details'),
            '#board-details: hidden details trigger required')

    workspace = target('workspace')
    simulation = target('simulation')
    for identifier, container in (('workspace', workspace), ('simulation', simulation)):
        require(bool(container and container.namespace == 'html' and 'hidden' in container.attrs),
                f'#{identifier}: must start hidden')
    for identifier in ('accepted-text', 'accepted-x', 'accepted-revision', 'object-editor',
                       'note-form', 'note-text', 'note-x', 'save'):
        node = target(identifier)
        require(bool(node and workspace and node.inside(workspace)),
                f'#{identifier}: must remain inside hidden workspace')
    for identifier in SIMULATION:
        node = target(identifier)
        require(bool(node and node.is_html('button') and node.attrs.get('type') == 'button' and
                     node.content() and simulation and node.inside(simulation)),
                f'#{identifier}: must remain a control inside hidden simulation')
    form = target('note-form')
    require(bool(form and form.is_html('form')), '#note-form: form element required')

    def belongs_to_note_form(control):
        # An explicit owner can point forward to a form anywhere in the document.
        if 'form' in control.attrs:
            return control.attrs['form'] == 'note-form'
        return form is not None and control.implicit_form is form

    def in_note_form(control):
        return control.inside(form) and belongs_to_note_form(control)

    for control in parser.nodes:
        if control.is_submitter() and belongs_to_note_form(control):
            require(control.inside(workspace), '#note-form: submitter outside hidden workspace')
            require('disabled' in control.attrs or control.attrs.get('aria-disabled') == 'true',
                    '#note-form: submitter must start unavailable')

    for identifier in ('note-text', 'note-x'):
        node = target(identifier)
        require(bool(node and node.is_html('input') and 'readonly' in node.attrs and
                     not node.attrs.get('value', '') and in_note_form(node)),
                f'#{identifier}: empty read-only input inside form required')
    save = target('save')
    require(bool(save and save.is_html('button') and save.attrs.get('type') == 'submit' and
                 save.attrs.get('aria-disabled') == 'true' and save.content() == 'Save note' and
                 in_note_form(save)), '#save: unavailable submit control required')
    dialog = target('details-dialog')
    require(bool(dialog and dialog.is_html('dialog') and 'open' not in dialog.attrs),
            '#details-dialog: dialog must start closed')
    close = target('details-close')
    require(bool(close and dialog and close.inside(dialog) and close.is_html('button')),
            '#details-close: must remain inside dialog')
    return errors


class StartupMarkupTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.markup = FIXTURE.read_text(encoding='utf-8')

    def test_fixture(self):
        self.assertEqual([], startup_errors(self.markup))

    def assert_mutation(self, old, new, diagnostic):
        self.assertEqual(1, self.markup.count(old))
        errors = startup_errors(self.markup.replace(old, new, 1))
        self.assertTrue(any(diagnostic in error for error in errors), errors)

    def test_exposed_control(self):
        self.assert_mutation('<div hidden id="workspace">', '<div id="workspace">', '#workspace')

    def test_moved_workspace_action(self):
        button = '<button id="save" type="submit" aria-disabled="true">Save note</button>'
        markup = self.markup.replace(button, '', 1).replace('<main id="shell">',
                                                               '<main id="shell">' + button, 1)
        self.assertTrue(any('#save: must remain inside hidden workspace' in e
                            for e in startup_errors(markup)))

    def test_external_note_submitters(self):
        main = '<main id="shell">'
        for control in ('<button type="submit" form="note-form">Save note</button>',
                        '<button form="note-form">Save</button>',
                        '<button type="unknown" form="note-form">Save</button>',
                        '<input type="SUBMIT" form="note-form">',
                        '<input type="image" form="note-form" alt="Save">'):
            with self.subTest(control=control):
                self.assert_mutation(main, main + control,
                                     '#note-form: submitter outside hidden workspace')

    def test_external_submitters_after_foreign_breakout(self):
        button = '<button form="note-form">Save</button>'
        for fragment in (
                f'<svg><p>{button}</p></svg>',
                '<svg><g><div><input type="submit" form="note-form"></div></g></svg>',
                f'<math><mrow><span>{button}</span></mrow></math>',
                f'<svg><font color="red">{button}</font></svg>',
                f'<svg><style><br>{button}</style></svg>',
                f'<svg><title>{button}</title></svg>',
                f'<math></p>{button}</math>',
                f'<svg></br>{button}</svg>'):
            with self.subTest(fragment=fragment):
                self.assert_mutation(INIT_TAG, fragment + INIT_TAG,
                                     '#note-form: submitter outside hidden workspace')

    def test_foreign_breakout_stops_at_integration_point(self):
        parser = StartupParser()
        parser.feed('<svg><foreignObject><math><mrow><div></div></foreignObject>'
                    '<font><button/></font></svg>')
        div, font, button = parser.nodes[-3:]
        self.assertTrue(div.is_html('div'))
        self.assertEqual('foreignobject', div.parent.tag)
        self.assertEqual('svg', font.namespace)
        self.assertFalse(button.is_submitter())

    def test_submitter_before_shell_initialization(self):
        button = '<button form="note-form">Save</button>'
        for prefix in ('<script type="application/json">{}</script>',
                       '<script type="text/plain">example</script>',
                       '<script type="importmap">{}</script>',
                       '<script></script>', '<script>console.log(1)</script>',
                       '<script>/* document.getElementById("workspace").hidden = false */</script>',
                       '''<script>'document.getElementById("workspace").hidden = false'</script>'''):
            with self.subTest(prefix=prefix):
                self.assert_mutation(INIT_TAG, prefix + button + INIT_TAG,
                                     '#note-form: submitter outside hidden workspace')

    def test_initialization_requires_id(self):
        self.assert_mutation(INIT_TAG, '<script>', 'missing initialization script')

    def test_duplicate_initialization_id(self):
        duplicate = INIT_TAG + '/* document.getElementById("workspace").hidden = false */</script>'
        self.assert_mutation(INIT_TAG, duplicate + INIT_TAG, 'duplicate #shell-init')

    def test_inactive_script_cannot_initialize_shell(self):
        self.assert_mutation(INIT_TAG, INIT_TAG + '</script><script>', 'missing initialization script')
        for attrs in ('type="application/json"', 'language="data"', 'nomodule',
                      'src="other.js"', 'type="text/plain" type="text/javascript"'):
            with self.subTest(attrs=attrs):
                self.assert_mutation(INIT_TAG, f'<script id="{INIT_ID}" {attrs}>',
                                     'missing initialization script')

    def test_classic_script_ends_startup(self):
        for attrs in ('type=" Text/JavaScript "', 'type=""', 'language="JavaScript"'):
            with self.subTest(attrs=attrs):
                markup = self.markup.replace(INIT_TAG, f'<script id="{INIT_ID}" {attrs}>')
                after = '</script><button form="note-form">Save</button>'
                self.assertEqual([], startup_errors(markup.replace('</script>', after)))

    def test_module_does_not_stop_parsing(self):
        markup = self.markup.replace(INIT_TAG, f'<script id="{INIT_ID}" type="module">')
        self.assertEqual([], startup_errors(markup))
        after = '</script><button form="note-form">Save</button>'
        self.assertIn('#note-form: submitter outside hidden workspace',
                      startup_errors(markup.replace('</script>', after)))

    def test_data_block_before_workspace(self):
        main = '<main id="shell">'
        data = """<script type="application/json">"<button form='note-form'>"</script>"""
        self.assertEqual([], startup_errors(self.markup.replace(main, data + main)))

    def test_additional_note_submitter_must_start_unavailable(self):
        control = '<button>Save again</button>'
        self.assert_mutation('</form>', control + '</form>',
                             '#note-form: submitter must start unavailable')

    def test_implicit_submitter_after_workspace_pops_note_form(self):
        simulation = '<section hidden id="simulation"'
        markup = self.markup.replace('</form>', '')
        for control in ('<button>Save</button>', '<input type="submit">', '<input type="image">'):
            with self.subTest(control=control):
                exposed = control + '</form>' + simulation
                errors = startup_errors(markup.replace(simulation, exposed))
                self.assertIn('#note-form: submitter outside hidden workspace', errors)
                self.assertIn('#note-form: submitter must start unavailable', errors)
                closed = '</form>' + control + simulation
                self.assertEqual([], startup_errors(markup.replace(simulation, closed)))

    def test_unrelated_or_unavailable_controls(self):
        main = '<main id="shell">'
        for control in ('<button type="button" form="note-form">Help</button>',
                        '<button commandfor="details-dialog" form="note-form">Open</button>',
                        '<select><button form="note-form">Choose</button></select>',
                        '<input type="reset" form="note-form">',
                        '<button form="other">Submit</button>',
                        '<template><button form="note-form">Save</button></template>'):
            with self.subTest(control=control):
                self.assertEqual([], startup_errors(self.markup.replace(main, main + control)))
        for control in ('<button form="other">Submit</button>', '<input type="submit" disabled>'):
            with self.subTest(control=control):
                self.assertEqual([], startup_errors(self.markup.replace('</form>', control + '</form>')))

    def test_moved_simulation_action(self):
        button = '<button id="accept" type="button">Return accepted receipt</button>'
        markup = self.markup.replace(button, '', 1).replace('<main id="shell">',
                                                               '<main id="shell">' + button, 1)
        self.assertTrue(any('#accept: must remain a control inside hidden simulation' in e
                            for e in startup_errors(markup)))

    def test_foreign_containers_cannot_hide_html_controls(self):
        for identifier, opening, closing in (
                ('workspace', '<div hidden id="workspace">', '</div>'),
                ('simulation', '<section hidden id="simulation"', '</section>')):
            with self.subTest(identifier=identifier):
                start = self.markup.index(opening)
                body = self.markup.index('>', start) + 1
                end = self.markup.index(closing, body)
                svg = (f'<svg hidden id="{identifier}"><foreignObject>'
                       f'{self.markup[body:end]}</foreignObject></svg>')
                self.assert_mutation(self.markup[start:end + len(closing)], svg,
                                     f'#{identifier}: must start hidden')

    def test_native_elements_require_html_namespace(self):
        for identifier, end_tag, diagnostic in (
                ('lose-read', '</button>', 'must remain a control inside hidden simulation'),
                ('skip-to-object', '</a>', 'hidden skip link required'),
                ('board-details', '</button>', 'hidden details trigger required'),
                ('note-form', '</form>', 'form element required'),
                ('note-x', '>', 'empty read-only input inside form required'),
                ('save', '</button>', 'unavailable submit control required'),
                ('details-dialog', '</dialog>', 'dialog must start closed'),
                ('details-close', '</button>', 'must remain inside dialog')):
            with self.subTest(identifier=identifier):
                start = self.markup.rindex('<', 0, self.markup.index(f'id="{identifier}"'))
                end = self.markup.index(end_tag, start) + len(end_tag)
                element = self.markup[start:end]
                for tag in ('svg', 'math'):
                    self.assert_mutation(element, f'<{tag}>{element}</{tag}>',
                                         f'#{identifier}: {diagnostic}')
                embedded = f'<svg><foreignObject>{element}</foreignObject></svg>'
                self.assertEqual([], startup_errors(self.markup.replace(element, embedded)))

    def test_prefilled_revision(self):
        self.assert_mutation('<dd id="accepted-revision"></dd>',
                             '<dd id="accepted-revision">1</dd>', '#accepted-revision')

    def test_prefilled_feedback(self):
        for identifier in ('save-status', 'save-error', 'details-status', 'details-error'):
            with self.subTest(identifier=identifier):
                start = self.markup.index(f'<p id="{identifier}"')
                end = self.markup.index('</p>', start)
                opening = self.markup[start:end]
                for content in ('Saved', '<input readonly value="Saved">', '<span></span>'):
                    with self.subTest(content=content):
                        self.assert_mutation(opening, opening + content,
                                             f'#{identifier}: must start empty')

    def test_prefilled_field_replacing_empty_region(self):
        self.assert_mutation('<p id="role-label"></p>', '<input id="role-label" value="Owner">',
                             '#role-label: must start empty')

    def test_math_phantom_cannot_supply_fallback(self):
        instruction = 'Enable JavaScript to run the shell fixture.'
        phantom = '<math><mphantom><mtext>{}</mtext></mphantom></math>'
        with self.subTest('concealed instruction'):
            self.assert_mutation(instruction, phantom.format(instruction), 'noscript:')
        beside = phantom.format('Ignored') + instruction
        self.assertEqual([], startup_errors(self.markup.replace(instruction, beside)))

    def test_math_annotations_cannot_supply_fallback(self):
        instruction = 'Enable JavaScript to run the shell fixture.'
        fallback = f'<noscript><p>{instruction}</p></noscript>'
        alternative = ('<math><semantics><mi>x</mi><annotation-xml encoding="text/html">'
                       f'{fallback}</annotation-xml></semantics></math>')
        self.assert_mutation(fallback, alternative, 'noscript:')

        for wrapper in ('<annotation>{}</annotation>',
                        '<annotation-xml encoding="text/html"><em>{}</em></annotation-xml>',
                        '<annotation-xml encoding="application/xhtml+xml">{}</annotation-xml>'):
            with self.subTest(wrapper=wrapper):
                math = f'<math><semantics><mrow/>{wrapper}</semantics></math>'
                self.assert_mutation(instruction, math.format(instruction), 'noscript:')
                beside = math.format('Ignored') + instruction
                self.assertEqual([], startup_errors(self.markup.replace(instruction, beside)))

    def test_popover_hides_fallback(self):
        self.assert_mutation('<header class="panel">', '<header popover class="panel">',
                             'noscript: readable JavaScript instruction required')

    def test_missing_fallback(self):
        self.assert_mutation('Enable JavaScript to run the shell fixture.', '', 'noscript')

    def test_noscript_end_in_comment_exposes_submitter(self):
        comment = '<!-- </noscript><button form="note-form">Save</button> -->'
        for opening in ('<noscript>', '<noscript/>'):
            with self.subTest(opening=opening):
                markup = self.markup.replace('<noscript>', opening)
                errors = startup_errors(markup.replace('</noscript>', comment + '</noscript>'))
                self.assertIn('#note-form: submitter outside hidden workspace', errors)
                self.assertFalse(any(e.startswith('noscript:') for e in errors), errors)

    def test_noscript_cannot_supply_workspace(self):
        fallback = '<noscript><p>Enable JavaScript to run the shell fixture.</p></noscript>'
        start = self.markup.index('<div hidden id="workspace">')
        end = self.markup.index('<section hidden id="simulation"', start)
        workspace = self.markup[start:end]
        markup = self.markup.replace(fallback, '').replace(
            workspace, fallback.replace('</noscript>', workspace + '</noscript>'))
        errors = startup_errors(markup)
        for identifier in ('workspace', 'note-form', 'save'):
            self.assertIn(f'#{identifier}: expected exactly one element before script', errors)
        self.assertFalse(any(e.startswith('noscript:') for e in errors), errors)

    def test_noscript_duplicate_id_does_not_affect_startup(self):
        markup = self.markup.replace('<noscript>', '<noscript><span id="save"></span>')
        self.assertEqual([], startup_errors(markup))

    def test_noscript_script_does_not_end_startup(self):
        markup = self.markup.replace('<noscript>', '<noscript><script>ignored()</script>')
        self.assertEqual([], startup_errors(markup))

    def test_suppressed_fallback_content(self):
        instruction = 'Enable JavaScript to run the shell fixture.'
        paragraph = f'<p>{instruction}</p>'
        for tag in ('audio', 'video', 'iframe', 'noembed', 'noframes', 'rp'):
            with self.subTest(tag=tag):
                self.assert_mutation(paragraph, f'<{tag}>{instruction}</{tag}>',
                                     'noscript: readable JavaScript instruction required')

    def test_noframes_does_not_change_visible_instruction(self):
        paragraph = '<p>Enable JavaScript to run the shell fixture.</p>'
        self.assertEqual(1, self.markup.count(paragraph))
        beside = '<noframes>Ignored</noframes>' + paragraph
        self.assertEqual([], startup_errors(self.markup.replace(paragraph, beside)))

    def test_control_fallback_and_svg_metadata_are_not_instructions(self):
        instruction = 'Enable JavaScript to run the shell fixture.'
        for wrapper in ('<progress>{}</progress>', '<meter value="0.5">{}</meter>',
                        '<svg><title>{}</title></svg>', '<svg><desc>{}</desc></svg>',
                        '<svg><metadata>{}</metadata></svg>'):
            with self.subTest(wrapper=wrapper):
                self.assert_mutation(instruction, wrapper.format(instruction),
                                     'noscript: readable JavaScript instruction required')
                beside = wrapper.format('Ignored') + instruction
                self.assertEqual([], startup_errors(self.markup.replace(instruction, beside)))

    def test_svg_noscript_is_not_html_fallback(self):
        instruction = 'Enable JavaScript to run the shell fixture.'
        self.assert_mutation(f'<noscript><p>{instruction}</p></noscript>',
                             f'<svg><noscript><text>{instruction}</text></noscript></svg>',
                             'noscript:')

    def test_bare_svg_text_is_ignored(self):
        instruction = 'Enable JavaScript to run the shell fixture.'
        for wrapper in ('<svg>{}</svg>', '<svg><g>{}</g></svg>',
                        '<svg><tspan>{}</tspan></svg>', '<svg><a>{}</a></svg>'):
            with self.subTest(wrapper=wrapper):
                self.assert_mutation(instruction, wrapper.format(instruction), 'noscript:')
                beside = wrapper.format('Ignored') + instruction
                self.assertEqual([], startup_errors(self.markup.replace(instruction, beside)))

    def test_svg_text_and_foreign_object_preserve_instruction(self):
        instruction = 'Enable JavaScript to run the shell fixture.'
        for wrapper in ('<text>{}</text>', '<text><a><tspan>{}</tspan></a></text>',
                        '<foreignObject>{}</foreignObject>',
                        '<foreignObject><span>{}</span></foreignObject>'):
            with self.subTest(wrapper=wrapper):
                svg = f'<svg>{wrapper.format(instruction)}</svg>'
                self.assertEqual([], startup_errors(self.markup.replace(instruction, svg)))

    def test_svg_definitions_hide_fallback_inside_foreign_object(self):
        fallback = '<noscript><p>Enable JavaScript to run the shell fixture.</p></noscript>'
        content = f'<foreignObject width="300" height="100">{fallback}</foreignObject>'
        for tag in ('defs', 'symbol', 'clipPath', 'mask', 'marker', 'pattern'):
            with self.subTest(tag=tag):
                self.assert_mutation(fallback, f'<svg><{tag}>{content}</{tag}></svg>',
                                     'noscript: readable JavaScript instruction required')
        self.assertEqual([], startup_errors(self.markup.replace(fallback, f'<svg>{content}</svg>')))

    def test_media_fallback_does_not_change_visible_instruction(self):
        paragraph = '<p>Enable JavaScript to run the shell fixture.</p>'
        media = '<audio controls><em>Audio unavailable</em></audio>'
        self.assertEqual(1, self.markup.count(paragraph))
        self.assertEqual([], startup_errors(self.markup.replace(paragraph, media + paragraph)))

    def test_select_options_do_not_supply_or_change_fallback(self):
        instruction = 'Enable JavaScript to run the shell fixture.'
        paragraph = f'<p>{instruction}</p>'
        select = '<select><option selected></option><option>{}</option></select>'
        self.assert_mutation(paragraph, select.format(instruction), 'noscript:')
        beside = select.format('Ignored') + paragraph
        self.assertEqual([], startup_errors(self.markup.replace(paragraph, beside)))

    def test_datalist_hides_fallback(self):
        fallback = '<noscript><p>Enable JavaScript to run the shell fixture.</p></noscript>'
        self.assert_mutation(fallback, f'<datalist>{fallback}</datalist>', 'noscript:')

    def test_closed_dialog_hides_fallback(self):
        fallback = '<noscript><p>Enable JavaScript to run the shell fixture.</p></noscript>'
        self.assert_mutation(fallback, f'<dialog>{fallback}</dialog>', 'noscript:')

    def test_details_body_requires_open(self):
        fallback = '<noscript><p>Enable JavaScript to run the shell fixture.</p></noscript>'
        body = f'<summary>Help</summary>{fallback}'
        self.assert_mutation(fallback, f'<details>{body}</details>', 'noscript:')
        markup = self.markup.replace(fallback, f'<details open>{body}</details>')
        self.assertEqual([], startup_errors(markup))

    def test_closed_details_only_reads_first_direct_summary(self):
        instruction = 'Enable JavaScript to run the shell fixture.'
        paragraph = f'<p>{instruction}</p>'
        disclosure = (f'<details>Ignored<summary><em>{instruction}</em></summary>'
                      '<summary>Also ignored</summary>Ignored</details>')
        self.assertEqual(1, self.markup.count(paragraph))
        self.assertEqual([], startup_errors(self.markup.replace(paragraph, disclosure)))
        for body in (instruction, f'<div><summary>{instruction}</summary></div>',
                     f'<summary hidden>Help</summary><summary>{instruction}</summary>',
                     f'<details open><summary>{instruction}</summary></details>'):
            with self.subTest(body=body):
                self.assert_mutation(paragraph, f'<details>{body}</details>', 'noscript:')

    def test_template_only_fallback(self):
        instruction = 'Enable JavaScript to run the shell fixture.'
        self.assert_mutation(instruction, f'<template>{instruction}</template>', 'noscript:')

    def test_template_contents_ignored_before_visible_fallback(self):
        markup = self.markup.replace('<noscript><p>',
                                     '<noscript><p><template><template>Ignored</template>'
                                     '<em>Also ignored</em></template>')
        self.assertEqual([], startup_errors(markup))

    def test_template_cannot_supply_save_control(self):
        button = '<button id="save" type="submit" aria-disabled="true">Save note</button>'
        self.assert_mutation(button, f'<template>{button}</template>', '#save:')

    def test_template_script_does_not_end_startup(self):
        markup = self.markup.replace('<main id="shell">',
                                     '<template><script></script></template><main id="shell">')
        self.assertEqual([], startup_errors(markup))

    def test_hidden_fallback_paragraph(self):
        self.assert_mutation('<noscript><p>', '<noscript><p hidden>', 'noscript:')

    def test_aria_hidden_fallback_text(self):
        self.assert_mutation('Enable JavaScript to run the shell fixture.',
                             'Enable JavaScript to run the '
                             '<span aria-hidden="true"><em>shell fixture.</em></span>', 'noscript:')

    def test_visible_fallback_with_inline_markup(self):
        markup = self.markup.replace('Enable JavaScript to run the shell fixture.',
                                     'Enable <em>JavaScript</em> to run the shell fixture.'
                                     '<span hidden>Ignored</span>')
        self.assertEqual([], startup_errors(markup))

    def test_note_form_requires_form_element(self):
        start = self.markup.index('<form id="note-form"')
        end = self.markup.index('</form>', start) + len('</form>')
        form = self.markup[start:end]
        div = form.replace('<form ', '<div ', 1).replace('</form>', '</div>')
        self.assert_mutation(form, div, '#note-form: form element required')

    def test_nested_note_form_is_ignored(self):
        start = self.markup.index('<form id="note-form"')
        end = self.markup.index('</form>', start) + len('</form>')
        form = self.markup[start:end]
        for outer in ('<form id="outer">{}</form>', '<form /><div>{}</div></form>',
                      '<div><form></div>{}</form>',
                      '<form><svg><form></form></svg>{}</form>',
                      '<form><template></form></template>{}</form>'):
            with self.subTest(outer=outer):
                self.assert_mutation(form, outer.format(form),
                                     '#note-form: expected exactly one element before script')

    def test_fallback_form_end_cannot_close_active_form(self):
        markup = self.markup.replace('<noscript>', '<form><noscript></form>')
        self.assertIn('#note-form: expected exactly one element before script',
                      startup_errors(markup))

    def test_inactive_forms_do_not_block_note_form(self):
        opening = '<form id="note-form"'
        for prefix in ('<form></form>', '<div><form></div></form>', '<template><form></template>', '<svg><form/></svg>'):
            with self.subTest(prefix=prefix):
                self.assertEqual([], startup_errors(self.markup.replace(opening, prefix + opening)))

    def test_controls_must_belong_to_note_form(self):
        for identifier in ('note-text', 'note-x', 'save'):
            with self.subTest(identifier=identifier):
                attr = f'id="{identifier}"'
                self.assert_mutation(attr, f'{attr} form="other"', f'#{identifier}:')
                self.assertEqual([], startup_errors(
                    self.markup.replace(attr, f'{attr} form="note-form"')))

    def test_text_only_elements_cannot_supply_input(self):
        field = '<input readonly id="note-x" type="number" min="0" max="100" step="1" required>'
        for tag in ('textarea', 'title', 'style', 'xmp', 'iframe', 'noembed', 'noframes'):
            with self.subTest(tag=tag):
                self.assert_mutation(field, f'<{tag}>{field}</{tag}>',
                                     '#note-x: expected exactly one element before script')

    def test_script_text_does_not_end_startup(self):
        main = '<main id="shell">'
        for tag in ('textarea', 'title', 'style', 'xmp', 'iframe', 'noembed', 'noframes'):
            with self.subTest(tag=tag):
                prefix = f'<{tag}><script></{tag}>'
                self.assertEqual([], startup_errors(self.markup.replace(main, prefix + main)))

    def test_trailing_slash_keeps_template_contents_inert(self):
        button = '<button id="reject" type="button">Return confirmed rejection</button>'
        self.assert_mutation(button, f'<template />{button}</template>',
                             '#reject: expected exactly one element before script')

    def test_trailing_slash_keeps_fallback_inside_hidden_parent(self):
        fallback = '<noscript><p>Enable JavaScript to run the shell fixture.</p></noscript>'
        for wrapper in ('<div hidden />{}</div>',
                        '<svg><foreignObject><div hidden />{}</div></foreignObject></svg>',
                        '<math><mtext><div hidden />{}</div></mtext></math>'):
            with self.subTest(wrapper=wrapper):
                self.assert_mutation(fallback, wrapper.format(fallback),
                                     'noscript: readable JavaScript instruction required')

    def test_self_closing_svg_title_does_not_swallow_template_end(self):
        main = '<main id="shell">'
        prefix = '<template /><svg><title/></svg></template>'
        self.assertEqual([], startup_errors(self.markup.replace(main, prefix + main)))

    def test_foreign_elements_self_close(self):
        parser = StartupParser()
        parser.feed('<svg><title/><defs/></svg><math><mi/></math><svg/><math/>')
        self.assertEqual(['svg', 'title', 'defs', 'math', 'mi', 'svg', 'math'],
                         [node.tag for node in parser.nodes])
        self.assertEqual(['root', 'svg', 'svg', 'root', 'math', 'root', 'root'],
                         [node.parent.tag for node in parser.nodes])
        self.assertEqual([parser.root], parser.stack)

    def test_trailing_slash_does_not_close_html_text_element(self):
        main = '<main id="shell">'
        prefix = '<textarea/><script></textarea><iframe/><script></iframe>'
        self.assertEqual([], startup_errors(self.markup.replace(main, prefix + main)))

    def test_plaintext_consumes_rest_of_document(self):
        main = '<main id="shell">'
        markup = self.markup.replace(main, '<plaintext></plaintext>' + main)
        errors = startup_errors(markup)
        self.assertIn('missing initialization script', errors)
        self.assertIn('#note-x: expected exactly one element before script', errors)

    def test_first_duplicate_value_sets_initial_text(self):
        field = 'id="note-text" type="text"'
        self.assert_mutation(field, f'{field} value="Draft" value=""',
                             '#note-text: empty read-only input inside form required')
        markup = self.markup.replace(field, f'{field} value="" value="Draft"')
        self.assertEqual([], startup_errors(markup))

    def test_input_and_save_unavailable(self):
        self.assert_mutation('<input readonly id="note-text"', '<input id="note-text"', '#note-text')
        self.assert_mutation('id="save" type="submit" aria-disabled="true"',
                             'id="save" type="submit" aria-disabled="false"', '#save')

    def test_dialog_closed_and_skip_hidden(self):
        self.assert_mutation('<dialog id="details-dialog"', '<dialog open id="details-dialog"',
                             '#details-dialog')
        self.assert_mutation('<a hidden class="skip-link"', '<a class="skip-link"', '#skip-to-object')


if __name__ == '__main__':
    unittest.main()
