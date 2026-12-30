#!/usr/bin/env python3
"""Compare two validated ordered synthetic Activity mapping fixtures.

Usage from the repository root::

    from scripts.verification.t1_mapping_changes import compare
    report = compare(before_fixture, after_fixture)

The value-free report identifies environments and samples by fixture index; it
never includes labels, paths, targets, or hostnames. This is not Portal routing
evidence.
"""

from scripts.verification import t1_mapping_preflight


Invalid = t1_mapping_preflight.Invalid


def _winners(environment):
    """Return path-to-(sample index, mapping) for a validated environment."""
    mappings = environment['mappings']
    result = {}
    for sample_index, sample in enumerate(environment['samples']):
        mapping = next((item for item in mappings
                        if t1_mapping_preflight.covers(item['prefix'], sample['path'])), None)
        # Preflight guarantees a winner and that its target equals the sample.
        result[sample['path']] = (sample_index, mapping)
    return result


def compare(before, after):
    """Validate and compare fixtures, returning only indices, kinds and counts.

    Each input has the exact fixture shape accepted by
    :func:`t1_mapping_preflight.check`. Samples are paired by path within
    environments matched by label. Paths are used internally and never returned.
    A sample present on only one side has a null index on the other side.
    """
    t1_mapping_preflight.check(before)
    t1_mapping_preflight.check(after)

    before_by_label = {env['label']: (index, env)
                       for index, env in enumerate(before['environments'])}
    after_by_label = {env['label']: (index, env)
                      for index, env in enumerate(after['environments'])}
    before_labels = set(before_by_label)
    after_labels = set(after_by_label)
    report = {
        'added_environments': [after_by_label[label][0]
                               for label in after_by_label.keys() - before_labels],
        'removed_environments': [before_by_label[label][0]
                                 for label in before_by_label.keys() - after_labels],
        'changed': [],
        'lost_coverage': [],
        'added_coverage': [],
    }

    for label in before_by_label.keys() & after_by_label.keys():
        before_index, before_env = before_by_label[label]
        after_index, after_env = after_by_label[label]
        old, new = _winners(before_env), _winners(after_env)
        for path in old.keys() | new.keys():
            old_entry, new_entry = old.get(path), new.get(path)
            old_mapping = old_entry[1] if old_entry else None
            new_mapping = new_entry[1] if new_entry else None
            base = {
                'before_environment': before_index,
                'after_environment': after_index,
                'before_sample': old_entry[0] if old_entry else None,
                'after_sample': new_entry[0] if new_entry else None,
            }
            if old_mapping and not new_mapping:
                report['lost_coverage'].append(base)
            elif new_mapping and not old_mapping:
                report['added_coverage'].append(dict(base, kind=new_mapping['kind']))
            elif old_mapping and new_mapping and (
                    old_mapping['kind'] != new_mapping['kind'] or
                    old_mapping['target'] != new_mapping['target']):
                report['changed'].append(dict(
                    base, before_kind=old_mapping['kind'], after_kind=new_mapping['kind'],
                    target_changed=old_mapping['target'] != new_mapping['target']))

    # Stable output independent of hash iteration order.
    for key in ('added_environments', 'removed_environments'):
        report[key].sort()
    for key in ('changed', 'lost_coverage', 'added_coverage'):
        report[key].sort(key=lambda item: (
            item['before_environment'], item['after_environment'],
            -1 if item['before_sample'] is None else item['before_sample'],
            -1 if item['after_sample'] is None else item['after_sample']))
    report['counts'] = {
        'added_environments': len(report['added_environments']),
        'removed_environments': len(report['removed_environments']),
        'changed': len(report['changed']),
        'lost_coverage': len(report['lost_coverage']),
        'added_coverage': len(report['added_coverage']),
    }
    return report
