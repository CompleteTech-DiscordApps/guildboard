#!/usr/bin/env python3
"""Run selected verification suites under an explicit ASCII locale."""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import subprocess
import sys


DEFAULT_SUITES = (
    "test_t12_matrix_reachability.py",
    "test_t12_workstream_docs.py",
)
PROBE = (
    "import json, locale, sys; "
    "print(json.dumps({'encoding': locale.getpreferredencoding(False), "
    "'utf8_mode': sys.flags.utf8_mode}))"
)


class LocaleNotEffective(RuntimeError):
    """The child did not run with the requested locale semantics."""


def child_environment(requested_locale: str) -> dict[str, str]:
    env = os.environ.copy()
    env.update({
        "LC_ALL": requested_locale,
        "LANG": requested_locale,
        "PYTHONCOERCECLOCALE": "0",
        "PYTHONUTF8": "0",
        "PYTHONWARNDEFAULTENCODING": "1",
        "PYTHONDONTWRITEBYTECODE": "1",
    })
    return env


def probe_locale(root: Path, requested_locale: str) -> dict[str, object]:
    result = subprocess.run(
        [sys.executable, "-B", "-c", PROBE], cwd=root,
        env=child_environment(requested_locale), capture_output=True,
        text=True, encoding="utf-8", errors="replace", timeout=10,
    )
    if result.returncode:
        raise LocaleNotEffective(
            f"locale probe failed for {requested_locale}: {result.stderr.strip()}"
        )
    try:
        details = json.loads(result.stdout)
    except (json.JSONDecodeError, TypeError) as error:
        raise LocaleNotEffective("locale probe returned invalid output") from error
    encoding = "".join(character for character in str(details.get("encoding", "")).lower()
                       if character.isalnum())
    if encoding not in {"ascii", "usascii", "ansix341968"} or details.get("utf8_mode") != 0:
        raise LocaleNotEffective(
            f"requested locale {requested_locale!r} was ineffective: "
            f"encoding={details.get('encoding')!r}, utf8_mode={details.get('utf8_mode')!r}"
        )
    return details


def run_suite(root: Path, pattern: str, requested_locale: str) -> int:
    command = [
        sys.executable, "-B", "-X", "warn_default_encoding",
        "-W", "error::EncodingWarning", "-m", "unittest", "discover",
        "-s", "tests/verification", "-p", pattern, "-v",
    ]
    print(f"Running {pattern} (locale={requested_locale})", flush=True)
    try:
        result = subprocess.run(
            command, cwd=root, env=child_environment(requested_locale),
            check=False,
        )
    except OSError as error:
        print(f"could not start {pattern}: {error}", file=sys.stderr)
        return 1
    if result.returncode:
        return result.returncode
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[2])
    parser.add_argument("--locale", default="C", help="locale name; C is intentionally ASCII")
    parser.add_argument("--suite", action="append", dest="suites",
                        help="test filename pattern (may be repeated; defaults to focused T12 checks)")
    args = parser.parse_args(argv)
    root = args.root.resolve()
    if not root.is_dir():
        print(f"repository root is missing: {root}", file=sys.stderr)
        return 2
    suites = args.suites if args.suites is not None else list(DEFAULT_SUITES)
    if not suites:
        print("no suites requested", file=sys.stderr)
        return 2
    try:
        details = probe_locale(root, args.locale)
    except (LocaleNotEffective, subprocess.TimeoutExpired) as error:
        print(f"locale experiment ineffective: {error}", file=sys.stderr)
        return 2
    print(f"Locale verified: {details['encoding']} (UTF-8 mode {details['utf8_mode']})")
    for pattern in suites:
        if not pattern or Path(pattern).name != pattern or not pattern.endswith(".py"):
            print(f"invalid suite pattern: {pattern!r}", file=sys.stderr)
            return 2
        suite_dir = root / "tests" / "verification"
        if not suite_dir.is_dir() or not any(suite_dir.glob(pattern)):
            print(f"required suite pattern matched no files: {pattern}", file=sys.stderr)
            return 2
        code = run_suite(root, pattern, args.locale)
        if code:
            return code
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
