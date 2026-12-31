#!/usr/bin/env python3
"""Check local links in candidate notes against a supplied staged inventory."""

import argparse
from html import unescape
import json
from pathlib import PurePosixPath
import re
import sys
from urllib.parse import unquote

MAX_NOTES = 256 * 1024
MAX_FILES = 4096
MAX_FINDINGS = 4096
PATH_PART = re.compile(r"[^/\\\x00-\x1f]+\Z")
SCHEME = re.compile(r"^[A-Za-z][A-Za-z0-9+.-]*:")


def _unescape(value):
    value = unescape(value.strip())
    value = re.sub(r"\\([\\`*_{}\[\]()#+.!<>|~-])", r"\1", value)
    return value[1:-1] if value.startswith("<") and value.endswith(">") else value


def _path_ok(path):
    return (type(path) is str and 0 < len(path) <= 1024 and not path.startswith("/")
            and all(part not in ("", ".", "..") and PATH_PART.fullmatch(part)
                    for part in path.split("/")))


def _mask_fences(text):
    result = []
    fence = None
    for line in text.splitlines(keepends=True):
        m = re.match(r" {0,3}(`{3,}|~{3,})", line)
        if fence is None and m:
            fence = (m.group(1)[0], len(m.group(1)))
            result.append("\n" if line.endswith("\n") else "")
        elif fence is not None:
            if m and m.group(1)[0] == fence[0] and len(m.group(1)) >= fence[1]:
                fence = None
            result.append("\n" if line.endswith("\n") else "")
        else:
            result.append(line)
    return "".join(result)


def _escaped(text, pos):
    count = 0
    pos -= 1
    while pos >= 0 and text[pos] == "\\":
        count += 1
        pos -= 1
    return count % 2 == 1


def _bracket_end(text, start):
    depth = 0
    for pos in range(start, len(text)):
        if _escaped(text, pos):
            continue
        if text[pos] == "[":
            depth += 1
        elif text[pos] == "]":
            depth -= 1
            if not depth:
                return pos
    return None


def _destination(text, start):
    pos = start
    while pos < len(text) and text[pos].isspace():
        pos += 1
    if pos >= len(text):
        return None
    if text[pos] == "<":
        end = pos + 1
        while end < len(text):
            if text[end] == ">" and not _escaped(text, end):
                return text[pos + 1:end]
            end += 1
        return None
    begin = pos
    depth = 0
    while pos < len(text):
        char = text[pos]
        if _escaped(text, pos):
            pos += 1
            continue
        if char == "(":
            depth += 1
        elif char == ")":
            if depth == 0:
                break
            depth -= 1
        elif char.isspace() and depth == 0:
            break
        pos += 1
    return text[begin:pos] or None


def _scan(text):
    source = _mask_fences(text)
    definitions = {}
    refs = []
    offsets = [0]
    for m in re.finditer("\n", source):
        offsets.append(m.end())
    for number, line in enumerate(source.splitlines(), 1):
        m = re.match(r" {0,3}\[([^\]]+)\]:\s*(?:<([^>]+)>|(\S+))", line)
        if not m:
            continue
        key = re.sub(r"\s+", " ", m.group(1).strip()).casefold()
        if key in definitions:
            refs.append((number, "", "duplicate-reference-definition"))
        else:
            definitions[key] = m.group(2) or m.group(3)

    pos = 0
    while pos < len(source):
        if source[pos] != "[" or _escaped(source, pos):
            pos += 1
            continue
        close = _bracket_end(source, pos)
        if close is None:
            pos += 1
            continue
        cursor = close + 1
        line = source.count("\n", 0, pos) + 1
        if cursor < len(source) and source[cursor] == "(" and not _escaped(source, cursor):
            dest = _destination(source, cursor + 1)
            if dest is not None:
                refs.append((line, _unescape(dest), None))
                pos = cursor + 1
                continue
        elif cursor < len(source) and source[cursor] == "[" and not _escaped(source, cursor):
            end = _bracket_end(source, cursor)
            if end is not None:
                key = source[cursor + 1:end] or source[pos + 1:close]
                key = re.sub(r"\s+", " ", key.strip()).casefold()
                if key in definitions:
                    refs.append((line, _unescape(definitions[key]), None))
                pos = end + 1
                continue
        pos = close + 1
    return refs


