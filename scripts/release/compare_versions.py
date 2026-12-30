#!/usr/bin/env python3
"""Compare release candidate versions without changing staged or published state."""

import argparse
from dataclasses import dataclass
import re
import sys

if __package__:
    from scripts.release.stage_candidate import version_ok
else:
    from stage_candidate import version_ok


@dataclass(frozen=True)
class Version:
    text: str
    core: tuple[int, int, int]
    prerelease: tuple[int | str, ...] | None


def parse_version(text: str) -> Version:
    if not version_ok(text):
        raise ValueError

    without_build = text.split("+", 1)[0]
    core_text, separator, prerelease_text = without_build.partition("-")
    core = tuple(int(part) for part in core_text.split("."))
    prerelease = None
    if separator:
        prerelease = tuple(
            int(part) if re.fullmatch(r"[0-9]+", part) else part
            for part in prerelease_text.split(".")
        )
    return Version(text, core, prerelease)


def compare_precedence(left: Version, right: Version) -> int:
    if left.core != right.core:
        return (left.core > right.core) - (left.core < right.core)
    if left.prerelease is None:
        return 0 if right.prerelease is None else 1
    if right.prerelease is None:
        return -1
    for left_part, right_part in zip(left.prerelease, right.prerelease):
        if left_part == right_part:
            continue
        if isinstance(left_part, int) and isinstance(right_part, str):
            return -1
        if isinstance(left_part, str) and isinstance(right_part, int):
            return 1
        return (left_part > right_part) - (left_part < right_part)
    return (len(left.prerelease) > len(right.prerelease)) - (
        len(left.prerelease) < len(right.prerelease)
    )


def classify(current_text: str, candidate_text: str) -> str:
    current = parse_version(current_text)
    candidate = parse_version(candidate_text)
    if current_text == candidate_text:
        return "identical version string"
    precedence = compare_precedence(current, candidate)
    if precedence == 0:
        return "different strings of equal precedence"
    if precedence > 0:
        return "lower version"
    return "genuine increase"


class SafeArgumentParser(argparse.ArgumentParser):
    def error(self, message):
        del message
        self.exit(2, f"{self.prog}: invalid version input; use --help for usage\n")


def main(argv=None) -> int:
    parser = SafeArgumentParser(
        description=(
            "Compare candidate version precedence for correction and republication. "
            "Equal precedence cannot justify changed bytes. An exact retry still "
            "requires the staging identity checks."
        )
    )
    parser.add_argument("current", help="currently published or staged version")
    parser.add_argument("candidate", help="proposed candidate version")
    args = parser.parse_args(argv)
    try:
        result = classify(args.current, args.candidate)
    except ValueError:
        parser.error("invalid version")
    print(result)
    return 0


if __name__ == "__main__":
    sys.exit(main())
