#!/usr/bin/env python3
"""Find local navigation problems in the three T13 guide handoffs.

This is a read-only editorial check. It validates local file and fragment
destinations; it does not assess claim status or fetch network destinations.
"""

from __future__ import annotations

import argparse
from bisect import bisect_right
from dataclasses import dataclass
import json
from pathlib import Path
import re
import sys
from urllib.parse import unquote, urlsplit


GUIDES = (
    "docs/board-user-guide.md",
    "docs/discord-developer-guide.md",
    "docs/godaddy-operations-guide.md",
)
FENCE = re.compile(r"^ {0,3}(`{3,}|~{3,})")
DEFINITION = re.compile(r"^ {0,3}\[([^\]]+)\]:\s*(?:<([^>]*)>|(\S+))")
EXPLICIT_ANCHOR = re.compile(r"<a\b[^>]*?\b(?:id|name)\s*=\s*([\"'])(.*?)\1[^>]*>", re.I)
ATX_HEADING = re.compile(r"^ {0,3}#{1,6}(?:\s+|$)(.*?)\s*#*\s*$")
SETEXT_HEADING = re.compile(r"^ {0,3}(=+|-+)\s*$")
INLINE_LINK = re.compile(r"(?<!!)\[([^\]]+)\]\(\s*(<[^>]*>|[^)\s]+)?(?:\s+[^)]*)?\s*\)")
REFERENCE_LINK = re.compile(r"(?<!!)\[([^\]]+)\]\[([^\]]*)\]")
CODE_SPAN = re.compile(r"(`+).*?\1")
HTML_TAG = re.compile(r"<[^>]*>")
MARKDOWN_EMPHASIS = re.compile(r"[*_~]")


@dataclass(frozen=True, order=True)
class Finding:
    source: str
    line: int
    code: str
    target: str

    def as_dict(self):
        return {"source": self.source, "line": self.line, "code": self.code, "target": self.target}


@dataclass(frozen=True)
class Link:
    line: int
    destination: str


def _reference_key(label: str) -> str:
    return " ".join(label.split()).casefold()


def _slug(text: str) -> str:
    text = CODE_SPAN.sub(lambda match: match.group(0).strip("`"), text)
    text = HTML_TAG.sub("", text)
    text = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", text)
    text = re.sub(r"\[([^\]]+)\]\[[^]]*\]", r"\1", text)
    text = MARKDOWN_EMPHASIS.sub("", text).casefold().strip()
    text = re.sub(r"[^\w\- ]", "", text, flags=re.UNICODE)
    return re.sub(r"\s+", "-", text)


def _markdown_lines(text: str):
    """Yield (line number, visible line) while dropping fenced examples."""
    fence_char = None
    fence_size = 0
    for number, line in enumerate(text.splitlines(), 1):
        match = FENCE.match(line)
        if match:
            fence = match.group(1)
            if fence_char is None:
                fence_char, fence_size = fence[0], len(fence)
            elif fence[0] == fence_char and len(fence) >= fence_size and not line.strip().strip(fence_char):
                fence_char, fence_size = None, 0
            continue
        if fence_char is None:
            yield number, line


def _anchors(text: str):
    """Return anchor locations, including explicit IDs and heading slugs."""
    found = {}
    seen_slugs = set()

    def heading_anchor(base):
        candidate = base
        suffix = 0
        while candidate in seen_slugs:
            suffix += 1
            candidate = f"{base}-{suffix}"
        seen_slugs.add(candidate)
        return candidate

    previous_line = None
    previous_text = None
    for number, line in _markdown_lines(text):
        for match in EXPLICIT_ANCHOR.finditer(line):
            anchor = unquote(match.group(2))
            found.setdefault(anchor, []).append(number)
        heading = ATX_HEADING.match(line)
        if heading:
            base = _slug(heading.group(1))
            if base:
                anchor = heading_anchor(base)
                locations = found.setdefault(anchor, [])
                # GitHub-style explicit anchors commonly sit immediately
                # before their heading; treat that pair as one destination.
                if not (len(locations) == 1 and locations[0] == number - 1):
                    locations.append(number)
            previous_line = None
            previous_text = None
        elif line.strip() and previous_line is not None and SETEXT_HEADING.match(line):
            base = _slug(previous_text)
            if base:
                anchor = heading_anchor(base)
                locations = found.setdefault(anchor, [])
                if not (len(locations) == 1 and locations[0] == previous_line - 1):
                    locations.append(previous_line)
            previous_line = None
            previous_text = None
        else:
            previous_line = number if line.strip() else None
            previous_text = line.strip() if line.strip() else None
    return found


