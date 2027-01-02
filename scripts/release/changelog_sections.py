#!/usr/bin/env python3
"""Compare exact changelog entries across Unreleased and a proposed release section."""

from __future__ import annotations

import argparse
from collections import Counter, defaultdict, deque
from dataclasses import asdict, dataclass
import json
from pathlib import Path
import re
import sys


@dataclass(frozen=True)
class Entry:
    section: str
    line: int
    text: str

    def as_record(self) -> dict[str, object]:
        return asdict(self)


@dataclass(frozen=True)
class Changelog:
    sections: dict[str, tuple[Entry, ...]]


_ATX_HEADING = re.compile(r"^[ \t]{0,3}#{1,6}(?:[ \t]+|$)")
_HEADING = re.compile(r"^[ \t]{0,3}##[ \t]+(.+?)[ \t]*#*[ \t]*$")
_BULLET = re.compile(r"^(?P<indent>[ \t]*)(?:[-+*]|[0-9]+[.)])[ \t]+")
_FENCE = re.compile(r"^[ \t]{0,3}(`{3,}|~{3,})(.*)$")


def parse_changelog(text: str) -> Changelog:
    """Read level-two sections and their list entries, ignoring fenced examples."""
    lines = text.replace("\r\n", "\n").replace("\r", "\n").splitlines()
    sections: dict[str, list[Entry]] = {}
    section: str | None = None
    active: tuple[str, int, int, list[str]] | None = None
    fence_char: str | None = None
    fence_size = 0

    def finish_entry() -> None:
        nonlocal active
        if active is not None:
            name, start, _, parts = active
            sections.setdefault(name, []).append(Entry(name, start, "\n".join(parts).rstrip()))
            active = None

    for number, line in enumerate(lines, 1):
        fence = _FENCE.match(line)
        if fence_char:
            if fence and fence.group(1)[0] == fence_char and len(fence.group(1)) >= fence_size and not fence.group(2).strip():
                fence_char = None
                fence_size = 0
            if active is not None:
                active[3].append(line)
            continue
        if fence:
            fence_char = fence.group(1)[0]
            fence_size = len(fence.group(1))
            if active is not None:
                active[3].append(line)
            continue

        if _ATX_HEADING.match(line):
            finish_entry()
            heading = _HEADING.match(line)
            if heading:
                section = heading.group(1).strip()
                sections.setdefault(section, [])
            continue
        if section is None:
            continue
        bullet = _BULLET.match(line)
        if bullet and (active is None or len(bullet.group("indent")) <= active[2]):
            finish_entry()
            active = (section, number, len(bullet.group("indent")), [line])
        elif active is not None:
            # Blank lines and indented/plain continuation lines belong to the bullet.
            active[3].append(line)
    finish_entry()
    return Changelog({key: tuple(value) for key, value in sections.items()})


def _occurrence_matches(left: tuple[Entry, ...], right: tuple[Entry, ...]) -> tuple[list[tuple[Entry, Entry]], list[Entry], list[Entry]]:
    """Match exact text as a multiset, preserving source order and duplicates."""
    available: dict[str, deque[Entry]] = defaultdict(deque)
    for item in right:
        available[item.text].append(item)
    matched: list[tuple[Entry, Entry]] = []
    unmatched_left: list[Entry] = []
    for item in left:
        if available[item.text]:
            matched.append((item, available[item.text].popleft()))
        else:
            unmatched_left.append(item)
    unmatched_right = [item for queue in available.values() for item in queue]
    unmatched_right.sort(key=lambda item: item.line)
    return matched, unmatched_left, unmatched_right


def compare(previous_text: str, proposed_text: str, target_heading: str) -> dict[str, object]:
    """Compare prior Unreleased entries with proposed target and remaining Unreleased."""
    target = target_heading.removeprefix("## ").strip()
    if not target or "\n" in target or target == "Unreleased":
        raise ValueError("target heading must name a non-Unreleased level-two section")
    previous = parse_changelog(previous_text)
    proposed = parse_changelog(proposed_text)
    if "Unreleased" not in previous.sections:
        raise ValueError("previous changelog is missing ## Unreleased")
    if target not in proposed.sections:
        raise ValueError(f"proposed changelog is missing ## {target}")
    if "Unreleased" not in proposed.sections:
        raise ValueError("proposed changelog is missing ## Unreleased")

    old = previous.sections["Unreleased"]
    moved_pairs, old_not_moved, target_not_prior = _occurrence_matches(old, proposed.sections[target])
    moved_old = {id(a) for a, _ in moved_pairs}
    remaining_old = tuple(entry for entry in old if id(entry) not in moved_old)
    retained_pairs, _, unreleased_not_prior = _occurrence_matches(remaining_old, proposed.sections["Unreleased"])
    retained_old = {id(a) for a, _ in retained_pairs}
    accounted = moved_old | retained_old
    unmatched_previous = [entry for entry in old if id(entry) not in accounted]
    duplicates: list[dict[str, object]] = []
    for name, entries in (("previous:Unreleased", old), (f"proposed:{target}", proposed.sections[target]),
                          ("proposed:Unreleased", proposed.sections["Unreleased"])):
        seen: dict[str, Entry] = {}
        for entry in entries:
            if entry.text in seen:
                duplicates.append({"section": name, "line": entry.line, "duplicate_of_line": seen[entry.text].line,
                                   "text": entry.text})
            else:
                seen[entry.text] = entry

    return {
        "target_section": target,
        "moved": [{"from": a.as_record(), "to": b.as_record()} for a, b in moved_pairs],
        "retained": [{"from": a.as_record(), "to": b.as_record()} for a, b in retained_pairs],
        "unmatched": {
            "previous_unreleased": [entry.as_record() for entry in unmatched_previous],
            "proposed_target": [entry.as_record() for entry in target_not_prior],
            "proposed_unreleased": [entry.as_record() for entry in unreleased_not_prior],
        },
        "duplicated": duplicates,
        "human_reconciliation_required": bool(unmatched_previous or target_not_prior or unreleased_not_prior),
        "matching": "exact entry text only; wording equivalence is not inferred",
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("previous", type=Path, help="previous changelog to compare")
    parser.add_argument("--current", type=Path, default=Path("CHANGELOG.md"), help="proposed changelog (default: CHANGELOG.md)")
    parser.add_argument("--target-heading", required=True, help="synthetic target heading, for example '## 1.2.3'")
    args = parser.parse_args(argv)
    try:
        result = compare(args.previous.read_text(encoding="utf-8"), args.current.read_text(encoding="utf-8"), args.target_heading)
    except (OSError, UnicodeError, ValueError) as exc:
        parser.error(str(exc))
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
