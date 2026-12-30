#!/usr/bin/env python3
"""Verify an Activity shell and its local transitive CSS assets against build output."""

from __future__ import annotations

import argparse
import hashlib
import html.parser
import json
import posixpath
import re
import sys
from pathlib import Path
from urllib.parse import unquote, urlsplit

CSS_HEX_ESCAPE = re.compile(r"[0-9a-fA-F]{1,6}")


class AssetError(ValueError):
    pass


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def css_unescape(value: str) -> str:
    out: list[str] = []
    i = 0
    while i < len(value):
        if value[i] != "\\":
            out.append(value[i])
            i += 1
            continue
        i += 1
        if i == len(value):
            raise AssetError("unsupported CSS syntax: trailing escape")
        if value[i] in "\r\n\f":
            if value[i] == "\r" and i + 1 < len(value) and value[i + 1] == "\n":
                i += 1
            i += 1
            continue
        match = CSS_HEX_ESCAPE.match(value, i)
        if match:
            point = int(match.group(), 16)
            out.append("\ufffd" if point == 0 or point > 0x10FFFF else chr(point))
            i += len(match.group())
            if i < len(value) and value[i].isspace():
                i += 1
        else:
            out.append(value[i])
            i += 1
    return "".join(out)


def css_escape_end(text: str, at: int) -> int:
    """Return the position after a CSS escape beginning at a backslash."""
    at += 1
    if at >= len(text):
        return at
    if text[at] in "0123456789abcdefABCDEF":
        start = at
        while at < len(text) and at - start < 6 and text[at] in "0123456789abcdefABCDEF":
            at += 1
        if at < len(text) and text[at] in " \t\r\n\f":
            if text[at] == "\r" and at + 1 < len(text) and text[at + 1] == "\n":
                at += 1
            at += 1
        return at
    return at + 1


def css_references(text: str, source: str) -> list[tuple[str, str]]:
    """Return (kind, URL) references, rejecting malformed or unsupported tokens."""
    refs: list[tuple[str, str]] = []
    i = 0
    import_pattern = re.compile(r"@([a-zA-Z-]+)")
    url_pattern = re.compile(r"url\s*\(", re.I)

    def skip_space_comments(at: int) -> int:
        while at < len(text):
            if text[at].isspace():
                at += 1
            elif text.startswith("/*", at):
                end = text.find("*/", at + 2)
                if end < 0:
                    raise AssetError(f"{source}: unsupported CSS syntax: unterminated comment")
                at = end + 2
            else:
                break
        return at

    def quoted(at: int) -> tuple[str, int]:
        quote = text[at]
        at += 1
        start = at
        buf: list[str] = []
        while at < len(text):
            char = text[at]
            if char == quote:
                buf.append(text[start:at])
                return css_unescape("".join(buf)), at + 1
            if char == "\\":
                end = css_escape_end(text, at)
                if end <= at + 1:
                    break
                at = end
            else:
                at += 1
        raise AssetError(f"{source}: unsupported CSS syntax: unterminated string")

    def url_function(at: int) -> tuple[str, int]:
        at = skip_space_comments(at)
        if at < len(text) and text[at] in "\"'":
            value, at = quoted(at)
            at = skip_space_comments(at)
            if at >= len(text) or text[at] != ")":
                raise AssetError(f"{source}: unsupported CSS syntax in url()")
            return value, at + 1
        buf: list[str] = []
        while at < len(text):
            char = text[at]
            if char == ")":
                return css_unescape("".join(buf).strip()), at + 1
            if char in "\"'(":
                raise AssetError(f"{source}: unsupported CSS syntax in unquoted url()")
            if char.isspace():
                end = at
                while end < len(text) and text[end].isspace():
                    end += 1
                if end < len(text) and text[end] != ")":
                    raise AssetError(f"{source}: unsupported CSS syntax in unquoted url()")
                return css_unescape("".join(buf).strip()), end + (end < len(text))
            if char == "\\":
                end = css_escape_end(text, at)
                buf.append(text[at:end])
                at = end
            else:
                buf.append(char)
                at += 1
        raise AssetError(f"{source}: unsupported CSS syntax: unterminated url()")

    while i < len(text):
        if text.startswith("/*", i):
            i = skip_space_comments(i)
            continue
        if text[i] in "\"'":
            _, i = quoted(i)
            continue
        if text[i] == "@":
            name = import_pattern.match(text, i)
            if name and name.group(1).lower() == "import":
                i += len(name.group())
                i = skip_space_comments(i)
                if i < len(text) and text[i] in "\"'":
                    value, i = quoted(i)
                elif (opening := url_pattern.match(text, i)):
                    value, i = url_function(opening.end())
                else:
                    raise AssetError(f"{source}: unsupported CSS @import syntax")
                refs.append(("import", value))
                continue
        if text[i] == "\\":
            raise AssetError(f"{source}: unsupported CSS syntax: escaped identifier")
        name = url_pattern.match(text, i)
        if name and (i == 0 or not (text[i - 1].isalnum() or text[i - 1] in "_-")):
            value, i = url_function(name.end())
            refs.append(("url", value))
            continue
        i += 1
    return refs


