#!/usr/bin/env python3
"""Validate JSON syntax and duplicate-member safety for specification fixtures."""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path
import re
import sys


FIXTURE_DIRECTORY = Path("docs/specifications/fixtures")
MAX_DEPTH = 256
_NUMBER = re.compile(r"-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?")
_WHITESPACE = " \t\r\n"


class FixtureJsonError(ValueError):
    """A fixture failed a syntax or safety check without exposing its contents."""

    def __init__(self, filename: str, location: str, reason: str):
        self.filename = filename
        self.location = location
        self.reason = reason
        super().__init__(f"{filename}: {location}: {reason}")


class _DocumentParser:
    def __init__(self, text: str, filename: str, max_depth: int):
        self.text = text
        self.filename = filename
        self.max_depth = max_depth
        self.offset = 0

    def fail(self, location: str, reason: str):
        raise FixtureJsonError(self.filename, location, reason)

    def skip_whitespace(self):
        text = self.text
        length = len(text)
        while self.offset < length and text[self.offset] in _WHITESPACE:
            self.offset += 1

    def parse_string(self, location: str) -> str:
        start = self.offset
        if start >= len(self.text) or self.text[start] != '"':
            self.fail(location, "expected a JSON string")
        self.offset += 1
        escaped = False
        while self.offset < len(self.text):
            character = self.text[self.offset]
            if escaped:
                escaped = False
                self.offset += 1
            elif character == "\\":
                escaped = True
                self.offset += 1
            elif character == '"':
                self.offset += 1
                token = self.text[start:self.offset]
                try:
                    # json.loads decodes escapes and validates control characters.
                    return json.loads(token)
                except (ValueError, UnicodeError):
                    self.fail(location, "invalid JSON string")
            elif ord(character) < 0x20:
                self.fail(location, "invalid control character in JSON string")
            else:
                self.offset += 1
        self.fail(location, "unterminated JSON string")

    def parse_value(self, location: str, depth: int):
        if depth > self.max_depth:
            self.fail(location, f"maximum nesting depth of {self.max_depth} exceeded")
        self.skip_whitespace()
        if self.offset >= len(self.text):
            self.fail(location, "expected a JSON value")
        character = self.text[self.offset]
        if character == "{":
            self.parse_object(location, depth)
        elif character == "[":
            self.parse_array(location, depth)
        elif character == '"':
            self.parse_string(location)
        elif character == "t" and self.text.startswith("true", self.offset):
            self.offset += 4
        elif character == "f" and self.text.startswith("false", self.offset):
            self.offset += 5
        elif character == "n" and self.text.startswith("null", self.offset):
            self.offset += 4
        elif character == "-" or "0" <= character <= "9":
            self.parse_number(location)
        else:
            self.fail(location, "invalid JSON value")

    def parse_object(self, location: str, depth: int):
        self.offset += 1
        self.skip_whitespace()
        names = set()
        member_index = 0
        if self.offset < len(self.text) and self.text[self.offset] == "}":
            self.offset += 1
            return
        while True:
            member_location = f"{location}.member[{member_index}]"
            self.skip_whitespace()
            name = self.parse_string(member_location)
            if name in names:
                self.fail(member_location, "duplicate decoded object member name")
            names.add(name)
            self.skip_whitespace()
            if self.offset >= len(self.text) or self.text[self.offset] != ":":
                self.fail(member_location, "expected ':' after object member name")
            self.offset += 1
            self.parse_value(member_location, depth + 1)
            self.skip_whitespace()
            if self.offset >= len(self.text):
                self.fail(location, "unterminated JSON object")
            separator = self.text[self.offset]
            self.offset += 1
            if separator == "}":
                return
            if separator != ",":
                self.fail(location, "expected ',' or '}' in JSON object")
            member_index += 1

    def parse_array(self, location: str, depth: int):
        self.offset += 1
        self.skip_whitespace()
        index = 0
        if self.offset < len(self.text) and self.text[self.offset] == "]":
            self.offset += 1
            return
        while True:
            self.parse_value(f"{location}[{index}]", depth + 1)
            self.skip_whitespace()
            if self.offset >= len(self.text):
                self.fail(location, "unterminated JSON array")
            separator = self.text[self.offset]
            self.offset += 1
            if separator == "]":
                return
            if separator != ",":
                self.fail(location, "expected ',' or ']' in JSON array")
            index += 1

    def parse_number(self, location: str):
        match = _NUMBER.match(self.text, self.offset)
        if match is None:
            self.fail(location, "invalid JSON number")
        token = match.group(0)
        self.offset = match.end()
        if "." in token or "e" in token.lower():
            try:
                finite = math.isfinite(float(token))
            except (OverflowError, ValueError):
                finite = False
            if not finite:
                self.fail(location, "JSON number must be finite numeric value")


def validate_document(data: bytes, filename: str, *, max_depth: int = MAX_DEPTH):
    """Validate one strict UTF-8 JSON document and all decoded member names."""
    if not isinstance(data, bytes):
        raise TypeError("data must be bytes")
    if type(max_depth) is not int or max_depth < 0:
        raise ValueError("max_depth must be a nonnegative integer")
    try:
        text = data.decode("utf-8", errors="strict")
    except UnicodeDecodeError as exc:
        raise FixtureJsonError(filename, "$", "input is not strict UTF-8") from exc
    parser = _DocumentParser(text, filename, max_depth)
    try:
        parser.parse_value("$", 0)
        parser.skip_whitespace()
        if parser.offset != len(text):
            parser.fail("$", "trailing data after the JSON document")
    except RecursionError as exc:
        raise FixtureJsonError(filename, "$", "maximum nesting depth exceeded") from exc


def check_inventory(root: Path | None = None) -> tuple[str, ...]:
    """Validate every top-level JSON fixture and return its sorted relative paths."""
    checkout = Path(root) if root is not None else Path(__file__).resolve().parents[2]
    directory = checkout / FIXTURE_DIRECTORY
    paths = tuple(sorted(directory.glob("*.json")))
    if not paths:
        raise FixtureJsonError(FIXTURE_DIRECTORY.as_posix(), "$", "empty JSON fixture inventory")
    checked = []
    for path in paths:
        relative = path.relative_to(checkout).as_posix()
        try:
            data = path.read_bytes()
        except OSError as exc:
            raise FixtureJsonError(relative, "$", "fixture could not be read") from exc
        validate_document(data, relative)
        checked.append(relative)
    return tuple(checked)


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[2])
    args = parser.parse_args(argv)
    try:
        checked = check_inventory(args.root)
    except (FixtureJsonError, OSError, ValueError, RecursionError) as exc:
        print(f"FAIL: {exc}", file=sys.stderr)
        return 1
    print(f"PASS: checked {len(checked)} JSON scenario fixtures")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
