#!/usr/bin/env python3
"""List ADR 0003 review work for two stable local trees without writing either."""
import argparse
import json
from pathlib import Path
import runpy
import sys
from types import SimpleNamespace


# Load only the installed sibling, even under python -I. Running the source
# directly also avoids creating a bytecode cache in the reviewer's checkout.
CHECKER = Path(__file__).resolve().with_name("check.py")
DECISIONS = "docs/architecture-controls/decisions.json"


def index_by_revision(document):
    # The checker has already rejected duplicate (id, revision) pairs.
    return {(r["id"], r["revision"]): r for r in document["records"]}


def history_changes(previous, proposed):
    history = []
    for identity, before in sorted(previous.items()):
        after = proposed.get(identity)
        if before == after:
            continue
        entry = {"id": before["id"], "revision": before["revision"],
                 "boundary": before["boundary"], "change": "removed"}
        if after is not None:
            entry["change"] = "changed"
            entry["changed_fields"] = sorted(k for k in before if before[k] != after[k])
            if before["boundary"] != after["boundary"]:
                entry["current_boundary"] = after["boundary"]
        history.append(entry)
    return history


def boundary_changes(old, new, proposed):
    changes = {}
    for path in sorted(old.keys() | new.keys()):
        before, after = old.get(path), new.get(path)
        if before == after:
            continue
        kind = "modified"
        if before is None:
            kind = "added"
        elif after is None:
            kind = "removed"
        changes[path] = {
            "path": path, "change": kind, "old_sha256": before, "new_sha256": after,
            "decisions": [],
        }

    for (decision_id, revision), record in sorted(proposed.items()):
        row = changes.get(record["boundary"])
        if row is None or (row["old_sha256"], row["new_sha256"]) != (
                record["old_sha256"], record["new_sha256"]):
            continue
        row["decisions"].append({
            "id": decision_id, "revision": revision,
            "controls": sorted(record["controls"]),
            "test_evidence": sorted(record["test_evidence"]),
        })
    return list(changes.values())


def compare(gate, base, current):
    def inputs(root):
        return gate.baseline(root), gate.load(root, DECISIONS)

    old, previous = inputs(base)
    new, proposed = inputs(current)
    # check() validates records and trace only on its current side. Validate
    # the base against itself before using its records as historical evidence.
    gate.check(base, base, old=old)
    count = gate.check(base, current, old=old)

    # The checker returns a count, not the objects it validated. Refuse a
    # report if the inputs changed across those reads.
    gate.require(inputs(base) == (old, previous) and inputs(current) == (new, proposed),
                 "inputs changed during comparison")
    # The gate checks the boundary type but the schema also requires minLength 1.
    for side, document in (("base", previous), ("current", proposed)):
        gate.require(all(record["boundary"] for record in document["records"]),
                     f"empty decision boundary in {side}")
    previous = index_by_revision(previous)
    proposed = index_by_revision(proposed)
    changes = boundary_changes(old, new, proposed)
    gate.require(len(changes) == count and all(c["decisions"] for c in changes),
                 "inconsistent boundary comparison")
    return {
        "status": "valid",
        "semantic_review_required": True,
        "changes": changes,
        "history": history_changes(previous, proposed),
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", required=True, help="reviewed local tree")
    parser.add_argument("--current", required=True, help="proposed local tree")
    args = parser.parse_args(argv)
    try:
        gate = SimpleNamespace(**runpy.run_path(str(CHECKER)))
        try:
            # Path("") would silently select the working directory.
            gate.require(args.base != "", "empty --base path")
            gate.require(args.current != "", "empty --current path")
            report = compare(gate, Path(args.base), Path(args.current))
        except gate.Invalid as error:
            # Discard untrusted paths, JSON keys and OS details in diagnostics.
            reason = str(error).partition(":")[0]
            if reason.startswith("cannot safely read "):
                reason = "cannot safely read input or evidence"
            print("Invalid comparison:", reason, file=sys.stderr)
            return 1
        print(json.dumps(report, indent=2))
        return 0
    except KeyboardInterrupt:
        print("Invalid comparison: interrupted", file=sys.stderr)
        return 130
    except (OSError, ValueError, KeyError, TypeError, RecursionError):
        print("Invalid comparison: unavailable or malformed input", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
