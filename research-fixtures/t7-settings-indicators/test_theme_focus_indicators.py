"""Focused stylesheet regressions for the synthetic T7 shell fixture."""

from __future__ import annotations

import re
import unittest
from dataclasses import dataclass
from html.parser import HTMLParser
from pathlib import Path


REPOSITORY = Path(__file__).resolve().parents[2]
FIXTURE = REPOSITORY / "research-fixtures/t7-shell/index.html"
THEMES = (("light", False), ("dark", False), ("light", True), ("dark", True))
FOCUS_TARGETS = {
    "#note-text": "input[readonly]",
    "#note-x": "input[readonly]",
    "#save": 'button[aria-disabled="true"]',
    "#object-editor": "#object-editor:focus",
}


@dataclass(frozen=True)
class Element:
    tag: str
    attrs: dict[str, str]


class Editor(HTMLParser):
    """Use the shell markup in its open workspace state, before validation."""

    def __init__(self, html: str):
        super().__init__()
        self.stack = []
        self.paths = {}
        self.styles = []
        self.feed(html)
        self.close()
        if len(self.styles) != 1 or self.paths.keys() != FOCUS_TARGETS.keys():
            raise AssertionError("expected one shell stylesheet and all focus targets")

    def handle_starttag(self, tag, attrs):
        if tag == "link":
            raise AssertionError("unsupported linked shell styling")
        if tag in ("meta", "br"):
            return
        attributes = {name: value or "" for name, value in attrs}
        target = "#" + attributes.get("id", "")
        if target == "#workspace":
            attributes.pop("hidden", None)
        if "style" in attributes or (tag == "style" and attrs):
            raise AssertionError("unsupported inline or conditional styling")
        self.stack.append(Element(tag, attributes))
        if target in FOCUS_TARGETS:
            if target in self.paths or "disabled" in attributes:
                raise AssertionError(f"duplicate or disabled target {target}")
            self.paths[target] = tuple(self.stack)
        if tag == "input":
            self.stack.pop()

    def handle_endtag(self, tag):
        if self.stack.pop().tag != tag:
            raise AssertionError(f"unexpected shell closing tag {tag}")

    def handle_data(self, data):
        if self.stack and self.stack[-1].tag == "style":
            self.styles.append(data)


# Only compound selectors, with presence or equality attribute tests.
# Within the fixture's word/hyphen subset, an identifier can start with
# two hyphens or an optional hyphen followed by a word character other
# than 0-9. Quoted attribute strings have no such start restriction.
IDENT = r"(?:--|-?[^\W0-9])[\w-]*"
ATOM = re.compile(
    rf"([.#:]{IDENT})|\[\s*({IDENT})\s*"
    rf"""(?:=\s*("[\w-]*"|'[\w-]*'|{IDENT})\s*)?\]"""
)


@dataclass(frozen=True)
class Selector:
    text: str
    tag: str
    attrs: tuple[tuple[str, str | None], ...]
    states: frozenset[str]
    rank: tuple[int, int, int]

    def matches(self, element: Element, states: set[str]) -> bool:
        if (self.tag and self.tag != element.tag) or not self.states <= states:
            return False
        for name, expected in self.attrs:
            if name == ".class":
                if expected not in re.split(r"[ \t\r\n\f]+", element.attrs.get("class", "")):
                    return False
            elif name not in element.attrs:
                return False
            elif expected is not None:
                actual = element.attrs[name]
                if name in ("type", "autocomplete", "lang"):
                    actual, expected = actual.lower(), expected.lower()
                if actual != expected:
                    return False
        return True


def parse_selector(text: str) -> Selector:
    # These fixture rules are outside every editor path.
    if text in ("dd:last-child", "#save-error:empty", "#details-error:empty", "dialog::backdrop"):
        return Selector(text, "", (), frozenset({"outside"}), (0, 0, 0))
    start = re.match(rf"{IDENT}|\*", text)
    tag = start[0].lower().strip("*") if start else ""
    cursor = start.end() if start else 0
    attrs = []
    states = set()
    ids = classes = 0
    if not text:
        raise AssertionError("unsupported empty selector")
    while cursor < len(text):
        atom = ATOM.match(text, cursor)
        if not atom:
            raise AssertionError(f"unsupported selector {text}")
        token, name, value = atom.groups()
        cursor = atom.end()
        if name:
            attrs.append((name.lower(), value.strip("\"'") if value else None))
        elif token.startswith("#"):
            ids += 1
            attrs.append(("id", token[1:]))
            continue
        elif token.startswith("."):
            attrs.append((".class", token[1:]))
        elif token.lower() in (":focus", ":focus-visible", ":focus-within", ":root"):
            states.add(token.lower())
        else:
            raise AssertionError(f"unsupported selector {text}")
        classes += 1
    return Selector(text, tag, tuple(attrs), frozenset(states), (ids, classes, int(bool(tag))))


