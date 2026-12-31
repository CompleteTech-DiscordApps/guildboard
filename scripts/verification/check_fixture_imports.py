#!/usr/bin/env python3
"""Check that selected offline analysis helpers import without CLI side effects."""

from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import subprocess
import sys


DEFAULT_MODULES = (
    "scripts.verification.t11_capacity_exposure",
    "scripts.verification.t11_histogram_bounds",
    "scripts.verification.t11_staging_peak",
    "scripts.verification.t11_window_finalization",
    "scripts.verification.t12_load_statistics",
    "scripts.verification.t12_offered_schedule",
    "scripts.verification.t12_generator_fairness",
    "scripts.verification.t12_ack_rtt",
    "scripts.verification.t12_snapshot_observations",
)

_CHILD = r'''
import importlib
import json
import os
from pathlib import Path
import sys

root = Path(sys.argv[1]).resolve(strict=True)
names = json.loads(sys.argv[2])
before_cwd = Path.cwd()
before = {}
for entry in before_cwd.iterdir():
    try:
        info = entry.lstat()
        before[entry.name] = (info.st_mode, info.st_size, info.st_mtime_ns)
    except OSError as exc:
        print(json.dumps({"error": "snapshot", "detail": type(exc).__name__}))
        raise SystemExit(71)
sys.path.insert(0, str(root))
for name in names:
    importlib.import_module(name)
after_cwd = Path.cwd()
after = {}
for entry in after_cwd.iterdir():
    try:
        info = entry.lstat()
        after[entry.name] = (info.st_mode, info.st_size, info.st_mtime_ns)
    except OSError as exc:
        print(json.dumps({"error": "snapshot", "detail": type(exc).__name__}))
        raise SystemExit(71)
if after_cwd != before_cwd:
    print(json.dumps({"error": "working directory changed"}))
    raise SystemExit(72)
if after != before:
    print(json.dumps({"error": "temporary directory changed"}))
    raise SystemExit(73)
print("__GB_IMPORT_CHECK_COMPLETE__")
'''


def check_imports(modules=DEFAULT_MODULES, *, checkout=None, timeout=8):
    """Return a structured result for a bounded fresh Python import process."""
    root = Path(checkout or Path(__file__).resolve().parents[2]).resolve()
    if not isinstance(modules, (tuple, list)) or not modules or any(
        not isinstance(name, str) or not name or name.startswith(".") for name in modules
    ):
        raise ValueError("modules must be a nonempty sequence of absolute module names")
    if type(timeout) not in (int, float) or timeout <= 0:
        raise ValueError("timeout must be positive")
    with __import__("tempfile").TemporaryDirectory(prefix="gb-fixture-import-") as cwd:
        command = [sys.executable, "-I", "-B", "-c", _CHILD, str(root), json.dumps(list(modules))]
        try:
            completed = subprocess.run(
                command,
                cwd=cwd,
                env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1"},
                capture_output=True,
                text=True,
                timeout=timeout,
                check=False,
            )
        except subprocess.TimeoutExpired:
            return {"ok": False, "reason": "timeout", "modules": list(modules)}
    if completed.returncode != 0:
        return {
            "ok": False,
            "reason": "import process failed",
            "returncode": completed.returncode,
            "stdout": completed.stdout,
            "stderr": completed.stderr,
            "modules": list(modules),
        }
    if completed.stdout != "__GB_IMPORT_CHECK_COMPLETE__\n" or completed.stderr:
        return {
            "ok": False,
            "reason": "unsolicited output or premature exit",
            "stdout": completed.stdout,
            "stderr": completed.stderr,
            "modules": list(modules),
        }
    return {"ok": True, "modules": list(modules), "python": sys.version.split()[0]}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--timeout", type=float, default=8)
    args = parser.parse_args(argv)
    result = check_imports(timeout=args.timeout)
    print(json.dumps(result, sort_keys=True))
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
