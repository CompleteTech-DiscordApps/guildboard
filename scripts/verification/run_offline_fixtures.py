#!/usr/bin/env python3
"""Run the Linux T12 process fixture suite with Python optimization enabled."""

from pathlib import Path
import subprocess
import sys


def main():
    root = Path(__file__).resolve().parents[2]
    return subprocess.run(
        [sys.executable, '-O', '-m', 'unittest', 'discover', '-s',
         'tests/verification', '-p', 'test_t12_fixture_harness.py', '-v'],
        cwd=root,
        check=False,
    ).returncode


if __name__ == '__main__':
    sys.exit(main())
