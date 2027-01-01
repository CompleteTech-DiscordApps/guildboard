#!/usr/bin/env python3
"""Compare synthetic mapping destinations across complete environments."""
import importlib.util
import json
from pathlib import Path
import sys


_PREFLIGHT_PATH = Path(__file__).with_name('t1_mapping_preflight.py')
_SPEC = importlib.util.spec_from_file_location('t1_mapping_preflight', _PREFLIGHT_PATH)
preflight = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(preflight)

MAX_BYTES = 262144
EXPECTED_TYPES = {'exact_reuse', 'shared_host_distinct_directories'}


class Invalid(Exception):
    """The comparison input is malformed or fails mapping preflight."""


def require(condition, message):
    if not condition:
        raise Invalid(message)


def object_pairs(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, 'duplicate JSON member')
        result[key] = value
    return result


def _destination(value):
    host, separator, directory = value.partition('/')
    return host.lower(), ('/' + directory) if separator else ''


def _expected_key(item):
    return (item['type'], item['kind'], item['host'].lower(),
            tuple(item['directories']), tuple(item['environments']))


def _finding_sort(item):
    return (item['type'], item['kind'], item['host'],
            item['directories'], item['environments'])


def _validate_expected(items, labels):
    require(isinstance(items, list) and len(items) <= preflight.MAX_ITEMS,
            'invalid expected_shared')
    seen = set()
    for item in items:
        require(isinstance(item, dict) and set(item) == {
            'type', 'kind', 'host', 'directories', 'environments'
        }, 'invalid expectation shape')
        require(isinstance(item['type'], str) and item['type'] in EXPECTED_TYPES,
                'invalid expectation type')
        require(isinstance(item['kind'], str) and
                item['kind'] in preflight.KINDS | {'other'},
                'invalid expectation kind')
        host = item['host']
        require(isinstance(host, str) and
                preflight.target(host.lower()), 'invalid expectation host')
        require('/' not in item['host'], 'expectation host must not include a directory')
        directories = item['directories']
        require(isinstance(directories, list) and directories and
                all(isinstance(path, str) and
                    (path == '' or (path.startswith('/') and
                    preflight.target(host.lower() + path))) for path in directories),
                'invalid expectation directories')
        require(directories == sorted(set(directories)),
                'expectation directories must be unique and sorted')
        if item['type'] == 'exact_reuse':
            require(len(directories) == 1, 'exact reuse requires one directory')
        else:
            require(len(directories) > 1,
                    'shared host expectation requires distinct directories')
        environments = item['environments']
        require(isinstance(environments, list) and len(environments) >= 2 and
                all(isinstance(label, str) for label in environments) and
                environments == sorted(set(environments)) and
                set(environments) <= labels,
                'invalid expectation environment scope')
        key = _expected_key(item)
        require(key not in seen, 'duplicate expectation')
        seen.add(key)


def analyze(data):
    """Return deterministic sharing findings and unmatched exact expectations."""
    require(isinstance(data, dict) and set(data) == {'environments', 'expected_shared'},
            'invalid comparison shape')
    envs = data['environments']
    try:
        preflight.check({'environments': envs})
    except (preflight.Invalid, TypeError, KeyError, StopIteration) as error:
        raise Invalid('mapping preflight rejected input') from error
    labels = {env['label'] for env in envs}
    _validate_expected(data['expected_shared'], labels)

    exact = {}
    hosts = {}
    for env in envs:
        label = env['label']
        for mapping in env['mappings']:
            host, directory = _destination(mapping['target'])
            kind = mapping['kind']
            exact.setdefault((kind, host, directory), set()).add(label)
            hosts.setdefault((kind, host), {}).setdefault(directory, set()).add(label)

    findings = []
    for (kind, host, directory), environments in exact.items():
        if len(environments) > 1:
            findings.append({
                'type': 'exact_reuse', 'kind': kind, 'host': host,
                'directories': [directory], 'environments': sorted(environments),
            })
    for (kind, host), directories in hosts.items():
        environments = set().union(*directories.values())
        if len(environments) > 1 and len(directories) > 1:
            findings.append({
                'type': 'shared_host_distinct_directories', 'kind': kind,
                'host': host, 'directories': sorted(directories),
                'environments': sorted(environments),
            })

    findings.sort(key=_finding_sort)
    expected = {_expected_key(item): item for item in data['expected_shared']}
    observed = {_expected_key(item): item for item in findings}
    unexpected = [item for key, item in observed.items() if key not in expected]
    unused = [item for key, item in expected.items() if key not in observed]
    unexpected.sort(key=_finding_sort)
    unused.sort(key=_finding_sort)
    return {'unexpected': unexpected, 'unused_expectations': unused}


def main():
    try:
        raw = sys.stdin.buffer.read(MAX_BYTES + 1)
        require(len(raw) <= MAX_BYTES, 'input too large')
        data = json.loads(raw, object_pairs_hook=object_pairs)
        result = analyze(data)
    except (Invalid, ValueError, UnicodeError, RecursionError) as error:
        message = str(error) if isinstance(error, Invalid) else 'unreadable or invalid JSON'
        print('environment target check rejected: ' + message, file=sys.stderr)
        return 1
    print(json.dumps(result, sort_keys=True))
    return 0


if __name__ == '__main__':
    sys.exit(main())
