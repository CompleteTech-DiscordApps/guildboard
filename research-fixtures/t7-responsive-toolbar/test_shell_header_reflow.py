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


def parse_rules(css):
    """Parse the fixture's small rule subset while retaining media conditions."""
    rules = []
    pos = 0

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
            if prelude.startswith("@media "):
                parse_range(open_brace + 1, close_brace, prelude[7:].strip())
            elif prelude.startswith("@"): 
                pass
            else:
                if len(rules) >= MAX_CSS_RULES:
                    raise ValueError("CSS rule limit exceeded")
                declarations = {}
                for declaration in css[open_brace + 1:close_brace].split(";"):
                    if ":" not in declaration:
                        continue
                    name, value = declaration.split(":", 1)
                    declarations[name.strip().lower()] = value.strip().lower()
                for selector in prelude.split(","):
                    selector = selector.strip()
                    if len(selector) > MAX_SELECTOR_LENGTH:
                        raise ValueError("CSS selector limit exceeded")
                    rules.append((selector, condition, declarations))
            cursor = close_brace + 1

    parse_range(0, len(css))
    return rules


def media_applies(condition, width_rem):
    if condition is None:
        return True
    minimum = re.fullmatch(r"\(min-width:\s*([0-9.]+)rem\)", condition)
    maximum = re.fullmatch(r"\(max-width:\s*([0-9.]+)rem\)", condition)
    if minimum:
        return width_rem >= float(minimum.group(1))
    if maximum:
        return width_rem <= float(maximum.group(1))
    return False


def matches_simple(node, part):
    if part.startswith("#"):
        return node["id"] == part[1:]
    if part.startswith("."):
        return part[1:] in node["classes"]
    return node["tag"] == part.lower()


def selector_matches(element, selector):
    parts = selector.split()
    if not parts or not matches_simple(element, parts[-1]):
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
    for selector, condition, declarations in rules:
        if media_applies(condition, width_rem) and selector_matches(element, selector):
            result.update(declarations)
    return result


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
        self.assertEqual(hidden_rule.get("display"), "none !important")
        # The parser models no rule for the initial attribute itself. Once script
        # removes it, no matching stylesheet rule keeps this button hidden.
        self.assertEqual(declarations_for(details, self.rules, 30).get("display"), None)
        self.assertEqual(declarations_for(details, self.rules, 60).get("display"), None)

    def test_heading_and_panel_allow_reflow_and_long_text_wrapping(self):
        heading = ancestor_matching(self.document.elements["board-name"],
                                    lambda node: "heading" in node["classes"])
        panel = ancestor_matching(self.document.elements["board-name"],
                                  lambda node: node["tag"] == "header")
        for width in (30, 48, 60):
            with self.subTest(width_rem=width):
                self.assertEqual(declarations_for(heading, self.rules, width).get("flex-wrap"), "wrap")
                self.assertEqual(declarations_for(panel, self.rules, width).get("min-inline-size"), "0")
                self.assertEqual(declarations_for(panel, self.rules, width).get("overflow-wrap"), "anywhere")
        workspace = self.document.elements["workspace"]
        self.assertEqual(declarations_for(workspace, self.rules, 47.99).get("grid-template-columns"),
                         "minmax(0, 1fr)")
        self.assertEqual(declarations_for(workspace, self.rules, 48).get("grid-template-columns"),
                         "repeat(2, minmax(0, 1fr))")

    def test_wide_only_hidden_ancestor_mutation_is_detected(self):
        mutated = self.css + "\n@media (min-width: 48rem) { .heading { display: none; } }\n"
        rules = parse_rules(mutated)
        hidden_fields = []
        for field_id in ("board-name", "role-label", "board-details"):
            field = self.document.elements[field_id]
            if any(declarations_for(node, rules, 48).get("display") == "none"
                   for node in [field, *ancestors(field)]):
                hidden_fields.append(field_id)
        self.assertEqual(hidden_fields, ["board-name", "role-label", "board-details"])

    def test_wrapping_and_label_clipping_mutations_are_detected(self):
        no_wrap_css = self.css + "\n@media (min-width: 48rem) { .heading { flex-wrap: nowrap; } }\n"
        rules = parse_rules(no_wrap_css)
        heading = ancestor_matching(self.document.elements["board-name"],
                                    lambda node: "heading" in node["classes"])
        self.assertEqual(declarations_for(heading, rules, 48).get("flex-wrap"), "nowrap")
        self.assertNotEqual(declarations_for(heading, rules, 48).get("flex-wrap"), "wrap")

        clipped_css = self.css + "\n#role-label { white-space: nowrap; overflow: hidden; }\n"
        rules = parse_rules(clipped_css)
        role = self.document.elements["role-label"]
        role_styles = declarations_for(role, rules, 48)
        self.assertEqual(role_styles.get("white-space"), "nowrap")
        self.assertEqual(role_styles.get("overflow"), "hidden")
        self.assertFalse(role_styles.get("overflow-wrap") == "anywhere" and
                         role_styles.get("white-space") != "nowrap")


if __name__ == "__main__":
    unittest.main()
