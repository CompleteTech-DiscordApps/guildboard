"""Focused stylesheet regressions for the synthetic T7 shell fixture."""

from __future__ import annotations

import re
import unittest
from dataclasses import dataclass
from pathlib import Path


REPOSITORY = Path(__file__).resolve().parents[2]
FIXTURE = REPOSITORY / "research-fixtures/t7-shell/index.html"
FOCUS_TARGETS = {
    "readonly input": ("input[readonly]", "input"),
    "unavailable Save": ("button[aria-disabled=\"true\"]", "button"),
    "skip target heading": ("#object-editor:focus", "heading"),
}


@dataclass(frozen=True)
class Rule:
    selector: str
    declarations: dict[str, str]
    media: str | None


def parse_rules(stylesheet: str) -> list[Rule]:
    """Read the fixture's small CSS subset, retaining the enclosing media query."""
    rules: list[Rule] = []

    def visit(source: str, media: str | None = None) -> None:
        cursor = 0
        while cursor < len(source):
            opening = source.find("{", cursor)
            if opening < 0:
                break
            header = source[cursor:opening].strip()
            depth = 1
            closing = opening + 1
            while closing < len(source) and depth:
                if source[closing] == "{":
                    depth += 1
                elif source[closing] == "}":
                    depth -= 1
                closing += 1
            if depth:
                raise AssertionError("unclosed CSS block")
            body = source[opening + 1 : closing - 1]
            if header.startswith("@media "):
                visit(body, header)
            else:
                declarations: dict[str, str] = {}
                for declaration in body.split(";"):
                    if ":" in declaration:
                        name, value = declaration.split(":", 1)
                        declarations[name.strip()] = value.strip()
                if declarations:
                    rules.append(Rule(header, declarations, media))
            cursor = closing

    visit(stylesheet)
    return rules


def split_selectors(selector_list: str) -> list[str]:
    return [selector.strip() for selector in selector_list.split(",")]


def active_in(rule: Rule, theme: str) -> bool:
    if rule.media is None:
        return True
    if "forced-colors" in rule.media:
        return theme == "forced"
    if "prefers-color-scheme: dark" in rule.media:
        return theme == "dark"
    return False


def custom_properties(rules: list[Rule], theme: str) -> dict[str, str]:
    result: dict[str, str] = {}
    for rule in rules:
        if ":root" in split_selectors(rule.selector) and active_in(rule, theme):
            result.update({key: value for key, value in rule.declarations.items() if key.startswith("--")})
    return result


def resolve(value: str, properties: dict[str, str]) -> str:
    pattern = re.compile(r"var\((--[\w-]+)\)")
    while match := pattern.search(value):
        name = match.group(1)
        if name not in properties:
            raise AssertionError(f"unresolved custom property {name}")
        value = value[: match.start()] + properties[name] + value[match.end() :]
    return value


def focus_declarations(rules: list[Rule], selector: str, element: str, theme: str) -> dict[str, str]:
    result: dict[str, str] = {}
    for rule in rules:
        selectors = split_selectors(rule.selector)
        applies = selector in selectors or (element in {"input", "button"} and ":focus-visible" in selectors)
        if active_in(rule, theme) and applies:
            result.update(rule.declarations)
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
        html = FIXTURE.read_text(encoding="utf-8")
        style = re.search(r"<style\b[^>]*>(.*?)</style>", html, re.DOTALL | re.IGNORECASE)
        if style is None:
            raise AssertionError(f"fixture stylesheet not found: {FIXTURE}")
        cls.stylesheet = style.group(1)
        cls.rules = parse_rules(cls.stylesheet)

    def assert_focus_outline(self, rules: list[Rule], selector: str, element: str, theme: str) -> None:
        declarations = focus_declarations(rules, selector, element, theme)
        properties = custom_properties(rules, theme)
        self.assertIn("outline", declarations, f"{selector} has no focus outline in {theme}")
        outline = resolve(declarations["outline"], properties)
        self.assertRegex(outline, r"^3px\s+solid\s+\S+$", f"{selector} outline in {theme}")
        self.assertEqual(resolve(declarations.get("outline-offset", ""), properties), "3px")
        color = outline.split()[-1]
        expected_focus = properties["--focus"]
        self.assertEqual(color, expected_focus)
        if theme != "forced":
            self.assertGreaterEqual(contrast(color, properties["--surface"]), 3)

    def test_focus_selectors_cover_readonly_unavailable_and_skip_target_in_all_themes(self) -> None:
        required = {"input[readonly]", "button[aria-disabled=\"true\"]", "#object-editor:focus"}
        selector_text = {selector for rule in self.rules for selector in split_selectors(rule.selector)}
        self.assertTrue(required <= selector_text, f"missing focus selectors: {required - selector_text}")

        for theme in ("light", "dark", "forced"):
            with self.subTest(theme=theme):
                properties = custom_properties(self.rules, theme)
                self.assertEqual(resolve("var(--focus-width)", properties), "3px")
                for name, (selector, _element) in FOCUS_TARGETS.items():
                    with self.subTest(target=name):
                        self.assert_focus_outline(self.rules, selector, FOCUS_TARGETS[name][1], theme)

    def test_forced_colors_resolves_focus_to_highlight(self) -> None:
        properties = custom_properties(self.rules, "forced")
        self.assertEqual(properties.get("--focus"), "Highlight")
        self.assertEqual(properties.get("--surface"), "Canvas")
        self.assertEqual(properties.get("--border"), "ButtonText")

    def test_later_disabled_state_outline_reset_is_detected(self) -> None:
        regression = self.stylesheet + '\nbutton[aria-disabled="true"] { outline: none; }'
        rules = parse_rules(regression)
        with self.assertRaises(AssertionError):
            self.assert_focus_outline(rules, 'button[aria-disabled="true"]', "button", "light")

    def test_lost_heading_selector_is_detected(self) -> None:
        regression = self.stylesheet.replace("#object-editor:focus", "#missing-heading:focus")
        rules = parse_rules(regression)
        with self.assertRaises(AssertionError):
            self.assert_focus_outline(rules, "#object-editor:focus", "heading", "light")

    def test_forced_color_override_is_detected(self) -> None:
        regression = self.stylesheet + "\n@media (forced-colors: active) { :root { --focus: #123456; } }"
        rules = parse_rules(regression)
        with self.assertRaisesRegex(AssertionError, "Highlight"):
            self.assertEqual(custom_properties(rules, "forced").get("--focus"), "Highlight")


if __name__ == "__main__":
    unittest.main()
