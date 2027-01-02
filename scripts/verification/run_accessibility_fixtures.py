#!/usr/bin/env python3
"""Run the seven offline T7 suites. Manual AT and Discord checks remain pending."""

import argparse
import math
from pathlib import Path
import subprocess
import sys


ROOT = Path(__file__).resolve().parents[2]
SUITES = (
    "tests/research/test_t7_shell_semantics.py",
    "tests/research/test_t7_shell_contrast.py",
    "tests/research/test_t7_outline_structure.py",
    "tests/research/test_t7_outline_contrast.py",
    "tests/research/test_t7_text_spacing.py",
    "tests/verification/test_t7_input_equivalence.py",
    "tests/verification/test_t7_focus_coverage.py",
)

# Import and run one exact file under the same deadline. Reserve stdout for
# unittest's counts so a test's own output or an early exit cannot imply success.
_CHILD = """
from contextlib import redirect_stdout
from importlib.util import module_from_spec, spec_from_file_location
from pathlib import Path
import sys
import unittest

path = Path(sys.argv[1])
sys.path.insert(0, str(Path.cwd()))
with redirect_stdout(sys.stderr):
    try:
        spec = spec_from_file_location(path.stem, path)
        module = module_from_spec(spec)
        sys.modules[spec.name] = module
        spec.loader.exec_module(module)
        suite = unittest.defaultTestLoader.loadTestsFromModule(module)
        result = unittest.TextTestRunner().run(suite)
    except unittest.SkipTest as reason:
        print(reason, file=sys.stderr)
        counts = (0, 1)
    else:
        if not result.wasSuccessful() or result.expectedFailures:
            raise SystemExit(1)
        counts = (result.testsRun, len(result.skipped))
print(*counts)
"""


def run_suite(root: Path, name: str, timeout: float) -> tuple[str, str]:
    path = root / name
    if not path.is_file():
        return "MISSING", "suite file not found"
    if path.resolve() != path:
        return "FAILED", "redirected suite path"
    try:
        child = subprocess.run(
            [sys.executable, "-I", "-B", "-c", _CHILD, str(path)],
            cwd=root, stdout=subprocess.PIPE, timeout=timeout, check=False,
        )
    except subprocess.TimeoutExpired:
        return "TIMEOUT", f"exceeded {timeout:g}s"
    except OSError as error:
        return "FAILED", str(error.strerror)

    fields = child.stdout.split()
    if child.returncode:
        return "FAILED", f"exit {child.returncode}"
    if len(fields) != 2 or not all(field.isdigit() for field in fields):
        return "FAILED", "missing or invalid test result"
    ran, skipped = map(int, fields)
    if skipped:
        return "SKIPPED", f"{skipped} skipped"
    if not ran:
        return "EMPTY", "0 tests"
    return "PASS", f"{ran} test{'s' if ran != 1 else ''}"


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=ROOT, help="checkout containing the T7 suites")
    parser.add_argument("--timeout", type=float, default=30, help="seconds per suite (default 30)")
    args = parser.parse_args(argv)
    if not math.isfinite(args.timeout) or not 0 < args.timeout <= 300:
        parser.error("--timeout must be positive, finite and at most 300 seconds")
    root = args.root.resolve()
    if not root.is_dir():
        parser.error("--root must be a directory")

    failed = False
    for name in SUITES:
        status, detail = run_suite(root, name, args.timeout)
        print(f"{status} {name} ({detail})", flush=True)
        if status != "PASS":
            failed = True
    return int(failed)


if __name__ == "__main__":
    raise SystemExit(main())
