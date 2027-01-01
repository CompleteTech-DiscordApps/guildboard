"""Compare all path regions of two synthetic Activity mapping fixtures.

Take the root and every mapping prefix from either table as boundaries. Each
allowed path has a unique deepest boundary among its whole-segment ancestors,
including itself. Its region consists of all paths with that deepest boundary.
Every prefix matching a path must also match its boundary (a deeper match would
itself be a boundary). Conversely, every prefix matching the boundary covers
the path. Thus both ordered lists of matches, and both first winners, are
constant throughout the region. Each boundary is itself an allowed path, so
testing it suffices even for a region without samples or room for descendants.

This uses only the offline preflight model and makes no Discord routing claim.
"""

from scripts.verification import t1_mapping_preflight as preflight


Invalid = preflight.Invalid


def _winner(mappings, path):
    for index, mapping in enumerate(mappings):
        if preflight.covers(mapping['prefix'], path):
            return index
    return None


def _common_order(left, right):
    """Keep the order of unchanged rules, ignoring shifts from insertions and removals."""
    return [prefix for prefix, rule in left.items() if right.get(prefix) == rule]


def compare(before, after):
    """Validate both fixtures and compare environments paired by label.

    Environment additions and removals use their own fixture order. Visit
    matched pairs in the original order. Within a pair, visit the root,
    the original prefixes and then any new prefixes in fixture order.
    All indices are zero-based.

    Coverage gains and losses include only the winning side's mapping index.
    Preflight requires children before parents, so each rule wins at its own
    prefix. For a changed region, the longer of the two winning prefixes
    therefore identifies its boundary. A change to both kind and target
    counts as one region and contributes to both field totals. ``reordered``
    lists environment pairs where unchanged rules moved relative to each other.
    """
    preflight.check(before)
    preflight.check(after)
    old_indices = {env['label']: i for i, env in enumerate(before['environments'])}
    new_indices = {env['label']: i for i, env in enumerate(after['environments'])}
    report = {
        'added_environments': [i for label, i in new_indices.items() if label not in old_indices],
        'removed_environments': [i for label, i in old_indices.items() if label not in new_indices],
        'reordered': [],
        'added_coverage': [],
        'lost_coverage': [],
        'changed': [],
    }
    regions = kind_changes = target_changes = 0
    for label, old_index in old_indices.items():
        if label not in new_indices:
            continue
        new_index = new_indices[label]
        pair = {'before_environment': old_index, 'after_environment': new_index}
        old = before['environments'][old_index]['mappings']
        new = after['environments'][new_index]['mappings']
        left = {m['prefix']: m for m in old}
        right = {m['prefix']: m for m in new}
        if _common_order(left, right) != _common_order(right, left):
            report['reordered'].append(pair)

        boundaries = dict.fromkeys(('/', *left, *right))
        regions += len(boundaries)
        for path in boundaries:
            i = _winner(old, path)
            j = _winner(new, path)
            if i is None and j is None:
                continue
            if i is None:
                report['added_coverage'].append(dict(pair, after_mapping=j))
            elif j is None:
                report['lost_coverage'].append(dict(pair, before_mapping=i))
            else:
                kind_changed = old[i]['kind'] != new[j]['kind']
                target_changed = old[i]['target'] != new[j]['target']
                if kind_changed or target_changed:
                    report['changed'].append(dict(pair, before_mapping=i, after_mapping=j))
                    kind_changes += kind_changed
                    target_changes += target_changed

    report['counts'] = {name: len(rows) for name, rows in report.items()}
    report['counts'].update(regions=regions, kind_changes=kind_changes,
                            target_changes=target_changes)
    return report
