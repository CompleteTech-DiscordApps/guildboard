"""Bounded comparison of synthetic accepted scene projections.

This observes supplied projections only. It does not replay operations, resolve
conflicts, authenticate the observations, or establish runtime convergence.
"""
from dataclasses import dataclass


MAX_OBSERVATIONS = 4096
MAX_PEERS = 64
MAX_ELEMENTS = 4096
MAX_ASSETS_PER_ELEMENT = 64


@dataclass(frozen=True)
class Element:
    element_id: str
    value: str
    asset_refs: tuple = ()


@dataclass(frozen=True)
class Checkpoint:
    peer: str
    board: str
    lineage: str
    revision: int
    elements: tuple | None


def _valid_text(value):
    return type(value) is str and 0 < len(value) <= 128


def _valid_checkpoint(item):
    if (type(item) is not Checkpoint or not all(_valid_text(v) for v in
            (item.peer, item.board, item.lineage)) or type(item.revision) is not int
            or item.revision < 0):
        return False
    if item.elements is None:
        return True
    if type(item.elements) is not tuple or len(item.elements) > MAX_ELEMENTS:
        return False
    for element in item.elements:
        if (type(element) is not Element or not _valid_text(element.element_id)
                or type(element.value) is not str or len(element.value) > 4096
                or type(element.asset_refs) is not tuple
                or len(element.asset_refs) > MAX_ASSETS_PER_ELEMENT
                or any(not _valid_text(ref) for ref in element.asset_refs)):
            return False
    return True


def _difference(left, right):
    if left.elements is None or right.elements is None:
        return 'missing_observation'
    if tuple(e.element_id for e in left.elements) != tuple(e.element_id for e in right.elements):
        return 'ordered_element_list'
    if tuple(e.value for e in left.elements) != tuple(e.value for e in right.elements):
        return 'element_values'
    if tuple(e.asset_refs for e in left.elements) != tuple(e.asset_refs for e in right.elements):
        return 'asset_references'
    return None


def compare(checkpoints, *, expected_peers=(), max_observations=MAX_OBSERVATIONS):
    """Compare same-scope checkpoints and return a content-free first mismatch.

    Revisions observed by only one peer are incomparable unless ``expected_peers``
    declares the complete peer set. Identical duplicate checkpoints are collapsed.
    Conflicting duplicates at one peer/scope/revision are reported as a mismatch.
    """
    empty = {'evidenceClass': 'fixture', 'status': 'invalid_input',
             'observationCount': 0, 'duplicateCount': 0, 'comparedScopes': 0,
             'mismatch': None}
    if (type(checkpoints) not in (tuple, list) or type(max_observations) is not int
            or not 0 <= max_observations <= MAX_OBSERVATIONS
            or len(checkpoints) > max_observations or type(expected_peers) not in (tuple, list)
            or len(expected_peers) > MAX_PEERS
            or any(not _valid_text(peer) for peer in expected_peers)
            or len(set(expected_peers)) != len(expected_peers)
            or any(not _valid_checkpoint(c) for c in checkpoints)):
        return empty

    groups = {}
    unique = 0
    duplicates = 0
    for item in checkpoints:
        key = (item.board, item.lineage, item.revision)
        peer_rows = groups.setdefault(key, {})
        previous = peer_rows.get(item.peer)
        if previous is None:
            peer_rows[item.peer] = item
            unique += 1
        elif previous == item:
            duplicates += 1
        else:
            peer_rows[item.peer] = ('conflicting_duplicate', previous, item)
            duplicates += 1

    first = None
    for key in sorted(groups):
        rows = groups[key]
        peer_names = sorted(rows)
        candidates = []
        for peer in peer_names:
            row = rows[peer]
            if isinstance(row, tuple):
                candidates.append((peer, peer, 'duplicate_observation'))
        present = [peer for peer in peer_names if not isinstance(rows[peer], tuple)]
        if expected_peers:
            missing = sorted(set(expected_peers) - set(present))
            for peer in missing:
                if present:
                    candidates.append((present[0], peer, 'missing_observation'))
        for i, left_peer in enumerate(present):
            for right_peer in present[i + 1:]:
                kind = _difference(rows[left_peer], rows[right_peer])
                if kind:
                    candidates.append((left_peer, right_peer, kind))
        if candidates:
            left_peer, right_peer, kind = sorted(candidates)[0]
            first = {'board': key[0], 'lineage': key[1], 'revision': key[2],
                     'leftPeer': left_peer, 'rightPeer': right_peer, 'kind': kind}
            break

    return {'evidenceClass': 'fixture', 'status': 'divergent' if first else 'comparable',
            'observationCount': min(unique, MAX_OBSERVATIONS),
            'duplicateCount': min(duplicates, MAX_OBSERVATIONS),
            'comparedScopes': min(len(groups), MAX_OBSERVATIONS), 'mismatch': first}