def local_target(url: str, source: str, bundle_id: str) -> str | None:
    parts = urlsplit(url)
    if parts.scheme.lower() == "data":
        return None
    if parts.scheme or parts.netloc:
        raise AssetError(f"{source}: unsupported external asset URL: {url}")
    if url.startswith("//"):
        raise AssetError(f"{source}: unsupported protocol-relative asset URL: {url}")
    if not parts.path:
        return None
    path = unquote(parts.path)
    prefix = f"/activity-assets/{bundle_id}/"
    if path.startswith("/activity-assets/"):
        if not path.startswith(prefix):
            raise AssetError(f"{source}: mixed or invalid bundle ID in URL: {url}")
        relative = path[len(prefix):]
    elif path.startswith("/"):
        raise AssetError(f"{source}: local URL escaped bundle namespace: {url}")
    else:
        relative = posixpath.join(posixpath.dirname(source), path)
    normalized = posixpath.normpath(relative)
    if normalized in ("", ".") or normalized == ".." or normalized.startswith("../"):
        raise AssetError(f"{source}: asset path escapes bundle namespace: {url}")
    return normalized


class ShellLinks(html.parser.HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.references: list[tuple[str, str]] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        values = dict(attrs)
        rel = (values.get("rel") or "").lower().split()
        refs = []
        if values.get("src") and tag in {"script", "img", "source", "audio", "video", "track", "input", "embed", "iframe"}:
            refs.append(values["src"])
        asset_link_rels = {"stylesheet", "preload", "modulepreload", "icon", "mask-icon", "apple-touch-icon", "manifest", "prefetch"}
        if tag == "link" and values.get("href") and asset_link_rels.intersection(rel):
            refs.append(values["href"])
        for value in refs:
            if value:
                self.references.append(("stylesheet" if tag == "link" and "stylesheet" in rel else "shell", value))


def check(entry: Path, manifest_path: Path, output_root: Path) -> int:
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    outputs = manifest.get("outputs") if type(manifest) is dict else None
    if type(outputs) is not dict or not outputs:
        raise AssetError("build manifest has no output hash map")
    entry_rel = entry.relative_to(output_root.parent.parent).as_posix()
    if entry_rel not in outputs:
        raise AssetError(f"shell is absent from build manifest: {entry_rel}")
    if digest(entry.read_bytes()) != outputs[entry_rel]:
        raise AssetError("Activity shell bytes differ from completed manifest")
    shell = entry.read_text(encoding="utf-8")
    links = ShellLinks()
    links.feed(shell)
    shell_refs = links.references
    if not shell_refs:
        raise AssetError("Activity shell has no versioned bundle references")
    ids: set[str] = set()
    for _, url in shell_refs:
        match = re.match(r"^/activity-assets/([0-9a-f]{64})/", url)
        if not match:
            raise AssetError(f"shell has asset URL outside the required bundle namespace: {url}")
        ids.add(match.group(1))
    if len(ids) != 1:
        raise AssetError("shell references mixed bundle IDs")
    bundle_id = next(iter(ids))
    assets: dict[str, str] = {}
    for path, expected in outputs.items():
        prefix = "engineering-build/activity/"
        if isinstance(path, str) and path.startswith(prefix) and path != prefix + "index.html":
            if not isinstance(expected, str) or not re.fullmatch(r"[0-9a-f]{64}", expected):
                raise AssetError(f"build manifest has an invalid asset hash: {path}")
            assets[path[len(prefix):]] = expected
    canonical = json.dumps(dict(sorted(assets.items())), separators=(",", ":"), ensure_ascii=False).encode() + b"\n"
    if digest(canonical) != bundle_id:
        raise AssetError("shell bundle ID does not match the canonical Activity asset manifest")

    visited: set[str] = set()
    active: set[str] = set()
    css_done: set[str] = set()
    count = 0
    max_files = 512
    max_bytes = 32 * 1024 * 1024
    total_bytes = 0

    def verify(relative: str, stack: tuple[str, ...] = ()) -> bytes:
        nonlocal count, total_bytes
        relative = posixpath.normpath(relative)
        if relative in stack:
            chain = " -> ".join((*stack, relative))
            raise AssetError(f"CSS import cycle: {chain}")
        if relative not in assets:
            raise AssetError(f"asset is absent from completed manifest: {relative}")
        path = output_root / relative
        try:
            resolved = path.resolve(strict=True)
            parents = path.parents
            has_linked_parent = any(parent.is_symlink() for parent in parents if parent != output_root.parent.parent)
            if (
                not resolved.is_relative_to(output_root.resolve(strict=True))
                or not path.is_file()
                or path.is_symlink()
                or has_linked_parent
            ):
                raise AssetError(f"asset is not a regular in-bundle file: {relative}")
            data = path.read_bytes()
        except OSError as exc:
            raise AssetError(f"cannot read manifested asset {relative}: {exc}") from exc
        if digest(data) != assets[relative]:
            raise AssetError(f"asset bytes differ from completed manifest: {relative}")
        if relative not in visited:
            count += 1
            total_bytes += len(data)
            if count > max_files or total_bytes > max_bytes:
                raise AssetError("transitive asset traversal exceeds its file or byte bound")
            visited.add(relative)
        return data

    def walk_css(relative: str, stack: tuple[str, ...] = ()) -> None:
        if relative in active:
            chain = " -> ".join((*stack, relative))
            raise AssetError(f"CSS import cycle: {chain}")
        if relative in css_done:
            return
        data = verify(relative, stack)
        active.add(relative)
        try:
            try:
                text = data.decode("utf-8")
            except UnicodeDecodeError as exc:
                raise AssetError(f"stylesheet is not UTF-8: {relative}") from exc
            for kind, url in css_references(text, relative):
                target = local_target(url, relative, bundle_id)
                if target is None:
                    continue
                if kind == "import":
                    if not target.lower().endswith(".css"):
                        raise AssetError(f"{relative}: @import does not resolve to CSS: {url}")
                    walk_css(target, (*stack, relative))
                else:
                    verify(target, (*stack, relative))
        finally:
            active.remove(relative)
        css_done.add(relative)

    for kind, url in shell_refs:
        target = local_target(url, "index.html", bundle_id)
        if target is None:
            raise AssetError("inline data is not a shell entry asset")
        verify(target)
        if kind == "stylesheet":
            if not target.lower().endswith(".css"):
                raise AssetError(f"stylesheet link does not name CSS: {url}")
            walk_css(target)
    print(f"Activity assets verified: {count} transitive files under bundle {bundle_id}")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--entry", type=Path, default=Path("engineering-build/activity/index.html"))
    parser.add_argument("--manifest", type=Path, default=Path("engineering-build/manifest.json"))
    parser.add_argument("--output-root", type=Path, default=Path("engineering-build/activity"))
    args = parser.parse_args(argv)
    try:
        return check(args.entry, args.manifest, args.output_root)
    except (AssetError, OSError, ValueError, json.JSONDecodeError) as exc:
        print(f"Activity asset verification failed: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
