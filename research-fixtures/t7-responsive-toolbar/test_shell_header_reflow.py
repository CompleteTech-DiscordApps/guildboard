"""Source-level responsive header checks for the synthetic T7 shell fixture."""

from html.parser import HTMLParser
from pathlib import Path
import re
import unittest


ROOT = Path(__file__).resolve().parents[2]
FIXTURE = ROOT / "research-fixtures" / "t7-shell" / "index.html"
MAX_FIXTURE_BYTES = 256 * 1024
MAX_CSS_RULES = 256
MAX_SELECTOR_LENGTH = 160
OVERFLOW = r"visible|hidden|clip|scroll|auto"
CHECKED_PROPERTIES = {
    "display": r"block|inline|inline-block|flex|grid|none|inline-flex|inline-grid",
    "visibility": r"visible|hidden|collapse",
    "flex-wrap": r"nowrap|wrap|wrap-reverse",
    "min-inline-size": r"0|auto|var\(--control-min\)|[0-9]+(?:px|rem|%)",
    "overflow-wrap": r"normal|anywhere|break-word",
    "grid-auto-flow": r"row|column|dense|row dense|column dense|dense row|dense column",
    "grid-template-columns": r"minmax\(0, 1fr\)|repeat\(2, minmax\(0, 1fr\)\)",
    "white-space": r"normal|nowrap|pre|pre-wrap|pre-line|break-spaces",
    "overflow": rf"(?:{OVERFLOW})(?: (?:{OVERFLOW}))?",
    **{f"overflow-{axis}": OVERFLOW for axis in ("x", "y", "inline", "block")},
}
# Only skip the fixture's unrelated styling. New properties (including
# shorthands that reset checked properties) need review before being ignored.
OTHER_PROPERTIES = set("""
    align-items background border border-color border-radius box-sizing color
    color-scheme cursor font font-size font-weight gap inline-size
    justify-content line-height margin margin-block margin-block-end margin-block-start
    margin-inline max-inline-size min-block-size outline outline-offset padding
""".split())
SAMPLES = (30, 47.99, 48, 60)


