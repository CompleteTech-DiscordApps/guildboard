"""Exercise the review CLI on small, disposable trees with the installed gate."""
from contextlib import redirect_stderr, redirect_stdout
import hashlib
import io
import json
from pathlib import Path
import runpy
import shutil
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest import mock


ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts/architecture-controls/review_delta.py"
GATE = runpy.run_path(str(SCRIPT.with_name("check.py")))
BASELINE = "docs/architecture-controls/baseline.json"
DECISIONS = "docs/architecture-controls/decisions.json"
TRACE = "docs/architecture-controls/traceability.json"
ORIGINAL = "packages/example.txt"
ADDITION = "apps/other.txt"


def digest(data):
    return None if data is None else hashlib.sha256(data).hexdigest()


def decision(number, revision, path, old, new):
    return {
        "id": f"DEC-{number:04d}", "revision": revision, "boundary": path,
        "old_sha256": digest(old), "new_sha256": digest(new),
        "rationale": "Explain the synthetic transition.",
        "alternatives": ["Keep the previous interface."],
        "controls": ["docs/control.txt", "docs/architecture.md"],
        "test_evidence": ["tests/example.txt"],
    }


def save(root, name, value):
    (root / name).write_text(json.dumps(value), encoding="utf-8")


def fixture_baseline(root):
    save(root, BASELINE, {"version": 1, "boundaries": GATE["inventory"](root)})


def snapshot(root):
    return {p.relative_to(root): (p.stat().st_mtime_ns, p.read_bytes())
            for p in root.rglob("*") if p.is_file()}


class ReviewDeltaTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.base = Path(tmp.name) / "base"
        self.current = Path(tmp.name) / "current"
        # Keep the real trace and its canonical fixtures. No checkout or Git copy.
        trace = GATE["load"](ROOT, TRACE)
        names = {*GATE["FIXED"], TRACE}
        for catalog in ("interfaces", "controls"):
            for entry in trace[catalog].values():
                names.update(entry["evidence"])
        for name in names:
            data = GATE["read"](ROOT, name)
            target = self.base / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
        (self.base / ORIGINAL).write_bytes(b"initial")
        (self.base / "docs/control.txt").write_bytes(b"control")
        (self.base / "tests").mkdir()
        (self.base / "tests/example.txt").write_bytes(b"example")
        self.first = decision(1, 1, ORIGINAL, None, b"initial")
        save(self.base, DECISIONS, {"version": 1, "records": [self.first]})
        fixture_baseline(self.base)
        shutil.copytree(self.base, self.current)

    def propose(self, *records):
        save(self.current, DECISIONS, {"version": 1, "records": list(records)})
        fixture_baseline(self.current)

    def invoke(self, *, base=None, current=None):
        before = snapshot(self.base.parent)
        result = subprocess.run(
            [sys.executable, "-I", "-B", str(SCRIPT),
             "--base", self.base if base is None else base,
             "--current", self.current if current is None else current],
            cwd=self.current, capture_output=True, text=True, timeout=15,
        )
        self.assertEqual(before, snapshot(self.base.parent))
        self.assertNotIn(str(self.base.parent), result.stdout + result.stderr)
        return result

    def report(self, **paths):
        result = self.invoke(**paths)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stderr, "")
        data = json.loads(result.stdout)
        self.assertEqual(data["status"], "valid")
        self.assertIs(data["semantic_review_required"], True)
        return data

    def invalid(self, **paths):
        result = self.invoke(**paths)
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertEqual(result.stdout, "")
        self.assertIn("invalid comparison", result.stderr.lower())
        self.assertNotIn("Traceback", result.stderr)

    def test_empty_tree_arguments_are_invalid(self):
        for base, current in (("", "."), (".", "")):
            with self.subTest(base=base, current=current):
                self.invalid(base=base, current=current)

    def test_explicit_working_directory_is_valid(self):
        data = self.report(base=".", current=".")
        self.assertEqual(data["changes"], [])
        self.assertEqual(data["history"], [])

    def test_empty_and_untrusted_tree_checker(self):
        for root in (self.base, self.current):
            other = root / "scripts/architecture-controls/check.py"
            other.parent.mkdir(parents=True)
            other.write_bytes(b"raise AssertionError('unexpected checker')")
        data = self.report()
        self.assertEqual(data["changes"], [])
        self.assertEqual(data["history"], [])

    def test_addition(self):
        (self.current / ADDITION).write_bytes(b"new")
        self.propose(self.first, decision(2, 1, ADDITION, None, b"new"))
        self.assertEqual(self.report()["changes"], [{
            "path": ADDITION, "change": "added",
            "old_sha256": None, "new_sha256": digest(b"new"),
            "decisions": [{"id": "DEC-0002", "revision": 1,
                           "controls": ["docs/architecture.md", "docs/control.txt"],
                           "test_evidence": ["tests/example.txt"]}],
        }])

    def test_removal(self):
        (self.current / ORIGINAL).unlink()
        self.propose(self.first, decision(1, 2, ORIGINAL, b"initial", None))
        row, = self.report()["changes"]
        self.assertEqual((row["path"], row["change"]), (ORIGINAL, "removed"))
        self.assertEqual(row["old_sha256"], digest(b"initial"))
        self.assertIsNone(row["new_sha256"])
        self.assertEqual([r["revision"] for r in row["decisions"]], [2])

    def test_rename_requires_both_paths_and_has_stable_output(self):
        (self.current / ORIGINAL).rename(self.current / ADDITION)
        remove = decision(1, 2, ORIGINAL, b"initial", None)
        add = decision(2, 1, ADDITION, None, b"initial")
        self.propose(self.first, remove)
        self.invalid()
        self.propose(remove, self.first, add)
        first = self.invoke()
        self.assertEqual(first.returncode, 0, first.stderr)
        self.propose(add, remove, self.first)
        self.assertEqual(first.stdout, self.invoke().stdout)
        rows = json.loads(first.stdout)["changes"]
        self.assertEqual([(r["path"], r["change"]) for r in rows],
                         [(ADDITION, "added"), (ORIGINAL, "removed")])

    def test_same_path_lists_all_and_only_exact_transitions(self):
        (self.current / ORIGINAL).write_bytes(b"updated")
        match = decision(1, 2, ORIGINAL, b"initial", b"updated")
        wrong_old = decision(1, 3, ORIGINAL, b"other", b"updated")
        wrong_new = decision(1, 4, ORIGINAL, b"initial", b"other")
        self.propose(self.first, wrong_old, wrong_new, dict(match, boundary=ADDITION))
        self.invalid()
        self.propose(dict(match, revision=10), self.first, wrong_old, wrong_new, match)
        data = self.report()
        self.assertEqual(data["history"], [])
        row, = data["changes"]
        self.assertEqual(row["change"], "modified")
        self.assertEqual((row["old_sha256"], row["new_sha256"]),
                         (digest(b"initial"), digest(b"updated")))
        self.assertEqual([r["revision"] for r in row["decisions"]], [2, 10])

    def test_changed_and_removed_history_without_boundary_delta(self):
        other = decision(3, 1, ADDITION, b"prior", None)
        save(self.base, DECISIONS, {"version": 1, "records": [other, self.first]})
        self.propose(dict(self.first, rationale="Changed", controls=["docs/control.txt"]),
                     dict(other, revision=2))
        data = self.report()
        self.assertEqual(data["changes"], [])
        self.assertEqual(data["history"], [
            {"id": "DEC-0001", "revision": 1, "change": "changed", "boundary": ORIGINAL,
             "changed_fields": ["controls", "rationale"]},
            {"id": "DEC-0003", "revision": 1, "change": "removed", "boundary": ADDITION},
        ])

    def test_repurposed_revision_is_also_a_history_change(self):
        (self.current / ADDITION).write_bytes(b"new")
        self.propose(decision(1, 1, ADDITION, None, b"new"))
        data = self.report()
        self.assertEqual(data["changes"][0]["path"], ADDITION)
        entry, = data["history"]
        self.assertEqual(entry["boundary"], ORIGINAL)
        self.assertEqual(entry["current_boundary"], ADDITION)
        self.assertEqual(entry["changed_fields"], ["boundary", "new_sha256"])

    def test_duplicate_identity_is_invalid_in_either_tree(self):
        for root in (self.base, self.current):
            with self.subTest(root=root.name):
                save(root, DECISIONS, {"version": 1, "records": [
                    self.first, dict(self.first, boundary=ADDITION)]})
                self.invalid()
                save(root, DECISIONS, {"version": 1, "records": [self.first]})

    def test_removed_revision_with_empty_boundary_is_invalid(self):
        save(self.base, DECISIONS, {"version": 1, "records": [dict(self.first, boundary="")]})
        (self.current / ORIGINAL).write_bytes(b"updated")
        self.propose(decision(1, 2, ORIGINAL, b"initial", b"updated"))
        self.invalid()

    def test_new_revision_with_empty_boundary_is_invalid(self):
        self.propose(self.first, decision(2, 1, "", None, b"new"))
        self.invalid()

    def test_malformed_records_and_missing_evidence_are_invalid(self):
        for payload in (b"{", b'{"version":1,"records":[],"records":[]}',
                        json.dumps({"version": 1, "records": [dict(
                            self.first, test_evidence=["tests/missing"])]}).encode()):
            with self.subTest(payload=payload):
                (self.current / DECISIONS).write_bytes(payload)
                self.invalid()

    def test_invalid_trace_and_stale_baselines(self):
        for root in (self.base, self.current):
            for name in (TRACE, ORIGINAL):
                with self.subTest(root=root.name, name=name):
                    path = root / name
                    original = path.read_bytes()
                    path.write_bytes(b"{}")
                    self.invalid()
                    path.write_bytes(original)

    def test_unsafe_boundary_is_invalid(self):
        (self.current / ADDITION).symlink_to(self.current / ORIGINAL)
        self.invalid()

    def test_unavailable_base_is_invalid(self):
        self.base = self.base.parent / "absent"
        self.invalid()

    def test_history_changed_during_validation_is_invalid(self):
        def check_then_change(base, current, **kwargs):
            count = GATE["check"](base, current, **kwargs)
            if current == self.current:
                save(current, DECISIONS, {"version": 1, "records": []})
            return count

        compare = runpy.run_path(str(SCRIPT))["compare"]
        gate = SimpleNamespace(**dict(GATE, check=check_then_change))
        with self.assertRaisesRegex(gate.Invalid, "inputs changed"):
            compare(gate, self.base, self.current)

    def test_interrupt_emits_no_report_and_leaves_trees_untouched(self):
        main = runpy.run_path(str(SCRIPT))["main"]
        before = snapshot(self.base.parent)
        out, err = io.StringIO(), io.StringIO()
        checker = dict(GATE, check=mock.Mock(side_effect=KeyboardInterrupt))
        with mock.patch.object(runpy, "run_path", return_value=checker), \
                redirect_stdout(out), redirect_stderr(err):
            code = main(["--base", str(self.base), "--current", str(self.current)])
        self.assertEqual(code, 130)
        self.assertEqual(out.getvalue(), "")
        self.assertIn("interrupted", err.getvalue())
        self.assertEqual(before, snapshot(self.base.parent))


if __name__ == "__main__":
    unittest.main()
