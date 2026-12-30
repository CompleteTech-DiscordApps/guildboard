"""Audit lineage and checkpoint ancestry in a synthetic T5 board inventory.

This is an inventory consistency check only. It makes no restore, history,
compaction, or production authorization decision.
"""

from dataclasses import dataclass
from typing import Iterable


@dataclass(frozen=True)
class LineageRef:
    guild: str
    board: str
    lineage_id: str


@dataclass(frozen=True)
class CheckpointRef:
    guild: str
    board: str
    lineage_id: str
    checkpoint_id: str
    revision: int


@dataclass(frozen=True)
class Board:
    guild: str
    board: str
    active_lineage_id: str


@dataclass(frozen=True)
class Lineage:
    guild: str
    board: str
    lineage_id: str
    parent: LineageRef | None = None
    source_checkpoint: CheckpointRef | None = None
    initial_revision: int | None = None
    final_revision: int | None = None

    @property
    def ref(self) -> LineageRef:
        return LineageRef(self.guild, self.board, self.lineage_id)


@dataclass(frozen=True)
class Checkpoint:
    guild: str
    board: str
    lineage_id: str
    checkpoint_id: str
    revision: int

    @property
    def ref(self) -> CheckpointRef:
        return CheckpointRef(self.guild, self.board, self.lineage_id,
                             self.checkpoint_id, self.revision)


@dataclass(frozen=True)
class Finding:
    code: str
    guild: str
    board: str
    lineage_id: str
    detail: str


