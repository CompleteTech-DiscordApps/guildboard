"""Pure fixture oracle for scoped T5 document-restore reference pruning."""

from collections import deque
from dataclasses import dataclass


@dataclass(frozen=True)
class Node:
    guild: str
    board: str
    kind: str
    identity: str
    owner: str


@dataclass(frozen=True)
class Reference:
    guild: str
    board: str
    identity: str
    source: str
    target: str
    category: str
    owner: str


@dataclass(frozen=True)
class Marker:
    guild: str
    board: str
    owner: str | None


@dataclass(frozen=True)
class Checkpoint:
    guild: str
    board: str
    nodes: tuple[Node, ...]
    references: tuple[Reference, ...]


@dataclass(frozen=True)
class Projection:
    records: tuple[str, ...]
    attachments: tuple[str, ...]
    exports: tuple[str, ...]
    references: tuple[str, ...]


def _name(value):
    return type(value) is str and 0 < len(value) <= 256


def _scope(guild, board):
    if not _name(guild) or not _name(board):
        raise ValueError("invalid scope")
    return guild, board


def _validate(checkpoint, markers):
    if not isinstance(checkpoint, Checkpoint):
        raise ValueError("invalid checkpoint")
    scope = _scope(checkpoint.guild, checkpoint.board)
    if (not isinstance(checkpoint.nodes, tuple) or len(checkpoint.nodes) > 100000
            or not isinstance(checkpoint.references, tuple) or len(checkpoint.references) > 200000
            or not isinstance(markers, (tuple, list)) or len(markers) > 100000):
        raise ValueError("invalid dependency data")
    nodes = {}
    for node in checkpoint.nodes:
        if (not isinstance(node, Node) or not _name(node.guild) or not _name(node.board)
                or node.kind not in ("record", "attachment", "export")
                or not _name(node.identity) or not _name(node.owner)):
            raise ValueError("invalid checkpoint node")
        key = (node.guild, node.board, node.identity)
        if key in nodes:
            raise ValueError("ambiguous node ownership")
        nodes[key] = node
    references = {}
    for reference in checkpoint.references:
        if (not isinstance(reference, Reference) or not _name(reference.guild)
                or not _name(reference.board)
                or not _name(reference.identity) or not _name(reference.source)
                or not _name(reference.target) or not _name(reference.owner)
                or reference.category not in ("attachment", "export")):
            raise ValueError("invalid checkpoint reference")
        key = (reference.guild, reference.board, reference.identity)
        source = (reference.guild, reference.board, reference.source)
        target = (reference.guild, reference.board, reference.target)
        if key in references or source not in nodes or target not in nodes:
            raise ValueError("ambiguous reference or incomplete dependency data")
        if nodes[target].kind != reference.category:
            raise ValueError("reference category does not match target")
        references[key] = reference

    for marker in markers:
        if (not isinstance(marker, Marker) or not _name(marker.guild) or not _name(marker.board)
                or (marker.owner is not None and not _name(marker.owner))):
            raise ValueError("invalid marker")
    return scope, nodes, references


def project_restore(checkpoint, markers, *, publication_markers=()):
    """Return surviving fixture references after preparation and publication markers.

    Markers are independently supplied. A whole-board marker has owner=None.
    Recomputing with publication_markers models the required pre-publication
    recheck; the returned value contains observations only and performs no I/O.
    """
    all_markers = tuple(markers) + tuple(publication_markers)
    scope, nodes, references = _validate(checkpoint, all_markers)
    fenced = {marker.owner for marker in all_markers
              if (marker.guild, marker.board) == scope and marker.owner is not None}
    whole_board_fenced = any((marker.guild, marker.board) == scope and marker.owner is None
                             for marker in all_markers)
    if whole_board_fenced:
        return Projection((), (), (), ())

    live = {key for key, node in nodes.items()
            if key[:2] == scope and node.kind == "record" and node.owner not in fenced}
    # References form dependency edges. Index eligible edges by source, then
    # visit each reachable source once so shared assets survive any live path.
    adjacency = {}
    for key, reference in references.items():
        if key[:2] != scope or reference.owner in fenced:
            continue
        source = (reference.guild, reference.board, reference.source)
        target = (reference.guild, reference.board, reference.target)
        if nodes[target].owner not in fenced:
            adjacency.setdefault(source, []).append((key, target))

    live_references = set()
    pending = deque(live)
    while pending:
        source = pending.popleft()
        for key, target in adjacency.get(source, ()):
            live_references.add(key)
            if target not in live:
                live.add(target)
                pending.append(target)
    # Any dependency cycle that is not rooted in a surviving record is dead;
    # references to it are excluded by the reachability pass above.
    ids = lambda kind: tuple(sorted(node.identity for key, node in nodes.items()
                                    if key in live and node.kind == kind))
    kept_refs = tuple(sorted(references[key].identity for key in live_references))
    return Projection(ids("record"), ids("attachment"), ids("export"), kept_refs)
