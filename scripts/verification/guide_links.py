#!/usr/bin/env python3
"""Check local Markdown destinations in Guildboard's contributor guides.

This checks navigation between files only. It deliberately does not validate
fragment anchors or external URLs.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from urllib.parse import unquote


GUIDES = (
    "README.md",
    "docs/discord-developer-guide.md",
    "docs/godaddy-operations-guide.md",
    "docs/board-user-guide.md",
)
REFERENCE = re.compile(r"^\s{0,3}\[([^]\n]+)\]:\s*(.*?)\s*$")
LABEL = re.compile(r"\s+")


def label_key(value: str) -> str:
    return LABEL.sub(" ", value.strip()).casefold()


def visible_lines(text: str) -> list[tuple[int, str]]:
    """Drop fenced blocks and inline code while preserving source line numbers."""
    result: list[tuple[int, str]] = []
    fence_char = ""
    fence_size = 0
    for number, original in enumerate(text.splitlines(), 1):
        fence = re.match(r"^\s{0,3}(`{3,}|~{3,})", original)
        if fence_char:
            if fence and fence.group(1)[0] == fence_char and len(fence.group(1)) >= fence_size:
                fence_char = ""
                fence_size = 0
            continue
        if fence:
            fence_char = fence.group(1)[0]
            fence_size = len(fence.group(1))
            continue
        line = re.sub(r"(`+)(.*?)\1", "", original)
        result.append((number, line))
    return result


def unescape(value: str) -> str:
    return re.sub(r"\\([!\"#$%&'()*+,\-./:;<=>?@\[\\\]^_`{|}~ ])", r"\1", value)


def external(destination: str) -> bool:
    value = destination.strip()
    return value.startswith(("//", "#")) or bool(re.match(r"^[A-Za-z][A-Za-z0-9+.-]*:", value))


def parse_destination(raw: str) -> tuple[str | None, str | None]:
    """Return destination or an unsupported-syntax reason."""
    raw = raw.strip()
    if raw.startswith("<"):
        close = raw.find(">")
        if close < 0 or "\n" in raw[1:close] or "<" in raw[1:close]:
            return None, "malformed angle-bracket destination"
        title = raw[close + 1:]
        if title and not re.fullmatch(r'\s+(?:"[^"\n]*"|\'[^\'\n]*\'|\([^()\n]*\))', title):
            return None, "malformed angle-bracket destination title"
        raw = raw[1:close]
    else:
        # Whitespace terminates a bare destination and begins an optional title.
        end = len(raw)
        escaped = False
        for index, char in enumerate(raw):
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char.isspace():
                end = index
                break
        raw = raw[:end]
        if "<" in raw or ">" in raw:
            return None, "unsupported angle bracket in destination"
    raw = unescape(raw)
    if not raw:
        return None, "empty destination"
    if external(raw):
        return raw, None
    if "?" in raw:
        return None, "query strings on local destinations are unsupported"
    return raw, None


def inline_destinations(line: str) -> tuple[list[tuple[str, str | None]], list[str]]:
    found: list[tuple[str, str | None]] = []
    unsupported: list[str] = []
    i = 0
    while i < len(line):
        if line[i] == "\\":
            i += 2
            continue
        # Skip image marker; the opening bracket is still parsed as a link.
        if line[i] != "[":
            i += 1
            continue
        label_end = i + 1
        depth = 1
        while label_end < len(line) and depth:
            if line[label_end] == "\\":
                label_end += 2
                continue
            depth += (line[label_end] == "[") - (line[label_end] == "]")
            label_end += 1
        if depth or label_end >= len(line) or line[label_end] != "(":
            i = label_end
            continue
        start = label_end + 1
        j = start
        parens = 1
        angle = False
        while j < len(line) and parens:
            ch = line[j]
            if ch == "\\":
                j += 2
                continue
            if ch == "<" and j == start:
                angle = True
            elif ch == ">" and angle:
                angle = False
            elif not angle:
                if ch == "(":
                    parens += 1
                elif ch == ")":
                    parens -= 1
            j += 1
        if parens:
            unsupported.append("unclosed inline link destination")
            break
        raw = line[start:j - 1]
        destination, error = parse_destination(raw)
        # A linked image has its own destination inside the outer link label.
        # Inspect that label before advancing beyond the complete outer link.
        nested, nested_errors = inline_destinations(line[i + 1:label_end - 1])
        found.extend(nested)
        unsupported.extend(nested_errors)
        if error:
            unsupported.append(error)
        elif destination is not None and not external(destination):
            found.append((destination, None))
        i = j
    return found, unsupported


def resolve(root: Path, guide: Path, destination: str) -> tuple[bool, str]:
    path_text = destination.split("#", 1)[0]
    if not path_text:
        return True, ""
    if path_text.startswith(("/", "\\")):
        return False, "absolute local paths are unsupported"
    relative = Path(unquote(path_text))
    target = guide.parent / relative
    try:
        resolved = target.resolve(strict=False)
        resolved.relative_to(root.resolve())
    except (OSError, ValueError):
        return False, "destination escapes the checkout"
    # On case-insensitive systems, detect a case-only typo by walking each
    # existing parent and comparing names exactly.
    current = guide.parent
    for component in relative.parts:
        try:
            names = {entry.name for entry in current.iterdir()}
        except OSError:
            break
        if component not in names and component.casefold() in {name.casefold() for name in names}:
            return False, "path casing does not match"
        current = current / component
    if target.exists():
        return True, ""
    return False, "file does not exist"


def check_guide(root: Path, guide_name: str) -> dict[str, list[dict[str, object]]]:
    guide = root / guide_name
    broken: list[dict[str, object]] = []
    unsupported: list[dict[str, object]] = []
    try:
        text = guide.read_text(encoding="utf-8")
    except (OSError, UnicodeError) as exc:
        return {"broken": [{"guide": guide_name, "line": 1, "destination": "", "reason": f"cannot read guide: {exc}"}], "unsupported": []}

    lines = visible_lines(text)
    references: dict[str, tuple[str, int]] = {}
    definitions: set[int] = set()
    for number, line in lines:
        match = REFERENCE.match(line)
        if not match:
            continue
        key, raw = label_key(match.group(1)), match.group(2)
        destination, error = parse_destination(raw)
        definitions.add(number)
        if error or destination is None:
            unsupported.append({"guide": guide_name, "line": number, "syntax": raw, "reason": error or "missing destination"})
        elif key in references and references[key][0] != destination:
            unsupported.append({"guide": guide_name, "line": number, "syntax": raw, "reason": f"conflicting reference definition: {key}"})
        elif key not in references:
            references[key] = (destination, number)

    for key, (destination, number) in references.items():
        if external(destination):
            continue
        ok, reason = resolve(root, guide, destination)
        if not ok:
            broken.append({"guide": guide_name, "line": number, "destination": destination, "reason": reason})
    for number, line in lines:
        if number in definitions:
            continue
        destinations, errors = inline_destinations(line)
        for error in errors:
            unsupported.append({"guide": guide_name, "line": number, "syntax": line.strip(), "reason": error})
        scrubbed = re.sub(r"\[[^\]]*\]\([^)]*\)", "", line)
        for match in re.finditer(r"(?<!!)\[([^]\n]+)\]\[([^]\n]*)\]", scrubbed):
            key = label_key(match.group(2) or match.group(1))
            if key not in references:
                unsupported.append({"guide": guide_name, "line": number, "syntax": match.group(0), "reason": "reference label has no definition"})
        for destination, ref_line in destinations:
            ok, reason = resolve(root, guide, destination)
            if not ok:
                broken.append({"guide": guide_name, "line": ref_line or number, "destination": destination, "reason": reason})
    return {"broken": broken, "unsupported": unsupported}


def check(root: Path, guides: tuple[str, ...] = GUIDES) -> dict[str, list[dict[str, object]]]:
    broken: list[dict[str, object]] = []
    unsupported: list[dict[str, object]] = []
    for guide in guides:
        result = check_guide(root, guide)
        broken.extend(result["broken"])
        unsupported.extend(result["unsupported"])
    return {"broken": broken, "unsupported": unsupported}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[2], help="repository checkout")
    parser.add_argument("guides", nargs="*", default=GUIDES, help="guide paths relative to --root")
    args = parser.parse_args(argv)
    result = check(args.root, tuple(args.guides))
    print(json.dumps(result, indent=2, ensure_ascii=False))
    return 1 if result["broken"] or result["unsupported"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
