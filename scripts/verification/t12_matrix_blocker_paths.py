#!/usr/bin/env python3
"""Report declared native prerequisite paths for the T12 release matrix."""
import json
import sys
from collections import deque
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from scripts.verification import t12_regression_matrix as regression

MANIFEST = "planning/guildboard-backlog.json"


def _unique(pairs):
    result = dict(pairs)
    if len(result) != len(pairs):
        raise ValueError("duplicate JSON key")
    return result


def load_manifest(root):
    return json.loads((root / MANIFEST).read_text(encoding="utf-8"), object_pairs_hook=_unique)


def _cycle_key(cycle):
    ring = cycle[:-1]
    rotations = [tuple(ring[index:] + ring[:index]) for index in range(len(ring))]
    canonical = min(rotations)
    return canonical + (canonical[0],)


def _reachable(start, graph):
    pending = [start]
    found = set()
    while pending:
        current = pending.pop()
        if current in found:
            continue
        found.add(current)
        pending.extend(graph.get(current, ()))
    return found


def _shortest_chain(start, target, graph):
    """Return the lexicographically deterministic shortest path, including endpoints."""
    pending = deque([(start, (start,))])
    best_depth = {start: 0}
    while pending:
        current, path = pending.popleft()
        if current == target:
            return list(path)
        for following in sorted(graph.get(current, ())):
            depth = len(path)
            if depth < best_depth.get(following, float("inf")):
                best_depth[following] = depth
                pending.append((following, path + (following,)))
    return None


def _cycles(nodes, graph):
    """Find and normalize every directed cycle reachable in the selected graph."""
    found = set()

    # Make each cycle start at its lexicographically smallest node. Unlike a
    # global visited set, path-local membership still finds cycles closed by a
    # cross-edge after an earlier traversal has finished.
    ordered = sorted(nodes)
    for start in ordered:
        path = [start]
        on_path = {start}

        def visit(node):
            for child in sorted(graph.get(node, ())):
                if child not in nodes or child < start:
                    continue
                if child == start:
                    found.add(_cycle_key(path + [start]))
                elif child not in on_path:
                    path.append(child)
                    on_path.add(child)
                    visit(child)
                    on_path.remove(child)
                    path.pop()

        visit(start)
    return [list(cycle) for cycle in sorted(found)]


def analyze(audit, manifest):
    """Resolve audited gate dependencies against manifest IDs without reading status fields."""
    items = manifest["items"]
    by_id = {item["id"]: item for item in items}
    if len(by_id) != len(items):
        raise ValueError("duplicate manifest issue identity")

    graph = {}
    for item in items:
        dependencies = item["dependencies"]
        if not isinstance(dependencies, list) or any(not isinstance(dep, str) for dep in dependencies):
            raise ValueError(f"invalid dependency list for {item['id']}")
        if len(dependencies) != len(set(dependencies)):
            raise ValueError(f"duplicate dependency reference for {item['id']}")
        graph[item["id"]] = dependencies

    gates = []
    dependency_gates = {}
    for gate_id, gate_report in sorted(audit["gates"].items()):
        direct = sorted(gate_report["prerequisites"])
        nodes = _reachable(gate_id, graph)
        closure = (nodes & by_id.keys()) - {gate_id}
        missing = sorted(
            { (parent, child) for parent in nodes
              for child in graph.get(parent, ()) if child not in by_id }
        )
        rows_by_issue = {}
        for row in audit["rows"]:
            rows_by_issue.setdefault(row["issueId"], []).append(
                {"row": row["id"], "environment": row["environment"]}
            )
        prerequisites = []
        for issue_id in sorted(closure):
            dependency_gates.setdefault(issue_id, []).append(gate_id)
            prerequisites.append({
                "id": issue_id,
                "chain": _shortest_chain(gate_id, issue_id, graph),
                "rowEnvironments": sorted(rows_by_issue.get(issue_id, []),
                                           key=lambda row: (row["row"], row["environment"])),
            })
        gates.append({
            "id": gate_id,
            "issueNumber": gate_report["issue"],
            "directDependencies": direct,
            "transitiveDependencies": sorted(closure),
            "prerequisites": prerequisites,
            "missingReferences": [{"from": parent, "id": child} for parent, child in missing],
            "cycles": _cycles(nodes, graph),
        })

    shared = [
        {"id": issue_id, "gates": sorted(set(gate_ids))}
        for issue_id, gate_ids in sorted(dependency_gates.items()) if len(set(gate_ids)) > 1
    ]
    return {
        "schemaVersion": 1,
        "source": "t12_regression_matrix.audit",
        "relationshipMeaning": "Declared manifest dependencies; issue status is not evaluated.",
        "gates": gates,
        "sharedDependencies": shared,
    }


def main():
    try:
        # This report must be able to diagnose missing manifest edges. Keep the
        # regression audit's strict default for its own CLI and callers.
        audit = regression.audit(ROOT, regression.load(ROOT, regression.MATRIX),
                                 allow_missing_dependencies=True)
        report = analyze(audit, load_manifest(ROOT))
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as error:
        print(f"Invalid matrix blocker paths: {error}", file=sys.stderr)
        return 1
    print(json.dumps(report, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
