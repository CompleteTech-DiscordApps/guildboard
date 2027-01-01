# Review two local trees under ADR 0003

From a trusted checkout with Python 3.11+ on Linux, point the companion at
two stable trees with the [architecture gate](../architecture-controls/README.md)
already installed. Use the reviewed tree as the base. Keep generated files out
of the boundary directories and pause builds during the comparison.

```sh
python3 -I -B scripts/architecture-controls/review_delta.py --base ../reviewed --current ../proposed
```

Use `.` for the working directory. An empty `--base` or `--current` value
stops the comparison. The companion uses its sibling `check.py` to validate
both trees and also requires a nonempty `boundary` on every decision revision,
including removed revisions. It reads local files only. It writes no baselines,
decisions or pins. It cannot authenticate the trees or take an atomic snapshot.

## Work through a change

This example compares the collaboration sequencer change with its parent.
It needs Git, tar and both commits in local history. The example extracts
disposable trees and cleans them up on exit.

```sh
python3 -I -B - <<'PY'
from pathlib import Path
from subprocess import run
from sys import executable
from tempfile import TemporaryDirectory

revision = "28405745525c46563f8ecd8ef69562e6bf8938ea"
with TemporaryDirectory() as directory:
    base, current = Path(directory) / "base", Path(directory) / "current"
    for tree, ref in [(base, revision + "^"), (current, revision)]:
        tree.mkdir()
        archive = run(["git", "archive", ref], check=True, capture_output=True)
        run(["tar", "-x", "-C", tree], input=archive.stdout, check=True)
    run([executable, "-I", "-B", "scripts/architecture-controls/review_delta.py",
         "--base", base, "--current", current], check=True)
PY
```

Expect three rows under `changes` and an empty `history`. Each row gives the
full old and new SHA-256 digests. A missing side is `null`. A rename appears
as a removal and an addition.

| Path under `packages/collaboration/` | Change | Matching decision |
| --- | --- | --- |
| `src/sequencer.ts` | Modified | DEC-0116 revision 1 |
| `test/sequencer.test.ts` | Added | DEC-0117 revision 1 |
| `test/wiring.test.ts` | Modified | DEC-0118 revision 1 |

For DEC-0116, compare the source diff with the rationale and alternatives
in `docs/architecture-controls/decisions.json`. Check retry behavior against
[ADR 0200](../adr/0200-realtime-protocol-and-contracts.md) in `controls`.
In `test_evidence`, open `packages/collaboration/test/sequencer.test.ts` and
check how the retry test handles loss of read access. Only decisions matching
the path **and both digests** appear. A higher revision alone cannot cover a
different transition.

## Interpret the result

- Exit 0 means structural validation succeeded. Read `history` even when
  `changes` is empty. It lists changed fields or removals by base decision ID
  and revision. Adding a revision preserves history only if the old record
  stays intact. Two empty lists mean no boundary delta or historical edits.
- An invalid comparison exits 1 with a diagnostic on stderr. Check the tree
  paths, baselines, trace, unique revisions, evidence files and exact digest
  coverage with the installed gate. Discard interrupted output (exit 130 for
  Ctrl+C) and rerun against stable trees.
- `semantic_review_required` stays true. The tool never runs the cited tests.
  [ADR 0003](../adr/0003-architecture-change-controls.md) still requires
  independent review of the actual changes, evidence and downstream effects.

Run the focused offline tests from the repository root.

```sh
python3 -I -B -m unittest discover -s tests/architecture-controls -p test_review_delta.py -v
```