# Keep this grammar closed. New properties and conditions need review before
# this source check can claim anything about their effect on an indicator.
PROPERTIES = set("""
    color-scheme box-sizing display visibility opacity content-visibility
    margin background background-color color font max-inline-size margin-inline
    padding line-height font-size margin-block min-inline-size border border-radius
    overflow-wrap flex-wrap align-items justify-content gap margin-block-end
    grid-template-columns min-block-size outline outline-offset outline-style
    outline-width outline-color cursor font-weight inline-size border-color
    margin-block-start position top left z-index clip-path
""".split())


@dataclass(frozen=True)
class Rule:
    selectors: tuple[Selector, ...]
    declarations: list[tuple[str, str, bool]]
    media: tuple[str, ...]


def check_css_whitespace(text: str) -> None:
    # Reject anything Python would treat as whitespace beyond CSS's five
    # characters before strip(), split() or a regex can erase a token boundary.
    unexpected = re.search(r"[^\S \t\r\n\f]", text)
    if unexpected:
        raise AssertionError(f"unsupported whitespace U+{ord(unexpected[0]):04X}")


def parse_rules(stylesheet: str) -> list[Rule]:
    """Parse the shell subset completely, including rules in inactive branches."""
    rules = []

    def visit(source: str, media: tuple[str, ...] = ()) -> None:
        cursor = 0
        while source[cursor:].strip():
            opening = source.find("{", cursor)
            if opening < 0:
                raise AssertionError("unsupported trailing CSS")
            header = source[cursor:opening].strip()
            depth = 1
            closing = opening + 1
            while closing < len(source) and depth:
                depth += (source[closing] == "{") - (source[closing] == "}")
                closing += 1
            if depth:
                raise AssertionError("unclosed CSS block")
            body = source[opening + 1 : closing - 1]
            cursor = closing
            if header.startswith("@"):
                condition = re.fullmatch(
                    r"@media\s*\(\s*(?:min-width\s*:\s*(48rem)|forced-colors\s*:\s*(active|none)"
                    r"|prefers-color-scheme\s*:\s*(light|dark))\s*\)", header.lower()
                )
                if not condition:
                    raise AssertionError(f"unsupported condition {header}")
                visit(body, (*media, condition[condition.lastindex]))
                continue

            selectors = tuple(parse_selector(part.strip()) for part in header.split(","))
            declarations = []
            for declaration in body.split(";"):
                if not declaration.strip():
                    continue
                name, _, value = declaration.partition(":")
                name = name.strip()
                if not re.fullmatch(r"--[\w-]+", name):
                    name = name.lower()
                    if name not in PROPERTIES:
                        raise AssertionError(f"unsupported property {name}")
                value, important = re.subn(r"!\s*important\s*$", "", value, flags=re.I)
                value = value.strip()
                if not re.fullmatch(r"[\w#.,%()/+\s-]+", value) or value.count("(") != value.count(")"):
                    raise AssertionError(f"unsupported value for {name}: {value}")
                declarations.append((name, value, bool(important)))
            rules.append(Rule(selectors, declarations, media))

    # Comments separate tokens, but do not introduce a descendant combinator
    # between selector atoms such as input/**/[readonly].
    def remove_comment(match: re.Match[str]) -> str:
        if match[0][0] in "\"'":
            return match[0]
        before = stylesheet[match.start() - 1 : match.start()]
        after = stylesheet[match.end() : match.end() + 1]
        return " " if re.fullmatch(r"[\w#@-][\w(-]", before + after) else ""

    quoted_or_comments = r"""'[^']*'|"[^"]*"|(?:/\*.*?\*/)+"""
    stylesheet = re.sub(quoted_or_comments, remove_comment, stylesheet, flags=re.DOTALL)
    check_css_whitespace(stylesheet)
    if "\\" in stylesheet:
        raise AssertionError("unsupported CSS escape")
    visit(stylesheet)
    return rules


