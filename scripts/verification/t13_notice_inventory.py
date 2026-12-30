#!/usr/bin/env python3
"""Compare an offline release candidate with supplied third-party notices.

This tool checks exact component/version references and notice presence against
the repository's existing license policy. It does not fetch packages, generate
license text, or establish legal approval.
"""

import argparse
import hashlib
import importlib.util
import json
import re
import sys
from pathlib import Path

MAX_INPUT_BYTES = 4 * 1024 * 1024
NAME = re.compile(r'(?:@[^/\s]+/)?[^/\s]+\Z')
VERSION = re.compile(r'[^\s\x00-\x1f]{1,128}\Z')
POLICY_PATH = Path(__file__).resolve().parents[2] / 'scripts' / 'verification' / 'check_licenses.py'
DEFAULT_EXCEPTIONS = Path(__file__).resolve().parents[2] / 'docs' / 'evidence' / 'license-exceptions.json'


class InputError(Exception):
    """Candidate or notice inputs are missing or malformed."""


def _load_policy():
    spec = importlib.util.spec_from_file_location('guildboard_license_policy', POLICY_PATH)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


policy = _load_policy()


def _pairs_no_duplicates(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f'duplicate key {key!r}')
        result[key] = value
    return result


def read_json(path, optional=False):
    try:
        with open(path, 'rb') as stream:
            raw = stream.read(MAX_INPUT_BYTES + 1)
    except FileNotFoundError:
        if optional:
            return None
        raise InputError(f'missing file: {path}')
    except OSError as exc:
        raise InputError(f'cannot read {path}: {exc.strerror}')
    if len(raw) > MAX_INPUT_BYTES:
        raise InputError(f'input too large (over {MAX_INPUT_BYTES} bytes): {path}')
    try:
        return json.loads(raw.decode('utf-8'), object_pairs_hook=_pairs_no_duplicates,
                          parse_constant=lambda value: (_ for _ in ()).throw(ValueError(f'non-finite constant {value}')))
    except (UnicodeDecodeError, ValueError, RecursionError) as exc:
        raise InputError(f'malformed JSON in {path}: {exc}')


def _nonempty_string(value, where, pattern=None):
    if not isinstance(value, str) or not value.strip():
        raise InputError(f'{where} must be a non-empty string')
    value = value.strip()
    if pattern is not None and not pattern.fullmatch(value):
        raise InputError(f'{where} has an invalid format')
    return value


def _validate_inputs(candidate_data, notice_data):
    if not isinstance(candidate_data, dict) or set(candidate_data) != {'schema_version', 'scope', 'components'}:
        raise InputError('candidate must contain exactly schema_version, scope and components')
    if isinstance(candidate_data['schema_version'], bool) or candidate_data['schema_version'] != 1:
        raise InputError('unsupported candidate schema_version')
    scope = candidate_data['scope']
    if scope not in ('research', 'product'):
        raise InputError('candidate scope must be research or product')
    components = candidate_data['components']
    if not isinstance(components, list) or len(components) > 10000:
        raise InputError('candidate components must be an array of at most 10000 entries')
    seen_components = set()
    valid_components = []
    for index, item in enumerate(components):
        where = f'candidate component #{index}'
        if not isinstance(item, dict) or not set(item) <= {'name', 'version', 'license', 'development_only'} or not {'name', 'version'} <= set(item):
            raise InputError(f'{where} has invalid fields')
        name = _nonempty_string(item['name'], f'{where} name', NAME)
        version = _nonempty_string(item['version'], f'{where} version', VERSION)
        key = (name, version)
        if key in seen_components:
            raise InputError(f'duplicate candidate component {name}@{version}')
        seen_components.add(key)
        license_value = item.get('license')
        if license_value is not None and not isinstance(license_value, str):
            raise InputError(f'{where} license must be a string or null')
        development_only = item.get('development_only', False)
        if not isinstance(development_only, bool):
            raise InputError(f'{where} development_only must be boolean')
        valid_components.append({'name': name, 'version': version,
                                 'license': license_value.strip() if isinstance(license_value, str) else None,
                                 'development_only': development_only})

    if (not isinstance(notice_data, dict) or set(notice_data) != {'schema_version', 'notices'}
            or isinstance(notice_data['schema_version'], bool) or notice_data['schema_version'] != 1):
        raise InputError('notices must contain exactly schema_version=1 and notices')
    notices = notice_data['notices']
    if not isinstance(notices, list) or len(notices) > 10000:
        raise InputError('notices must be an array of at most 10000 entries')
    seen_ids = set()
    valid_notices = []
    for index, item in enumerate(notices):
        where = f'notice #{index}'
        if not isinstance(item, dict) or set(item) != {'id', 'text', 'components'}:
            raise InputError(f'{where} must contain exactly id, text and components')
        notice_id = _nonempty_string(item['id'], f'{where} id', re.compile(r'[A-Za-z0-9][A-Za-z0-9._-]{0,127}\Z'))
        if notice_id in seen_ids:
            raise InputError(f'duplicate notice id {notice_id}')
        seen_ids.add(notice_id)
        text = _nonempty_string(item['text'], f'{where} text')
        pairs = item['components']
        if not isinstance(pairs, list) or not pairs:
            raise InputError(f'{where} components must be a non-empty array')
        component_keys = []
        for pair in pairs:
            if not isinstance(pair, dict) or set(pair) != {'name', 'version'}:
                raise InputError(f'{where} component references must contain exactly name and version')
            component_keys.append((_nonempty_string(pair['name'], f'{where} component name', NAME),
                                   _nonempty_string(pair['version'], f'{where} component version', VERSION)))
        if len(set(component_keys)) != len(component_keys):
            raise InputError(f'{where} repeats a component reference')
        valid_notices.append({'id': notice_id, 'text': text, 'components': component_keys})
    return scope, valid_components, valid_notices


