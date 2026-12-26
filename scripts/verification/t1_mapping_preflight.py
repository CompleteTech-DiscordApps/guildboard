#!/usr/bin/env python3
"""Review synthetic ordered mapping fixtures; never contacts a platform."""
import json
import os
import re
import stat
import sys

MAX_BYTES = 262144
MAX_ITEMS = 100
PATH = re.compile(r'/(?:[A-Za-z0-9_~-]+(?:/[A-Za-z0-9_~-]+)*)?\Z')
TARGET = re.compile(r'[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?(?:/[A-Za-z0-9_~-]+)*\Z')
LABEL = re.compile(r'[A-Za-z0-9_-]{1,64}\Z')
KINDS = {'api', 'asset', 'wss', 'fallback'}


class Invalid(Exception):
    pass


def require(condition, code):
    if not condition:
        raise Invalid(code)


def object_pairs(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, 'duplicate JSON member')
        result[key] = value
    return result


def shape(value, keys):
    return isinstance(value, dict) and set(value) == set(keys)


def route(value):
    return isinstance(value, str) and len(value) <= 256 and PATH.fullmatch(value) is not None


def target(value):
    if not isinstance(value, str) or len(value) > 256 or TARGET.fullmatch(value) is None:
        return False
    host = value.split('/', 1)[0]
    return all(re.fullmatch(r'[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?', part)
               for part in host.split('.'))


def covers(prefix, path):
    return prefix == '/' or path == prefix or path.startswith(prefix + '/')


def check(data):
    require(shape(data, ['environments']), 'invalid fixture shape')
    envs = data['environments']
    require(isinstance(envs, list) and 1 <= len(envs) <= MAX_ITEMS, 'invalid environments')
    labels = set()
    for env in envs:
        require(shape(env, ['label', 'mappings', 'samples']), 'invalid environment shape')
        label, mappings, samples = env['label'], env['mappings'], env['samples']
        require(isinstance(label, str) and LABEL.fullmatch(label) is not None and label not in labels, 'invalid environment label')
        labels.add(label)
        require(isinstance(mappings, list) and 4 <= len(mappings) <= MAX_ITEMS, 'invalid mappings')
        require(isinstance(samples, list) and 1 <= len(samples) <= MAX_ITEMS, 'invalid samples')
        for mapping in mappings:
            require(shape(mapping, ['kind', 'prefix', 'target']), 'invalid mapping shape')
            require(isinstance(mapping['kind'], str) and mapping['kind'] in KINDS | {'other'}, 'invalid mapping kind')
            require(route(mapping['prefix']) and target(mapping['target']), 'invalid mapping value')
        for kind in KINDS:
            require(sum(m['kind'] == kind for m in mappings) == 1, 'required mapping missing or repeated')
        fallback = next(m for m in mappings if m['kind'] == 'fallback')
        prefixes = [m['prefix'] for m in mappings]
        require(len(set(prefixes)) == len(prefixes), 'duplicate prefix')
        for i, mapping in enumerate(mappings):
            for later in mappings[i + 1:]:
                require(not covers(mapping['prefix'], later['prefix']), 'parent precedes child')
            if mapping['kind'] in KINDS - {'fallback'}:
                require(covers(fallback['prefix'], mapping['prefix']), 'fallback does not cover required prefix')
        hit = set()
        for sample in samples:
            require(shape(sample, ['path', 'target']), 'invalid sample shape')
            require(route(sample['path']) and target(sample['target']), 'invalid sample value')
            match = next((m for m in mappings if covers(m['prefix'], sample['path'])), None)
            require(match is not None and match['target'] == sample['target'], 'sample does not resolve to declared target')
            hit.add(match['kind'])
        require(KINDS <= hit, 'required mapping lacks sample')


def main():
    try:
        require(len(sys.argv) <= 2, 'usage: t1_mapping_preflight.py [fixture.json]')
        if len(sys.argv) == 2:
            fd = os.open(sys.argv[1], os.O_RDONLY | getattr(os, 'O_NONBLOCK', 0) | getattr(os, 'O_BINARY', 0))
            try:
                require(stat.S_ISREG(os.fstat(fd).st_mode), 'fixture must be a regular file')
                with os.fdopen(fd, 'rb', closefd=False) as stream:
                    raw = stream.read(MAX_BYTES + 1)
            finally:
                os.close(fd)
        else:
            raw = sys.stdin.buffer.read(MAX_BYTES + 1)
        require(len(raw) <= MAX_BYTES, 'fixture too large')
        check(json.loads(raw, object_pairs_hook=object_pairs))
    except (Invalid, ValueError, UnicodeError, OSError, RecursionError) as error:
        message = str(error) if isinstance(error, Invalid) else 'unreadable or invalid JSON'
        print('preflight rejected: ' + message, file=sys.stderr)
        return 1
    print('mapping preflight passed')
    return 0


if __name__ == '__main__':
    sys.exit(main())