class FixtureHTML(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.stack = []
        self.elements = {}
        self.nodes = []
        self.styles = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        element_id = attrs.get("id")
        classes = set(attrs.get("class", "").split())
        node = {"tag": tag, "id": element_id, "classes": classes,
                "attrs": attrs, "parent": self.stack[-1] if self.stack else None}
        self.nodes.append(node)
        if element_id:
            self.elements[element_id] = node
        if tag == "style":
            node["style_text"] = ""
            self.styles.append(node)
        if tag not in {"area", "base", "br", "col", "embed", "hr", "img", "input",
                       "link", "meta", "param", "source", "track", "wbr"}:
            self.stack.append(node)

    def handle_startendtag(self, tag, attrs):
        self.handle_starttag(tag, attrs)
        self.handle_endtag(tag)

    def handle_endtag(self, tag):
        for index in range(len(self.stack) - 1, -1, -1):
            if self.stack[index]["tag"] == tag:
                del self.stack[index:]
                return

    def handle_data(self, data):
        if self.stack and self.stack[-1]["tag"] == "style":
            self.stack[-1]["style_text"] += data


def read_fixture():
    with FIXTURE.open("rb") as stream:
        raw = stream.read(MAX_FIXTURE_BYTES + 1)
    if len(raw) > MAX_FIXTURE_BYTES:
        raise ValueError("fixture exceeds the bounded reader limit")
    return raw.decode("utf-8")


def strip_comments(css):
    # Comments separate tokens without adding descendant whitespace. Do not
    # turn a split identifier into a valid property, selector or keyword.
    def mark_comment(match):
        if not match[0][2:].endswith("*/"):
            raise ValueError("unclosed CSS comment")
        return "\0"

    if "\0" in css:
        raise ValueError("unsupported CSS null character")
    css = re.sub(r"/\*.*?(?:\*/|\Z)", mark_comment, css, flags=re.S)
    if re.search(r"[\w-]\0+[\w-]", css):
        raise ValueError("unsupported CSS token split by comment")
    css = css.replace("\0", "")
    if "\\" in css or "'" in css or '"' in css.replace('"true"', ''):
        raise ValueError("unsupported CSS escape or string")
    return css


def parse_declarations(body, selector):
    if "{" in body or "}" in body:
        raise ValueError("unsupported nested CSS rule")
    declarations = {}
    for declaration in body.split(";"):
        if not declaration.strip():
            continue
        name, _, value = declaration.partition(":")
        name = name.strip().lower()
        value, important = re.subn(r"!\s*important$", "", value.strip().lower())
        value = " ".join(value.split())
        if not value or "!" in value or not re.fullmatch(r"[\w-]+", name):
            raise ValueError("unsupported CSS declaration: " + declaration)
        if name in OTHER_PROPERTIES or name.startswith("--"):
            continue
        if selector in (".skip-link", ".skip-link:focus") and name in {
                "clip-path", "position", "top", "left", "z-index"}:
            continue
        if name not in CHECKED_PROPERTIES or not re.fullmatch(CHECKED_PROPERTIES[name], value):
            raise ValueError("unsupported CSS declaration: " + declaration)
        if name not in declarations or important or not declarations[name][1]:
            declarations[name] = (value, bool(important))
    return declarations


def parse_rules(css):
    """Parse the fixture's small rule subset while retaining media conditions."""
    css = strip_comments(css)
    rules = []

    def block_end(start):
        depth = 1
        for cursor in range(start, len(css)):
            if css[cursor] == "{":
                depth += 1
            elif css[cursor] == "}":
                depth -= 1
                if depth == 0:
                    return cursor
        raise ValueError("unclosed CSS block")

    def parse_range(start, end, condition=None):
        cursor = start
        while cursor < end:
            while cursor < end and (css[cursor].isspace() or css[cursor] == ";"):
                cursor += 1
            if cursor >= end:
                break
            open_brace = css.find("{", cursor, end)
            if open_brace < 0:
                raise ValueError("CSS prelude without a block")
            close_brace = block_end(open_brace + 1)
            prelude = css[cursor:open_brace].strip()
            if prelude.startswith("@media ") and condition is None:
                parse_range(open_brace + 1, close_brace, prelude[7:].strip())
            elif prelude.startswith("@"):
                raise ValueError("unsupported CSS at-rule: " + prelude)
            else:
                declarations = parse_declarations(css[open_brace + 1:close_brace], prelude)
                for selector in prelude.split(","):
                    selector = selector.strip()
                    if len(rules) >= MAX_CSS_RULES or len(selector) > MAX_SELECTOR_LENGTH:
                        raise ValueError("CSS rule or selector limit exceeded")
                    limit = media_limit(condition) if declarations else None
                    rules.append((selector, limit, declarations))
            cursor = close_brace + 1

    parse_range(0, len(css))
    return rules


def media_limit(condition):
    if condition is None:
        return None
    match = re.fullmatch(r"\((min|max)-width:\s*([0-9]+(?:\.[0-9]+)?)rem\)", condition)
    if not match:
        raise ValueError("unsupported media condition: " + condition)
    return match[1], float(match[2])


def media_applies(limit, width_rem):
    if limit is None:
        return True
    kind, boundary = limit
    return width_rem >= boundary if kind == "min" else width_rem <= boundary


def sample_widths(rules):
    # Inclusive limits can mask a regression strictly between two breakpoints.
    widths = set(SAMPLES)
    for _, limit, _ in rules:
        if limit:
            widths.add(limit[1])
    ordered = sorted(widths)
    widths.update((a + b) / 2 for a, b in zip(ordered, ordered[1:]))
    return sorted(widths)


def selector_parts(selector):
    """Accept type, universal, class, ID and [hidden] descendant compounds only."""
    parts = selector.split()
    if not parts:
        raise ValueError("empty CSS selector")
    parsed = []
    for part in parts:
        tokens = re.findall(r"[a-zA-Z][\w-]*|\*|[.#][a-zA-Z_][\w-]*|\[hidden\]", part)
        if not tokens or "".join(tokens) != part:
            raise ValueError("unsupported CSS selector: " + selector)
        if any(token[0] not in ".#[" for token in tokens[1:]):
            raise ValueError("unsupported CSS selector: " + selector)
        parsed.append(tokens)
    return parsed


def matches_simple(node, tokens):
    for token in tokens:
        if token == "*":
            continue
        if token == "[hidden]":
            if "hidden" not in node["attrs"]:
                return False
        elif token.startswith("#"):
            if node["id"] != token[1:]:
                return False
        elif token.startswith("."):
            if token[1:] not in node["classes"]:
                return False
        elif node["tag"] != token.lower():
            return False
    return True


def selector_matches(element, parts):
    if not matches_simple(element, parts[-1]):
        return False
    ancestor = element["parent"]
    for part in reversed(parts[:-1]):
        while ancestor is not None and not matches_simple(ancestor, part):
            ancestor = ancestor["parent"]
        if ancestor is None:
            return False
        ancestor = ancestor["parent"]
    return True


def declarations_for(element, rules, width_rem):
    result = {}
    priorities = {}
    for order, (selector, condition, declarations) in enumerate(rules):
        if not declarations:
            continue
        parts = selector_parts(selector)
        if not media_applies(condition, width_rem) or not selector_matches(element, parts):
            continue
        tokens = [token for part in parts for token in part]
        specificity = (sum(token.startswith("#") for token in tokens),
                       sum(token.startswith((".", "[")) for token in tokens),
                       sum(token[0] not in "*#. [" for token in tokens))
        for name, (value, important) in declarations.items():
            priority = (important, specificity, order)
            if name not in priorities or priority >= priorities[name]:
                priorities[name] = priority
                result[name] = value
    return result


def enabled(element):
    """Model the shell script removing hidden without changing the parsed fixture."""
    attrs = element["attrs"].copy()
    attrs.pop("hidden", None)
    return {**element, "attrs": attrs}


def ancestors(element):
    result = []
    parent = element["parent"]
    while parent is not None:
        result.append(parent)
        parent = parent["parent"]
    return result


def ancestor_matching(element, predicate):
    return next((node for node in ancestors(element) if predicate(node)), None)


class ResponsiveShellHeaderTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.source = read_fixture()
        cls.document = FixtureHTML()
        cls.document.feed(cls.source)
        cls.document.close()
        if len(cls.document.styles) != 1:
            raise ValueError("expected exactly one inline stylesheet")
        cls.css = cls.document.styles[0]["style_text"]
        cls.rules = parse_rules(cls.css)

    def test_required_fields_are_in_the_actual_header_tree(self):
        fields = ("board-name", "role-label", "board-details", "save-status")
        header = next(node for node in self.document.nodes
                      if node["tag"] == "header")
        self.assertIn("panel", header["classes"])
        for field_id in fields:
            with self.subTest(field=field_id):
                field = self.document.elements[field_id]
                self.assertIn(header, ancestors(field))
        for field_id in ("board-name", "role-label", "board-details"):
            self.assertIsNotNone(ancestor_matching(
                self.document.elements[field_id], lambda node: "heading" in node["classes"]))
        self.assertIs(self.document.elements["save-status"]["parent"], header)

    def test_board_details_hidden_attribute_can_be_overridden_by_enabling_it(self):
        details = self.document.elements["board-details"]
        self.assertIn("hidden", details["attrs"])
        hidden_rule = next((decls for selector, condition, decls in self.rules
                            if selector == "[hidden]" and condition is None), None)
        self.assertIsNotNone(hidden_rule)
        self.assertEqual(hidden_rule.get("display"), ("none", True))
        # Visibility checks below model the enabled state with this attribute removed.

    def assert_reflow(self, rules, width):
        heading = ancestor_matching(self.document.elements["board-name"],
                                    lambda node: "heading" in node["classes"])
        panel = ancestor_matching(self.document.elements["board-name"],
                                  lambda node: node["tag"] == "header")
        heading_styles = declarations_for(heading, rules, width)
        self.assertEqual(heading_styles.get("display"), "flex")
        self.assertEqual(heading_styles.get("flex-wrap"), "wrap")
        panel_styles = declarations_for(panel, rules, width)
        self.assertEqual(panel_styles.get("min-inline-size"), "0")
        self.assertEqual(panel_styles.get("overflow-wrap"), "anywhere")
        workspace = enabled(self.document.elements["workspace"])
        workspace_styles = declarations_for(workspace, rules, width)
        self.assertEqual(workspace_styles.get("display"), "grid")
        columns = "minmax(0, 1fr)" if width < 48 else "repeat(2, minmax(0, 1fr))"
        self.assertEqual(workspace_styles.get("grid-template-columns"), columns)
        if width < 48:
            # With no explicit rows, column flow puts the second section
            # in an implicit column despite the single-column template.
            flow = workspace_styles.get("grid-auto-flow", "row")
            self.assertNotIn("column", flow.split(), width)

    def assert_header(self, rules, width):
        details = self.document.elements["board-details"]
        self.assertEqual(declarations_for(details, rules, width).get("display"), "none")
        self.assert_fields_visible(rules, width)
        self.assert_role_wraps_without_clipping(rules, width)
        self.assert_reflow(rules, width)

    def test_initial_hidden_rule_cannot_be_overridden_for_details(self):
        rules = parse_rules(self.css + "#board-details { display: block !important; }")
        with self.assertRaises(AssertionError):
            self.assert_header(rules, 48)

    def test_header_at_sample_widths_and_media_boundaries(self):
        for width in sample_widths(self.rules):
            with self.subTest(width_rem=width):
                self.assert_header(self.rules, width)

        rules = parse_rules(self.css + """
            #save-status { display: none; }
            @media (max-width: 51rem) { #save-status { display: block; } }
            @media (min-width: 53rem) { #save-status { display: block; } }
        """)
        for width in (51, 53):
            self.assert_header(rules, width)
        self.assertIn(52, sample_widths(rules))
        with self.assertRaises(AssertionError):
            self.assert_header(rules, 52)

    def test_display_changes_disable_reflow_despite_wrap_and_column_rules(self):
        for override in (".heading { display: grid; grid-auto-flow: column; }",
                         "#workspace { display: block; }"):
            rules = parse_rules(self.css + "\n@media (min-width: 48rem) { " + override + " }")
            with self.subTest(override=override):
                self.assert_header(rules, 47.99)
                for width in (48, 60):
                    with self.assertRaises(AssertionError):
                        self.assert_header(rules, width)

    def test_narrow_workspace_cannot_create_implicit_columns(self):
        for flow in ("column", "column dense", "dense column"):
            rules = parse_rules(self.css + "#workspace { grid-auto-flow: " + flow + "; }")
            for width in (30, 47.99):
                with self.subTest(flow=flow, width=width), self.assertRaises(AssertionError):
                    self.assert_header(rules, width)
            self.assert_header(rules, 48)

    def test_workspace_flow_uses_the_winning_declaration_at_each_width(self):
        rules = parse_rules(self.css + """
            #workspace { grid-auto-flow: row dense; }
            @media (max-width: 36rem) {
                main #workspace { grid-auto-flow: column !important; grid-auto-flow: row; }
            }
        """)
        with self.assertRaises(AssertionError):
            self.assert_header(rules, 36)
        self.assert_header(rules, 37)

    def test_duplicate_declarations_respect_importance_then_source_order(self):
        for display in ("none !important", "none ! IMPORTANT"):
            with self.subTest(display=display):
                rules = parse_rules(self.css + "#save-status { display: " + display +
                                    "; display: block; }")
                with self.assertRaises(AssertionError):
                    self.assert_header(rules, 30)
        for priority in ("", " !important"):
            with self.subTest(priority=priority):
                rules = parse_rules(self.css + "#save-status { display: none" + priority +
                                    "; display: block" + priority + "; }")
                self.assert_header(rules, 30)

    def assert_fields_visible(self, rules, width):
        for field_id in ("board-name", "role-label", "board-details", "save-status"):
            field = self.document.elements[field_id]
            for node in [field, *ancestors(field)]:
                # Model the details button after the script enables it.
                if node is field and field_id == "board-details":
                    node = enabled(node)
                self.assertNotIn("hidden", node["attrs"], (field_id, width, node["tag"]))
                styles = declarations_for(node, rules, width)
                self.assertNotEqual(styles.get("display"), "none", (field_id, width))
                self.assertNotIn(styles.get("visibility"), ("hidden", "collapse"),
                                 (field_id, width))

    def assert_role_wraps_without_clipping(self, rules, width):
        role = self.document.elements["role-label"]
        wrapping = "normal"
        for node in reversed([role, *ancestors(role)]):
            styles = declarations_for(node, rules, width)
            wrapping = styles.get("overflow-wrap", wrapping)
            self.assertNotIn(styles.get("white-space"), ("nowrap", "pre"), width)
            for prop in ("overflow", "overflow-x", "overflow-y", "overflow-inline", "overflow-block"):
                self.assertFalse(any(value in ("hidden", "clip")
                                     for value in styles.get(prop, "").split()), (prop, width))

        self.assertEqual(wrapping, "anywhere", width)

    def test_hidden_field_and_ancestor_mutations_detected(self):
        for selector in (".heading", "#save-status", "#board-details", "#board-name",
                         "#role-label", "header", "header.panel", "header/**/.panel",
                         "main header.panel", "header.panel.panel"):
            rules = parse_rules(self.css + "\n@media (min-width: 48rem) { " +
                                selector + " { display: none; } }\n")
            with self.subTest(selector=selector):
                self.assert_header(rules, 30)
                for width in (48, 60):
                    with self.assertRaises(AssertionError):
                        self.assert_header(rules, width)

    def test_comments_preserve_wide_visibility_and_priority_checks(self):
        for declaration in ("/* wide layout */ display: none",
                            "display/**/: /**/none/* ; } */ !/**/important; display: block",
                            "visibility: hidden/**/",
                            "/* don't skip */ display: none"):
            with self.subTest(declaration=declaration):
                rules = parse_rules(self.css + "@media (min-width: 48rem) { #save-status { "
                                    + declaration + "; } }")
                self.assert_header(rules, 47.99)
                for width in (48, 60):
                    with self.assertRaises(AssertionError):
                        self.assert_header(rules, width)

    def test_unsupported_declarations_and_nesting_fail_explicitly(self):
        for extra in ("header { display: none; display: bogus; }",
                      "header { visibility: var(--state); }",
                      "#workspace { grid-auto-flow: var(--flow); }",
                      "header { all: unset; }",
                      ".heading { flex-flow: row nowrap; }",
                      "#role-label { text-wrap: nowrap; }",
                      "header { opacity: 0; }",
                      "header { display: no/**//**/ne; }",
                      "header { &.panel { display: none; } }",
                      "@media print { @media (min-width: 48rem) { header { display: none } } }",
                      "/* unfinished"):
            with self.subTest(extra=extra), self.assertRaises(ValueError):
                self.assert_header(parse_rules(self.css + extra), 30)

    def test_role_inherits_panel_wrapping_through_its_actual_parents(self):
        for selector in (".heading", ".heading div", "#role-label"):
            with self.subTest(selector=selector):
                rules = parse_rules(self.css + selector + " { overflow-wrap: normal; }")
                with self.assertRaises(AssertionError):
                    self.assert_header(rules, 48)
        rules = parse_rules(self.css + ".heading { overflow-wrap: normal; }"
                            "#role-label { overflow-wrap: anywhere; }")
        self.assert_header(rules, 48)

    def test_unsupported_relevant_selectors_and_media_fail_explicitly(self):
        for extra in ("header > .heading { display: none; }",
                      "header:hover { visibility: hidden; }",
                      "@media (orientation: portrait) { header { display: none; } }"):
            with self.subTest(extra=extra):
                with self.assertRaises(ValueError):
                    self.assert_header(parse_rules(self.css + "\n" + extra), 30)

    def test_compound_selector_specificity_and_important_are_respected(self):
        for extra in ("header.panel { display: none; } header { display: block; }",
                      "header { display: none !important; } header.panel { display: block; }"):
            with self.subTest(extra=extra):
                with self.assertRaises(AssertionError):
                    self.assert_header(parse_rules(self.css + "\n" + extra), 30)

    def test_wrapping_and_label_clipping_mutations_are_detected(self):
        no_wrap_css = self.css + "\n@media (min-width: 48rem) { .heading { flex-wrap: nowrap; } }\n"
        rules = parse_rules(no_wrap_css)
        with self.assertRaises(AssertionError):
            self.assert_header(rules, 48)

        for selector in ("#role-label", ".heading", "header"):
            for declaration in ("white-space: nowrap", "overflow: hidden"):
                rules = parse_rules(self.css + "\n" + selector + " { " + declaration + "; }\n")
                for width in SAMPLES:
                    with self.subTest(selector=selector, declaration=declaration, width=width):
                        with self.assertRaises(AssertionError):
                            self.assert_header(rules, width)


if __name__ == "__main__":
    unittest.main()