def _notice_obligation(license_value):
    if not license_value:
        return None, 'license is absent; human review is required'
    rank = policy.classify_expression(license_value)
    if rank is None:
        return None, 'license expression is malformed; human review is required'
    if rank == policy.PROHIBITED_RANK:
        return False, 'license is prohibited by repository policy'
    if rank == policy.REVIEW_RANK:
        return True, 'license classification requires human review'
    # These identifiers have no notice obligation under the repository policy.
    if license_value.strip().upper() in ('0BSD', 'CC0-1.0'):
        return False, None
    return True, None


def compare_inventory(candidate_data, notice_data, exceptions=None):
    """Return deterministic comparison data; matches never mean legal approval."""
    scope, components, notices = _validate_inputs(candidate_data, notice_data)
    exceptions = exceptions or {}
    notice_by_component = {}
    for item in notices:
        for component_key in item['components']:
            notice_by_component.setdefault(component_key, []).append(item)

    output = []
    exact_keys = {(item['name'], item['version']) for item in components}
    names = {item['name'] for item in components}
    for component in components:
        key = (component['name'], component['version'])
        matched = notice_by_component.get(key, [])
        obligation, review_reason = _notice_obligation(component['license'])
        exception_key = (component['name'], component['version'], component['license'])
        exception_applies = scope == 'research' and exception_key in exceptions
        if component['development_only']:
            status, notice_status = 'development-only', 'not-required'
        elif review_reason and 'prohibited' in review_reason:
            status, notice_status = 'policy-prohibited', ('notice-present' if matched else 'not-required')
        elif review_reason:
            notice_missing = obligation is True and not matched
            notice_status = ('notice-present' if matched else
                             'missing-required-notice' if notice_missing else 'undetermined')
            status = 'awaiting-human-review'
        elif obligation is False:
            status, notice_status = 'notice-not-required', ('notice-present' if matched else 'not-required')
        elif matched:
            status, notice_status = 'notice-present', 'notice-present'
        else:
            status, notice_status = 'missing-required-notice', 'missing-required-notice'
        output.append({
            'name': component['name'], 'version': component['version'],
            'status': status, 'notice_status': notice_status,
            'notice_ids': sorted(item['id'] for item in matched),
            'research_exception_applies': exception_applies,
            'review_reason': review_reason,
        })

    unmatched = []
    for item in notices:
        for name, version in item['components']:
            if (name, version) in exact_keys:
                continue
            status = 'mismatched-version' if name in names else 'absent-component'
            unmatched.append({'notice_id': item['id'], 'name': name,
                              'version': version, 'status': status})

    unique_texts = {hashlib.sha256(item['text'].encode('utf-8')).hexdigest() for item in notices}
    return {
        'schema_version': 1,
        'scope': scope,
        'components': output,
        'unmatched_notices': unmatched,
        'notice_text_count': len(unique_texts),
        'notice_reference_count': sum(len(item['components']) for item in notices),
        'legal_approval_inferred': False,
        'statement': 'A notice match records presence only; it is not legal approval or clearance.',
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description='Compare candidate components with supplied release notice records.')
    parser.add_argument('candidate', help='candidate JSON path')
    parser.add_argument('notices', help='notice inventory JSON path')
    parser.add_argument('--exceptions', default=str(DEFAULT_EXCEPTIONS), help='existing policy exceptions JSON')
    args = parser.parse_args(argv)
    try:
        candidate_data = read_json(args.candidate)
        notice_data = read_json(args.notices)
        exception_data = read_json(args.exceptions, optional=True)
        exceptions = policy.load_exceptions(args.exceptions) if exception_data is not None else {}
        # The repository's committed exception inventory explicitly limits its
        # entries to the research-only canvas fixture. Do not apply it to product.
        if isinstance(exception_data, dict) and 'scope' in exception_data and 'research' not in exception_data['scope'].lower():
            exceptions = {}
        result = compare_inventory(candidate_data, notice_data, exceptions)
    except InputError as exc:
        print(f'input error: {exc}', file=sys.stderr)
        return 2
    except policy.InputError as exc:
        print(f'input error: {exc}', file=sys.stderr)
        return 2
    print(json.dumps(result, indent=2, sort_keys=True))
    return 0


if __name__ == '__main__':
    sys.exit(main())
