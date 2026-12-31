#!/usr/bin/env python3
"""Run the Linux T12 process fixture suites with Python optimization enabled."""

from pathlib import Path
import subprocess
import sys


def main():
    root = Path(__file__).resolve().parents[2]
    patterns = ('test_t12_fixture_harness.py', 'test_t12_worker_overlap.py')
    status = 0
    for pattern in patterns:
        result = subprocess.run(
            [sys.executable, '-O', '-m', 'unittest', 'discover', '-s',
             'tests/verification', '-p', pattern, '-v'],
            cwd=root,
            check=False,
        )
        if result.returncode and not status:
            status = result.returncode
    return status


if __name__ == '__main__':
    sys.exit(main())