def audit_lineages(
    boards: Iterable[Board],
    lineages: Iterable[Lineage],
    checkpoints: Iterable[Checkpoint],
) -> list[Finding]:
    """Return scope-aware inventory findings without recursive graph walks.

    Missing references are reported as missing evidence; only a closed chain
    of uniquely resolved parent links can establish a cycle.
    """
    board_list = list(boards)
    lineage_list = list(lineages)
    checkpoint_list = list(checkpoints)
    findings: list[Finding] = []

    by_scope_id: dict[LineageRef, list[Lineage]] = {}
    for lineage in lineage_list:
        by_scope_id.setdefault(lineage.ref, []).append(lineage)

    board_counts: dict[tuple[str, str], int] = {}
    for board in board_list:
        scope = (board.guild, board.board)
        board_counts[scope] = board_counts.get(scope, 0) + 1
    for (guild, board), count in board_counts.items():
        if count > 1:
            findings.append(Finding("board_ambiguous", guild, board, "",
                                    "board scope occurs more than once"))
    for board in board_list:
        key = LineageRef(board.guild, board.board, board.active_lineage_id)
        matches = by_scope_id.get(key, [])
        if len(matches) != 1:
            code = "active_lineage_missing" if not matches else "active_lineage_ambiguous"
            findings.append(Finding(code, board.guild, board.board, board.active_lineage_id,
                                    f"active pointer resolves {len(matches)} times"))

    checkpoint_index: dict[tuple[str, str, str, str], list[Checkpoint]] = {}
    for checkpoint in checkpoint_list:
        key = (checkpoint.guild, checkpoint.board, checkpoint.lineage_id,
               checkpoint.checkpoint_id)
        checkpoint_index.setdefault(key, []).append(checkpoint)

    for lineage in lineage_list:
        if lineage.initial_revision is not None and lineage.initial_revision < 0:
            findings.append(Finding("invalid_initial_cut", lineage.guild, lineage.board,
                                    lineage.lineage_id, "initial revision is negative"))
        if lineage.final_revision is not None and lineage.final_revision < 0:
            findings.append(Finding("invalid_final_cut", lineage.guild, lineage.board,
                                    lineage.lineage_id, "final revision is negative"))
        if (lineage.initial_revision is not None and lineage.final_revision is not None
                and lineage.initial_revision > lineage.final_revision):
            findings.append(Finding("invalid_known_cuts", lineage.guild, lineage.board,
                                    lineage.lineage_id,
                                    "initial revision exceeds final revision"))

        if lineage.parent is not None:
            if (lineage.parent.guild, lineage.parent.board) != (lineage.guild, lineage.board):
                findings.append(Finding("parent_scope_mismatch", lineage.guild, lineage.board,
                                        lineage.lineage_id,
                                        "parent reference has a different guild or board"))
            elif len(by_scope_id.get(lineage.parent, [])) == 0:
                findings.append(Finding("parent_missing", lineage.guild, lineage.board,
                                        lineage.lineage_id,
                                        "parent reference is not present in the inventory"))
            elif len(by_scope_id[lineage.parent]) > 1:
                findings.append(Finding("parent_ambiguous", lineage.guild, lineage.board,
                                        lineage.lineage_id,
                                        "parent reference resolves more than once"))

        ref = lineage.source_checkpoint
        if ref is not None:
            if (ref.guild, ref.board) != (lineage.guild, lineage.board):
                findings.append(Finding("checkpoint_scope_mismatch", lineage.guild,
                                        lineage.board, lineage.lineage_id,
                                        "source checkpoint has a different guild or board"))
                continue
            matches = checkpoint_index.get((ref.guild, ref.board, ref.lineage_id,
                                            ref.checkpoint_id), [])
            if not matches:
                findings.append(Finding("checkpoint_missing", lineage.guild, lineage.board,
                                        lineage.lineage_id,
                                        "source checkpoint is not present in the inventory"))
                continue
            if len(matches) != 1:
                findings.append(Finding("checkpoint_ambiguous", lineage.guild, lineage.board,
                                        lineage.lineage_id,
                                        "source checkpoint resolves more than once"))
                continue
            checkpoint = matches[0]
            if checkpoint.revision != ref.revision:
                findings.append(Finding("checkpoint_revision_mismatch", lineage.guild,
                                        lineage.board, lineage.lineage_id,
                                        "reference revision differs from the recorded checkpoint"))
            parent_ref = lineage.parent
            if parent_ref is not None and checkpoint.lineage_id != parent_ref.lineage_id:
                findings.append(Finding("checkpoint_parent_mismatch", lineage.guild,
                                        lineage.board, lineage.lineage_id,
                                        "checkpoint lineage differs from the parent reference"))
            source = by_scope_id.get(LineageRef(checkpoint.guild, checkpoint.board,
                                                checkpoint.lineage_id), [])
            if len(source) != 1:
                findings.append(Finding("checkpoint_source_missing" if not source
                                        else "checkpoint_source_ambiguous", lineage.guild,
                                        lineage.board, lineage.lineage_id,
                                        "checkpoint source lineage does not resolve exactly once"))
            elif source[0].final_revision is None:
                findings.append(Finding("checkpoint_cut_unknown", lineage.guild,
                                        lineage.board, lineage.lineage_id,
                                        "source lineage final cut is not known"))
            elif checkpoint.revision > source[0].final_revision:
                findings.append(Finding("checkpoint_beyond_source_cut", lineage.guild,
                                        lineage.board, lineage.lineage_id,
                                        "checkpoint revision exceeds source final revision"))

    # Iterative color walk over uniquely resolvable same-scope parent edges.
    # A path ending at missing/ambiguous evidence is not called a cycle.
    color: dict[LineageRef, int] = {}
    cycle_nodes: set[LineageRef] = set()
    for start in by_scope_id:
        if color.get(start, 0) != 0 or len(by_scope_id[start]) != 1:
            continue
        path: list[LineageRef] = []
        positions: dict[LineageRef, int] = {}
        current: LineageRef | None = start
        while current is not None and color.get(current, 0) == 0:
            entries = by_scope_id.get(current, [])
            if len(entries) != 1:
                break
            color[current] = 1
            positions[current] = len(path)
            path.append(current)
            parent = entries[0].parent
            if parent is None or (parent.guild, parent.board) != (current.guild, current.board):
                current = None
            elif len(by_scope_id.get(parent, [])) != 1:
                current = None
            else:
                current = parent
        if current is not None and current in positions:
            cycle_nodes.update(path[positions[current]:])
        for node in path:
            color[node] = 2

    for ref in sorted(cycle_nodes, key=lambda item: (item.guild, item.board, item.lineage_id)):
        findings.append(Finding("parent_cycle", ref.guild, ref.board, ref.lineage_id,
                                "parent links form a proven cycle"))
    return findings
