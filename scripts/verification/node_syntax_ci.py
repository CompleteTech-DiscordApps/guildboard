#!/usr/bin/env python3
"""Parse-check first-party JavaScript files without executing them."""

from __future__ import annotations

import argparse
import os
from pathlib import Path
import shutil
import subprocess
import sys
from collections.abc import Callable


SOURCE_SUFFIXES = frozenset({".js", ".mjs", ".cjs"})
# JSX and TSX are intentionally omitted because they require transformation.
EXCLUDED_DIRS = frozenset(
    {
        ".git",
        ".github",
        "node_modules",
        "vendor",
        "dist",
        "build",
        "coverage",
        "generated",
        "__generated__",
    }
)


def source_files(root: Path) -> list[Path]:
    """Return sorted regular source files, without traversing symlink dirs."""
    found: list[Path] = []
    for current, dirs, names in os.walk(root, followlinks=False):
        dirs[:] = sorted(
            name
            for name in dirs
            if name not in EXCLUDED_DIRS
            and not (Path(current) / name).is_symlink()
        )
        for name in sorted(names):
            path = Path(current) / name
            if path.suffix.lower() not in SOURCE_SUFFIXES:
                continue
            if path.is_symlink() or not path.is_file():
                continue
            found.append(path)
    return sorted(found, key=lambda path: path.relative_to(root).as_posix())


def nearest_package_context(path: Path, root: Path) -> Path:
    """Find the closest package.json parent used as the Node working context."""
    current = path.parent
    root = root.resolve()
    while True:
        if (current / "package.json").is_file():
            return current
        if current == root or root not in current.parents:
            return root
        current = current.parent


def check_sources(
    root: Path,
    node: str,
    runner: Callable[..., subprocess.CompletedProcess[str]] = subprocess.run,
) -> tuple[int, list[tuple[Path, str]]]:
    """Run Node's non-executing syntax check for every selected source."""
    files = source_files(root)
    failures: list[tuple[Path, str]] = []
    for path in files:
        try:
            result = runner(
                [node, "--check", str(path)],
                cwd=nearest_package_context(path, root),
                capture_output=True,
                text=True,
                check=False,
            )
        except OSError as exc:
            failures.append((path, f"could not start Node: {exc}"))
            continue
        if result.returncode:
            diagnostic = "\n".join(
                text.rstrip()
                for text in (result.stdout, result.stderr)
                if text and text.strip()
            )
            failures.append((path, diagnostic or f"Node exited {result.returncode} without diagnostics"))
    return len(files), failures


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, help="repository root (defaults to this script's repository)")
    parser.add_argument("--node", help="Node executable (defaults to PATH lookup)")
    args = parser.parse_args(argv)

    root = (args.root or Path(__file__).resolve().parents[2]).resolve()
    node = args.node or shutil.which("node")
    if not node:
        print("node syntax check: Node executable not found", file=sys.stderr)
        return 2

    count, failures = check_sources(root, node)
    if not count:
        print(f"node syntax check: no JavaScript source files found under {root}", file=sys.stderr)
        return 1
    for path, diagnostic in failures:
        print(f"FAIL {path.relative_to(root).as_posix()}", file=sys.stderr)
        print(diagnostic, file=sys.stderr)
    if failures:
        print(f"node syntax check: {len(failures)} of {count} files failed", file=sys.stderr)
        return 1
    print(f"node syntax check: {count} files parsed successfully")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