def _slug(text):
    text = re.sub(r"[`*_~]", "", text).strip().casefold()
    text = re.sub(r"[^\w\- ]", "", text)
    return re.sub(r"\s+", "-", text).strip("-")


def _fragments(notes):
    found = set()
    for line in _mask_fences(notes).splitlines():
        m = re.match(r"^ {0,3}#{1,6}\s+(.+?)\s*#*\s*$", line)
        if m:
            found.add(_slug(m.group(1)))
    return found


def _resolve(notes_path, destination):
    decoded = unquote(destination)
    path, mark, fragment = decoded.partition("#")
    path = path.partition("?")[0]
    if not path:
        return notes_path, fragment if mark else None, False, False
    if path.startswith("//") or SCHEME.match(path):
        return None, None, False, True
    stack = list(PurePosixPath(notes_path).parent.parts)
    escaped = False
    for part in path.split("/"):
        if part in ("", "."):
            continue
        if part == "..":
            if stack:
                stack.pop()
            else:
                escaped = True
        else:
            stack.append(part)
    return "/".join(stack), fragment if mark else None, escaped, False


def check_notes(notes, staged_files, notes_path="notes.md"):
    """Return safe line/category findings; arbitrary destinations are never emitted."""
    if (type(notes) is not str or len(notes.encode("utf-8", "replace")) > MAX_NOTES
            or type(staged_files) not in (list, tuple, set) or len(staged_files) > MAX_FILES
            or not _path_ok(notes_path)):
        return {"outcome": "INVALID_INPUT", "findings": [{"line": 1, "category": "invalid-input"}]}
    files = set()
    for path in staged_files:
        if not _path_ok(path):
            return {"outcome": "INVALID_INPUT", "findings": [{"line": 1, "category": "invalid-input"}]}
        files.add(path)
    found_fragments = _fragments(notes)
    findings = []
    for line, dest, special in _scan(notes):
        if special:
            findings.append({"line": line, "category": special})
            continue
        target, fragment, escaped, external = _resolve(notes_path, dest)
        if external:
            findings.append({"line": line, "category": "external-manual-review"})
            continue
        if target not in files:
            if any(item.casefold() == target.casefold() for item in files):
                findings.append({"line": line, "category": "case-mismatch"})
            elif escaped:
                findings.append({"line": line, "category": "checkout-only"})
            else:
                findings.append({"line": line, "category": "missing-packaged-file"})
            continue
        if escaped:
            findings.append({"line": line, "category": "checkout-only"})
            continue
        if fragment and target == notes_path and unquote(fragment).casefold() not in found_fragments:
            findings.append({"line": line, "category": "missing-fragment"})
    findings.sort(key=lambda item: (item["line"], item["category"]))
    if len(findings) > MAX_FINDINGS:
        findings = findings[:MAX_FINDINGS] + [{"line": 1, "category": "too-many-findings"}]
    return {"outcome": "REVIEW" if findings else "OK", "findings": findings}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--notes", required=True)
    parser.add_argument("--inventory", required=True, help="JSON array of staged paths")
    parser.add_argument("--notes-path", default="notes.md")
    args = parser.parse_args(argv)
    try:
        with open(args.notes, "rb") as handle:
            raw_notes = handle.read(MAX_NOTES + 1)
        with open(args.inventory, "rb") as handle:
            raw_files = handle.read(1024 * 1024 + 1)
        if len(raw_notes) > MAX_NOTES or len(raw_files) > 1024 * 1024:
            raise ValueError
        files = json.loads(raw_files.decode("utf-8"))
        if type(files) is not list:
            raise ValueError
        report = check_notes(raw_notes.decode("utf-8"), files, args.notes_path)
    except (OSError, UnicodeError, ValueError, json.JSONDecodeError, RecursionError):
        report = {"outcome": "INVALID_INPUT", "findings": [{"line": 1, "category": "invalid-input"}]}
    print(json.dumps(report, sort_keys=True, separators=(",", ":")))
    return 0 if report["outcome"] == "OK" else 1 if report["outcome"] == "REVIEW" else 2


if __name__ == "__main__":
    sys.exit(main())