def active_in(rule: Rule, theme: tuple[str, bool], wide: bool) -> bool:
    scheme, forced = theme
    conditions = {scheme, "active" if forced else "none"}
    if wide:
        conditions.add("48rem")
    return conditions.issuperset(rule.media)


def resolve(value: str, properties: dict[str, str]) -> str:
    # A suffix of an identifier or dimension is not a var() function token.
    pattern = re.compile(r"(?<![\w#-])var\(\s*(--[\w-]+)\s*\)")

    def expand(text: str, chain: tuple[str, ...]) -> str:
        check_css_whitespace(text)

        def substitute(match: re.Match[str]) -> str:
            name = match.group(1)
            if name in chain:
                raise AssertionError(f"cyclic custom property: {' -> '.join((*chain, name))}")
            if name not in properties:
                raise AssertionError(f"unresolved custom property {name}")
            # Separate substituted tokens so a number and a unit stay distinct.
            return " " + expand(properties[name], (*chain, name)) + " "

        return pattern.sub(substitute, text)

    return " ".join(expand(value, ()).split())


def inherited_tokens(declarations: dict[str, str], parent: dict[str, str]) -> dict[str, str]:
    local = {key: value for key, value in declarations.items() if key.startswith("--")}
    # Inherited variables keep the values computed on their parent.
    properties = parent | local
    return parent | {key: resolve(value, properties) for key, value in local.items()}


OUTLINE_COMPONENTS = ("outline-width", "outline-style", "outline-color")
# Only the shell's width/style/color order and a bounded set of tokens.
OUTLINE = re.compile(
    r"(0|(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)px|thin|medium|thick) "
    r"(none|auto|solid|dotted|dashed|double|groove|ridge|inset|outset) "
    r"(#[0-9a-f]{6}|Highlight|Canvas|CanvasText|ButtonFace|ButtonText|transparent|currentColor)",
    re.ASCII | re.IGNORECASE,
)


def cascade(rules: list[Rule], element: Element, states: set[str]) -> dict[str, str]:
    # Stable sort keeps source order for equal importance and specificity.
    matches = []
    for rule in rules:
        ranks = [s.rank for s in rule.selectors if s.matches(element, states)]
        if ranks:
            for name, value, important in rule.declarations:
                matches.append((important, max(ranks), name, value))

    result = {}
    for _, _, name, value in sorted(matches, key=lambda item: item[:2]):
        if name == "outline":
            for component in OUTLINE_COMPONENTS:
                result.pop(component, None)
        if name == "background":
            result.pop("background-color", None)
        result[name] = value
    return result


def luminance(color: str) -> float:
    if not re.fullmatch(r"#[0-9a-fA-F]{6}", color):
        raise AssertionError(f"expected a six-digit color, got {color!r}")
    channels = [int(color[index : index + 2], 16) / 255 for index in (1, 3, 5)]
    linear = [channel / 12.92 if channel <= 0.04045 else ((channel + 0.055) / 1.055) ** 2.4 for channel in channels]
    return sum(weight * value for weight, value in zip((0.2126, 0.7152, 0.0722), linear))


def contrast(first: str, second: str) -> float:
    high, low = sorted((luminance(first), luminance(second)), reverse=True)
    return (high + 0.05) / (low + 0.05)


class ThemeFocusIndicatorsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        editor = Editor(FIXTURE.read_text(encoding="utf-8"))
        cls.stylesheet = editor.styles[0]
        cls.paths = editor.paths
        cls.rules = parse_rules(cls.stylesheet)

    def custom_properties(self, rules, theme, wide=False):
        active = [rule for rule in rules if active_in(rule, theme, wide)]
        root = self.paths["#save"][0]
        return inherited_tokens(cascade(active, root, {":root", ":focus-within"}), {})

    def assert_focus_outline(
        self, rules: list[Rule], target: str, theme: tuple[str, bool], wide: bool = False
    ) -> None:
        active = [rule for rule in rules if active_in(rule, theme, wide)]
        # A skip target must also retain its explicit programmatic focus ring.
        for keyboard in ((False, True) if target == "#object-editor" else (True,)):
            self.check_path(active, target, theme, keyboard)

    def check_path(
        self, active: list[Rule], target: str, theme: tuple[str, bool], keyboard: bool
    ) -> None:
        path = self.paths[target]
        properties = {}
        visibility = "visible"
        surface = None
        for index, element in enumerate(path):
            states = {":focus-within"}
            if index == 0:
                states.add(":root")
            if index == len(path) - 1:
                states.add(":focus")
                if keyboard:
                    states.add(":focus-visible")
            declarations = cascade(active, element, states)
            properties = inherited_tokens(declarations, properties)
            if index == 0:
                root_properties = properties
                self.assertEqual(properties.get("--focus-width"), "3px")
                if theme[1]:
                    self.assertEqual(properties.get("--focus"), "Highlight")
                    self.assertEqual(properties.get("--surface"), "Canvas")
                    self.assertEqual(properties.get("--border"), "ButtonText")

            def value(name, default):
                return resolve(declarations.get(name, default), properties)

            self.assertNotIn("hidden", element.attrs)
            self.assertNotIn("inert", element.attrs)
            self.assertIn(value("display", "block"), ("block", "inline", "inline-block", "grid", "flex"))
            self.assertEqual(value("opacity", "1"), "1")
            self.assertEqual(value("content-visibility", "visible"), "visible")
            self.assertEqual(value("clip-path", "none"), "none")
            self.assertEqual(value("position", "static"), "static")
            visibility = value("visibility", visibility)
            # The offset ring sits outside the control on its ancestor's surface.
            if index < len(path) - 1:
                surface = value("background-color", value("background", surface or ""))

        self.assertEqual(visibility, "visible")
        self.assertEqual(surface, root_properties["--surface"])
        self.assertIn("outline", declarations, f"{target} has no focus outline in {theme}")
        # Invalid substitution invalidates the entire shorthand. Only skip it
        # when independent longhands have won every component.
        width = style = color = ""
        if not all(name in declarations for name in OUTLINE_COMPONENTS):
            outline = value("outline", "")
            match = OUTLINE.fullmatch(outline)
            if not match:
                self.fail(f"unsupported outline for {target}: {outline!r}")
            width, style, color = match.groups()
        self.assertEqual(value("outline-width", width), "3px", target)
        self.assertEqual(value("outline-style", style), "solid", target)
        color = value("outline-color", color)
        self.assertEqual(color, root_properties["--focus"])
        self.assertEqual(value("outline-offset", ""), "3px")
        if not theme[1]:
            self.assertGreaterEqual(contrast(color, surface), 3)
            self.assertGreaterEqual(contrast(color, properties["--surface"]), 3)

    def test_focus_selectors_cover_readonly_unavailable_and_skip_target_in_all_themes(self) -> None:
        for target, selector in FOCUS_TARGETS.items():
            self.assertTrue(parse_selector(selector).matches(self.paths[target][-1], {":focus"}), target)
        self.assertEqual(self.paths["#object-editor"][-1].attrs.get("tabindex"), "-1")
        required = set(FOCUS_TARGETS.values())
        selector_text = {selector.text for rule in self.rules for selector in rule.selectors}
        self.assertTrue(required <= selector_text, f"missing focus selectors: {required - selector_text}")

        for theme in THEMES:
            for wide in (False, True):
                with self.subTest(theme=theme, wide=wide):
                    properties = self.custom_properties(self.rules, theme, wide)
                    self.assertEqual(resolve("var(--focus-width)", properties), "3px")
                    for target in FOCUS_TARGETS:
                        with self.subTest(target=target):
                            self.assert_focus_outline(self.rules, target, theme, wide)

    def test_forced_colors_resolves_focus_to_highlight(self) -> None:
        for scheme in ("light", "dark"):
            for wide in (False, True):
                with self.subTest(scheme=scheme, wide=wide):
                    properties = self.custom_properties(self.rules, (scheme, True), wide)
                    self.assertEqual(properties.get("--focus"), "Highlight")
                    self.assertEqual(properties.get("--surface"), "Canvas")
                    self.assertEqual(properties.get("--border"), "ButtonText")

    def test_compound_focus_resets(self) -> None:
        for target, selector in (
            ("#note-text", "input[readonly]"),
            ("#note-x", "input#note-x[readonly]"),
            ("#save", 'button[aria-disabled="true"]'),
            ("#save", "#save[aria-disabled='true']"),
            ("#object-editor", "h2#object-editor"),
        ):
            for pseudo in (":focus", ":focus-visible"):
                with self.subTest(target=target, pseudo=pseudo, selector=selector):
                    css = f"{selector}{pseudo} {{ outline: none; }}"
                    rules = parse_rules(self.stylesheet + css)
                    with self.assertRaises(AssertionError):
                        self.assert_focus_outline(rules, target, ("light", False))

    def test_important_resets_survive_normal_declarations(self) -> None:
        for reset in (
            "outline: none !important",
            "outline-style: none !IMPORTANT; outline: 3px solid var(--focus)",
            "outline-offset: 0 !/**/ important; outline-offset: 3px",
            "--focus-width: 0px !important; --focus-width: 3px",
        ):
            with self.subTest(reset=reset):
                rules = parse_rules(self.stylesheet + f"input {{ {reset}; }}")
                with self.assertRaises(AssertionError):
                    self.assert_focus_outline(rules, "#note-x", ("light", False))

    def test_important_restoration_and_group_specificity(self) -> None:
        css = """
            input, #note-text:focus { outline: 3px solid var(--focus) !important; }
            #note-text { outline-style: none !important; }
            input[readonly] { outline-width: 0; }
        """
        rules = parse_rules(self.stylesheet + css)
        for target in ("#note-text", "#note-x"):
            self.assert_focus_outline(rules, target, ("light", False))

    def test_hidden_target_or_ancestor(self) -> None:
        for css in (
            "input[type=number] { display: none; }",
            "#note-form { opacity: 0; }",
            "section.panel { visibility: hidden; }",
            "#workspace { display: none !important; display: grid; }",
        ):
            with self.subTest(css=css):
                rules = parse_rules(self.stylesheet + css)
                with self.assertRaises(AssertionError):
                    self.assert_focus_outline(rules, "#note-x", ("light", False))

    def test_focus_selector_list_requires_valid_identifiers(self) -> None:
        group = ":focus-visible, #object-editor:focus"

        def with_member(member):
            css = self.stylesheet.replace(group, f"{group}, {member}", 1)
            self.assertNotEqual(css, self.stylesheet)
            return parse_rules(css)

        # One invalid member invalidates the entire focus rule, even if it
        # would never match an editor element.
        for member in (
            "input[min=0]", "input[min=-1]", "input[min=3px]", "input[min=-]",
            "input[0]", "input[-1=value]", ".2nd", "#-3",
        ):
            with self.subTest(member=member), self.assertRaisesRegex(AssertionError, "unsupported selector"):
                with_member(member)

        for member in ('input[min="0"]', "input[min='0']", "input[type=number]"):
            with self.subTest(member=member):
                rules = with_member(member)
                selector = next(s for rule in rules for s in rule.selectors if s.text == member)
                self.assertTrue(selector.matches(self.paths["#note-x"][-1], set()))
                self.assertFalse(selector.matches(self.paths["#note-text"][-1], set()))
                for theme in THEMES:
                    for wide in (False, True):
                        for target in FOCUS_TARGETS:
                            self.assert_focus_outline(rules, target, theme, wide)

    def test_unsupported_syntax_is_explicit(self) -> None:
        for css in (
            "form > input { outline: none; }",
            "button:is(:focus) { outline: none; }",
            'button[aria-disabled="tr/**/ue"] { outline: none; }',
            "#save { all: unset; }",
            "@media (max-width: 40rem) { input { outline: none; } }",
            "@supports (display: grid) { input { outline: none; } }",
        ):
            with self.subTest(css=css), self.assertRaisesRegex(AssertionError, "unsupported"):
                parse_rules(self.stylesheet + css)

    def test_nested_media_and_focused_ancestor(self) -> None:
        css = """
            @media (min-width: 48rem) {
                @media (forced-colors: active) {
                    form:focus-within { --focus-width: 0px !important; }
                }
            }
        """
        rules = parse_rules(self.stylesheet + css)
        self.assert_focus_outline(rules, "#save", ("dark", True))
        self.assert_focus_outline(rules, "#save", ("dark", False), wide=True)
        self.assert_focus_outline(rules, "#object-editor", ("dark", True), wide=True)
        with self.assertRaises(AssertionError):
            self.assert_focus_outline(rules, "#save", ("dark", True), wide=True)

    def test_visibility_can_be_restored_but_display_none_hides_subtree(self) -> None:
        css = "form { visibility: hidden; } #save { visibility: visible; }"
        rules = parse_rules(self.stylesheet + css)
        self.assert_focus_outline(rules, "#save", ("light", False))
        with self.assertRaises(AssertionError):
            self.assert_focus_outline(rules, "#note-text", ("light", False))
        rules = parse_rules(self.stylesheet + css + "form { display: none; }")
        with self.assertRaises(AssertionError):
            self.assert_focus_outline(rules, "#save", ("light", False))

    def test_input_id_resets_are_field_specific(self) -> None:
        for target, other, reset in (
            ("#note-text", "#note-x", "outline: none"),
            ("#note-x", "#note-text", "outline-offset: 0"),
        ):
            for selector in (target, target + "[readonly]"):
                with self.subTest(selector=selector):
                    css = f"{selector} {{ {reset}; }}" + self.stylesheet
                    css += "input[readonly] { outline: 3px solid var(--focus); outline-offset: 3px; }"
                    rules = parse_rules(css)
                    self.assert_focus_outline(rules, other, ("light", False))
                    with self.assertRaises(AssertionError):
                        self.assert_focus_outline(rules, target, ("light", False))

    def test_comments_do_not_hide_save_reset(self) -> None:
        for css in (
            '/* reset */ button[aria-disabled="true"] { outline: none; }',
            'button/**/[aria-disabled="true"] { outline: none; }',
            'button[aria-disabled="true"] { /* reset */ outline: none; }',
        ):
            with self.subTest(css=css):
                rules = parse_rules(self.stylesheet + css)
                with self.assertRaises(AssertionError):
                    self.assert_focus_outline(rules, "#save", ("light", False))
        self.assertEqual(parse_rules(self.stylesheet + "/* #save { outline: none; } */"), self.rules)

    def test_focus_width_inherits_along_editor_path(self) -> None:
        for ancestor in ("body", "#shell", "#workspace", ".panel", "#note-form"):
            rules = parse_rules(self.stylesheet + f"{ancestor} {{ --focus-width: 0px; }}")
            for target in FOCUS_TARGETS:
                with self.subTest(ancestor=ancestor, target=target):
                    if ancestor == "#note-form" and target == "#object-editor":
                        self.assert_focus_outline(rules, target, ("light", False))
                    else:
                        with self.assertRaises(AssertionError):
                            self.assert_focus_outline(rules, target, ("light", False))

    def test_nearer_tokens_do_not_recompute_inherited_width(self) -> None:
        css = "#workspace { --size: 0px; --focus-width: var(--size); } .panel { --size: 3px; }"
        rules = parse_rules(self.stylesheet + css)
        with self.assertRaises(AssertionError):
            self.assert_focus_outline(rules, "#save", ("light", False))
        restored = parse_rules(self.stylesheet + css + ".panel { --focus-width: var(--size); }")
        self.assert_focus_outline(restored, "#save", ("light", False))

    def test_only_css_whitespace_separates_tokens(self) -> None:
        offset = "outline-offset: 3px;"
        for replacement in (
            "outline-offset: 3px\u00a0;",
            "outline-offset:\v3px;",
            "outline-offset\u2003: 3px;",
            "--size: 3px; outline-offset: var(\u00a0--size);",
        ):
            css = self.stylesheet.replace(offset, replacement, 1)
            self.assertNotEqual(css, self.stylesheet)
            with self.subTest(replacement=replacement), self.assertRaisesRegex(
                AssertionError, "unsupported whitespace"
            ):
                self.assert_focus_outline(parse_rules(css), "#save", ("light", False))

        with self.subTest(source="variable"), self.assertRaisesRegex(AssertionError, "unsupported whitespace"):
            resolve("var(--size)", {"--size": "3px\u00a0"})

        valid = "outline-offset:\t3px /*\u00a0*/\r\n\f;"
        rules = parse_rules(self.stylesheet.replace(offset, valid, 1))
        self.assert_focus_outline(rules, "#save", ("light", False))

        panel = parse_selector(".panel")
        for separator, matches in (("\f", True), ("\u00a0", False)):
            element = Element("section", {"class": f"editor{separator}panel"})
            with self.subTest(separator=separator):
                self.assertEqual(panel.matches(element, set()), matches)

    def test_focus_values_keep_css_token_boundaries(self) -> None:
        def wide_override(declarations):
            css = f"@media (min-width: 48rem) {{ #note-x {{ {declarations} }} }}"
            return parse_rules(self.stylesheet + css)

        theme = ("light", False)
        complete = wide_override("--size: 3px; --focus-width: var(--size);")
        self.assert_focus_outline(complete, "#note-x", theme, wide=True)
        adjacent = wide_override("outline: var(--focus-width)solid/**/var(--focus);")
        self.assert_focus_outline(adjacent, "#note-x", theme, wide=True)
        for declarations in (
            "--size: 3; --focus-width: var(--size)px;",
            "--unit: px; outline-offset: 3var(--unit);",
            "--size: 3; --unit: px; outline-width: var(--size)var(--unit);",
            "--end: lid; outline-style: sovar(--end);",
            "--focus-width: 3/**/px;",
            "outline-offset: 3/* one *//* two */px;",
        ):
            with self.subTest(declarations=declarations):
                rules = wide_override(declarations)
                self.assert_focus_outline(rules, "#note-x", theme, wide=False)
                with self.assertRaises(AssertionError):
                    self.assert_focus_outline(rules, "#note-x", theme, wide=True)

    def test_longhands_cannot_salvage_invalid_substituted_outline(self) -> None:
        for declarations in (
            "--focus-width: -1px; outline-width: 3px;",
            "--line: bogus; outline: 3px var(--line) var(--focus); outline-style: solid;",
            "--ink: #12345; outline: 3px solid var(--ink); outline-color: var(--focus);",
        ):
            with self.subTest(declarations=declarations):
                css = f"@media (min-width: 48rem) {{ #note-x {{ {declarations} }} }}"
                rules = parse_rules(self.stylesheet + css)
                self.assert_focus_outline(rules, "#note-x", ("light", False))
                with self.assertRaisesRegex(AssertionError, "unsupported outline"):
                    self.assert_focus_outline(rules, "#note-x", ("light", False), wide=True)

        # A valid shorthand still supplies the components left untouched.
        partial = "#note-x { --focus-width: 1px; outline-width: 3px; }"
        # Three winning longhands need no component from the invalid shorthand.
        complete = """#note-x {
            --focus-width: -1px;
            outline-width: 3px;
            outline-style: solid;
            outline-color: var(--focus);
        }"""
        for css in (partial, complete):
            rules = parse_rules(self.stylesheet + css)
            for theme in THEMES:
                self.assert_focus_outline(rules, "#note-x", theme)

    def test_wide_layout_reset_only_applies_at_breakpoint_and_above(self) -> None:
        rules = parse_rules(self.stylesheet + "@media (min-width: 48rem) { input[readonly] { outline: none; } }")
        for theme in THEMES:
            with self.subTest(theme=theme):
                self.assert_focus_outline(rules, "#note-text", theme, wide=False)
                with self.assertRaises(AssertionError):
                    self.assert_focus_outline(rules, "#note-text", theme, wide=True)

    def test_later_disabled_state_outline_reset_is_detected(self) -> None:
        regression = self.stylesheet + '\nbutton[aria-disabled="true"] { outline: none; }'
        rules = parse_rules(regression)
        with self.assertRaises(AssertionError):
            self.assert_focus_outline(rules, "#save", ("light", False))

    def test_disabled_save_outline_components(self) -> None:
        selector = FOCUS_TARGETS["#save"]
        for reset in ("outline-style: none", "outline-width: 0px", "outline-color: transparent"):
            with self.subTest(reset=reset):
                rules = parse_rules(self.stylesheet + f"\n{selector} {{ {reset}; }}")
                with self.assertRaises(AssertionError):
                    self.assert_focus_outline(rules, "#save", ("light", False))

    def test_shorthand_resets_prior_longhands_in_declaration_order(self) -> None:
        selector = FOCUS_TARGETS["#save"]
        valid = "outline: 3px solid var(--focus);"
        restored = f"{valid} outline-style: none; {valid}"
        rules = parse_rules(self.stylesheet + f"\n{selector} {{ {restored} }}")
        self.assert_focus_outline(rules, "#save", ("light", False))

        reset = f"outline-style: solid; {valid} outline-style: none;"
        rules = parse_rules(self.stylesheet + f"\n{selector} {{ {reset} }}")
        with self.assertRaises(AssertionError):
            self.assert_focus_outline(rules, "#save", ("light", False))

    def test_less_specific_rule_cannot_mask_save_reset(self) -> None:
        selector = FOCUS_TARGETS["#save"]
        css = "\n#save { outline: none; }" + f"\n{selector} {{ outline: 3px solid var(--focus); }}"
        rules = parse_rules(self.stylesheet + css)
        with self.assertRaises(AssertionError):
            self.assert_focus_outline(rules, "#save", ("light", False))

    def test_element_focus_width_overrides(self) -> None:
        for target in FOCUS_TARGETS:
            tag = self.paths[target][-1].tag
            with self.subTest(target=target):
                rules = parse_rules(self.stylesheet + f"{tag} {{ --focus-width: 0px; }}")
                with self.assertRaises(AssertionError):
                    self.assert_focus_outline(rules, target, ("light", False))

    def test_light_query_only_resets_light_mode(self) -> None:
        rules = parse_rules(self.stylesheet + "\n@media (prefers-color-scheme: light) { #save { outline: none; } }")
        for forced in (False, True):
            with self.subTest(forced=forced):
                self.assert_focus_outline(rules, "#save", ("dark", forced))
                with self.assertRaises(AssertionError):
                    self.assert_focus_outline(rules, "#save", ("light", forced))

    def test_forced_query_keyword_spacing(self) -> None:
        for space in (" ", "", "\t", "\n"):
            with self.subTest(space=space):
                css = f"\n@media{space}(forced-colors: active) {{ #save {{ outline: none; }} }}"
                rules = parse_rules(self.stylesheet + css)
                self.assert_focus_outline(rules, "#save", ("light", False))
                with self.assertRaises(AssertionError):
                    self.assert_focus_outline(rules, "#save", ("light", True))

    def test_save_id_outline_resets_are_detected(self) -> None:
        for selector in ("#save", '#save[aria-disabled="true"]'):
            for theme in THEMES:
                with self.subTest(selector=selector, theme=theme):
                    rules = parse_rules(self.stylesheet + f"\n{selector} {{ outline: none; }}")
                    with self.assertRaises(AssertionError):
                        self.assert_focus_outline(rules, "#save", theme)

    def test_forced_colors_none_does_not_apply_in_forced_mode(self) -> None:
        regression = self.stylesheet.replace("(forced-colors: active)", "(forced-colors: none)")
        self.assertNotEqual(regression, self.stylesheet)
        rules = parse_rules(regression)
        self.assertNotEqual(self.custom_properties(rules, ("light", True)).get("--focus"), "Highlight")
        self.assertEqual(self.custom_properties(rules, ("light", False)).get("--focus"), "Highlight")

    def test_local_focus_tokens_are_checked(self) -> None:
        mutations = (
            ('#save[aria-disabled="true"] { --focus-width: 0px; }', ("light", False)),
            ('@media (forced-colors: active) { #save { --focus: Canvas; } }', ("dark", True)),
        )
        for mutation, theme in mutations:
            with self.subTest(mutation=mutation):
                rules = parse_rules(self.stylesheet + "\n" + mutation)
                with self.assertRaises(AssertionError):
                    self.assert_focus_outline(rules, "#save", theme)

    def test_late_dark_token_in_forced_colors_is_detected(self) -> None:
        rules = parse_rules(self.stylesheet + "\n@media (prefers-color-scheme: dark) { :root { --focus: #8db9ff; } }")
        self.assertEqual(self.custom_properties(rules, ("light", True)).get("--focus"), "Highlight")
        with self.assertRaises(AssertionError):
            self.assertEqual(self.custom_properties(rules, ("dark", True)).get("--focus"), "Highlight")

    def test_dark_query_whitespace_variants_detect_reset(self) -> None:
        for query in ("prefers-color-scheme:dark", "prefers-color-scheme: dark"):
            with self.subTest(query=query):
                rules = parse_rules(self.stylesheet + f"\n@media ({query}) {{ input[readonly] {{ outline: none; }} }}")
                with self.assertRaises(AssertionError):
                    self.assert_focus_outline(rules, "#note-text", ("dark", False))

    def test_circular_custom_properties_are_rejected(self) -> None:
        for properties in ({"--focus-width": "var(--focus-width)"},
                           {"--focus-width": "var(--other)", "--other": "var(--focus-width)"}):
            with self.subTest(properties=properties):
                with self.assertRaisesRegex(AssertionError, "[Cc]ycl"):
                    resolve("var(--focus-width)", properties)
        self.assertEqual(resolve("var(--x) var(--x)", {"--x": "3px"}), "3px 3px")

    def test_lost_heading_selector_is_detected(self) -> None:
        regression = self.stylesheet.replace("#object-editor:focus", "#missing-heading:focus")
        rules = parse_rules(regression)
        with self.assertRaises(AssertionError):
            self.assert_focus_outline(rules, "#object-editor", ("light", False))

    def test_forced_color_override_is_detected(self) -> None:
        regression = self.stylesheet + "\n@media (forced-colors: active) { :root { --focus: #123456; } }"
        rules = parse_rules(regression)
        with self.assertRaisesRegex(AssertionError, "Highlight"):
            self.assertEqual(self.custom_properties(rules, ("light", True)).get("--focus"), "Highlight")


if __name__ == "__main__":
    unittest.main()