def _links(text: str):
    lines = list(_markdown_lines(text))
    definitions = {}
    definition_lines = set()
    for number, line in lines:
        match = DEFINITION.match(line)
        if match:
            destination = match.group(2) if match.group(2) is not None else match.group(3)
            key = _reference_key(match.group(1))
            definitions.setdefault(key, destination)
            definition_lines.add(number)

    visible_lines = ["" if number in definition_lines else line for number, line in lines]
    visible = "\n".join(visible_lines)
    visible = CODE_SPAN.sub("", visible)
    line_starts = [0]
    line_starts.extend(index + 1 for index, char in enumerate(visible) if char == "\n")
    links = []

    def source_line(offset):
        return lines[bisect_right(line_starts, offset) - 1][0]

    for match in INLINE_LINK.finditer(visible):
        destination = (match.group(2) or "").strip()
        if destination.startswith("<") and destination.endswith(">"):
            destination = destination[1:-1]
        if destination:
            links.append(Link(source_line(match.start()), destination))
    for match in REFERENCE_LINK.finditer(visible):
        key = _reference_key(match.group(2) or match.group(1))
        if key in definitions:
            links.append(Link(source_line(match.start()), definitions[key]))
        else:
            links.append(Link(source_line(match.start()), "reference:" + key))
    return links


def check_guides(root: Path, guide_paths=GUIDES):
    """Return a stable list of editorial findings for local guide links."""
    root = Path(root).resolve()
    findings = []
    anchor_cache = {}
    text_cache = {}

    def read_document(path):
        if path not in text_cache:
            try:
                text_cache[path] = path.read_text(encoding="utf-8")
            except (OSError, UnicodeError):
                text_cache[path] = None
        return text_cache[path]

    for guide in guide_paths:
        guide_path = Path(guide)
        source_path = (root / guide_path).resolve()
        try:
            source_name = source_path.relative_to(root).as_posix()
        except ValueError:
            findings.append(Finding(str(guide), 1, "outside-checkout", str(guide)))
            continue
        source_text = read_document(source_path)
        if source_text is None:
            findings.append(Finding(source_name, 1, "missing-target", source_name))
            continue
        for link in _links(source_text):
            if link.destination.startswith("reference:"):
                findings.append(Finding(source_name, link.line, "unresolved-reference", link.destination[10:]))
                continue

            parsed = urlsplit(link.destination)
            if parsed.scheme or parsed.netloc:
                continue
            raw_path = unquote(parsed.path)
            if raw_path.startswith("/"):
                target_path = (root / raw_path.lstrip("/")).resolve()
            else:
                target_path = (source_path.parent / raw_path).resolve() if raw_path else source_path
            try:
                target_name = target_path.relative_to(root).as_posix()
            except ValueError:
                findings.append(Finding(source_name, link.line, "outside-checkout", link.destination))
                continue
            if not target_path.is_file():
                findings.append(Finding(source_name, link.line, "missing-target", link.destination))
                continue
            fragment = unquote(parsed.fragment)
            if not fragment:
                continue
            target_text = read_document(target_path)
            if target_text is None:
                findings.append(Finding(source_name, link.line, "missing-target", link.destination))
                continue
            if target_path not in anchor_cache:
                anchor_cache[target_path] = _anchors(target_text)
            locations = anchor_cache[target_path].get(fragment, [])
            if not locations:
                findings.append(Finding(source_name, link.line, "moved-heading", link.destination))
            elif len(locations) > 1:
                findings.append(Finding(source_name, link.line, "ambiguous-anchor", link.destination))

    return sorted(set(findings))


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[2])
    args = parser.parse_args(argv)
    findings = check_guides(args.root)
    print(json.dumps([finding.as_dict() for finding in findings], ensure_ascii=False, indent=2))
    return 1 if findings else 0


if __name__ == "__main__":
    sys.exit(main())
