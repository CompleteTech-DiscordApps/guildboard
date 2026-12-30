#!/usr/bin/env python3
"""Expand synthetic mapping fixtures with representative local sample paths.

Usage from the repository root with a synthetic fixture containing the invented
host ``edge.example.test``:
    python3 scripts/verification/t1_mapping_samples.py < mapping-fixture.json

The expanded fixture is written to stdout. Uncovered generated paths, if any,
are listed separately on stderr. This tool never contacts a platform.
"""
import copy
import json
import os
import re
import stat
import subprocess
import sys

MAX_BYTES = 262144
PATH = re.compile(r'/(?:[A-Za-z0-9_~-]+(?:/[A-Za-z0-9_~-]+)*)?\Z')
PREFLIGHT = os.path.join(os.path.dirname(__file__), 't1_mapping_preflight.py')


class Invalid(Exception):
    pass


def require(condition, code):
    if not condition:
        raise Invalid(code)


def pairs(items):
    result = {}
    for key, value in items:
        require(key not in result, 'duplicate JSON member')
        result[key] = value
    return result


def covers(prefix, path):
    return prefix == '/' or path == prefix or path.startswith(prefix + '/')


def expected_target(mappings, path):
    matches = [mapping for mapping in mappings if covers(mapping['prefix'], path)]
    if not matches:
        return None
    return max(matches, key=lambda mapping: len(mapping['prefix'].split('/')) - 1)['target']


def generated_paths(prefix):
    candidates = [prefix, (prefix.rstrip('/') + '/sample') if prefix != '/' else '/sample']
    if prefix != '/':
        # Appending to the final segment creates a similarly named sibling.
        candidates.append(prefix + '-sibling')
    return [path for path in candidates if len(path) <= 256 and PATH.fullmatch(path)]


def expand(fixture):
    proposed = copy.deepcopy(fixture)
    uncovered = []
    for environment in proposed['environments']:
        mappings = environment['mappings']
        existing = {sample['path'] for sample in environment['samples']}
        generated = set()
        additions = []
        for mapping in mappings:
            for path in generated_paths(mapping['prefix']):
                if path in existing or path in generated:
                    continue
                target = expected_target(mappings, path)
                if target is None:
                    uncovered.append({'environment': environment['label'], 'path': path})
                    continue
                generated.add(path)
                additions.append({'path': path, 'target': target})
        environment['samples'].extend(additions)
    return proposed, uncovered


def read_input():
    require(len(sys.argv) <= 2, 'usage: t1_mapping_samples.py [fixture.json]')
    if len(sys.argv) == 1:
        raw = sys.stdin.buffer.read(MAX_BYTES + 1)
    else:
        fd = os.open(sys.argv[1], os.O_RDONLY | getattr(os, 'O_NONBLOCK', 0) |
                     getattr(os, 'O_BINARY', 0))
        try:
            require(stat.S_ISREG(os.fstat(fd).st_mode), 'fixture must be a regular file')
            with os.fdopen(fd, 'rb', closefd=False) as stream:
                raw = stream.read(MAX_BYTES + 1)
        finally:
            os.close(fd)
    require(len(raw) <= MAX_BYTES, 'fixture too large')
    return json.loads(raw, object_pairs_hook=pairs)


def preflight(fixture):
    raw = json.dumps(fixture, separators=(',', ':'), ensure_ascii=True).encode('ascii')
    require(len(raw) <= MAX_BYTES, 'expanded fixture too large')
    result = subprocess.run([sys.executable, '-I', PREFLIGHT], input=raw,
                            capture_output=True, timeout=10, check=False)
    require(result.returncode == 0, 'expanded fixture rejected by preflight')


def main():
    try:
        original = read_input()
        preflight(original)
        proposed, uncovered = expand(original)
        preflight(proposed)
        rendered = json.dumps(proposed, indent=2, ensure_ascii=True) + '\n'
        require(len(rendered.encode('ascii')) <= MAX_BYTES, 'expanded fixture too large')
        sys.stdout.write(rendered)
        for item in uncovered:
            sys.stderr.write('uncovered: ' + item['environment'] + ' ' + item['path'] + '\n')
    except (Invalid, ValueError, UnicodeError, OSError, RecursionError,
            subprocess.SubprocessError) as error:
        message = str(error) if isinstance(error, Invalid) else 'unreadable or invalid JSON'
        print('sample expansion rejected: ' + message, file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
