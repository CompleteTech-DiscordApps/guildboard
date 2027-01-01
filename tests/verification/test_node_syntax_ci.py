"""Offline checks for the first party Node syntax lane."""

from pathlib import Path
from contextlib import redirect_stderr
from io import StringIO
import subprocess
import sys
import tempfile
import unittest
import os
import shutil
from unittest.mock import patch

from scripts.verification import node_syntax_ci as lane


class NodeSyntaxLaneTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)

    def write(self, relative, content="export const ok = true;\n"):
        path = self.root / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")
        return path

    def test_scan_is_sorted_and_excludes_dependencies_generated_and_jsx(self):
        expected = [
            self.write("scripts/a.js"),
            self.write("scripts/nested b.mjs"),
            self.write("scripts/z.cjs", "module.exports = 1;\n"),
        ]
        for relative in (
            "node_modules/pkg/dep.js",
            "vendor/pkg/vendor.js",
            "dist/bundle.js",
            "build/output.js",
            "coverage/report.js",
            "generated/table.js",
            "__generated__/schema.js",
            ".github/action.js",
        ):
            self.write(relative)
        self.write("apps/ui/component.jsx", "export default () => <div />;\n")
        self.write("apps/ui/component.tsx", "export default () => <div />;\n")
        self.write("notes.txt", "not javascript\n")

        self.assertEqual(lane.source_files(self.root), expected)

    def test_nearest_package_context_is_used_for_nested_package_boundary(self):
        outer = self.write("package.json", '{"type":"module"}\n')
        module = self.write("src/module.mjs")
        nested = self.write("packages/legacy/package.json", '{"type":"commonjs"}\n')
        commonjs = self.write("packages/legacy/entry.js", "module.exports = 1;\n")

        self.assertEqual(lane.nearest_package_context(module, self.root), self.root)
        self.assertEqual(
            lane.nearest_package_context(commonjs, self.root), nested.parent
        )
        self.assertTrue(outer.exists())

    def test_native_module_commonjs_and_paths_with_spaces_keep_extension_and_context(self):
        self.write("package.json", '{"type":"module"}\n')
        module = self.write("src/module with spaces.mjs", "export const value = 1;\n")
        self.write("packages/legacy/package.json", '{"type":"commonjs"}\n')
        commonjs = self.write(
            "packages/legacy/entry point.js", "module.exports = 1;\n"
        )
        calls = []

        def run(command, *, cwd, capture_output, text, check):
            calls.append((command, cwd, capture_output, text, check))
            return subprocess.CompletedProcess(command, 0, "", "")

        count, failures = lane.check_sources(self.root, "node-24", runner=run)

        self.assertEqual(count, 2)
        self.assertEqual(failures, [])
        by_path = {Path(call[0][2]): call for call in calls}
        module_call = by_path[module]
        commonjs_call = by_path[commonjs]
        self.assertEqual(module_call[0], ["node-24", "--check", str(module)])
        self.assertEqual(module_call[1], self.root)
        self.assertEqual(commonjs_call[0], ["node-24", "--check", str(commonjs)])
        self.assertEqual(commonjs_call[1], commonjs.parent)
        self.assertTrue(all(call[2:] == (True, True, False) for call in calls))

    def test_nonzero_children_report_every_failing_path_and_output(self):
        bad_one = self.write("bad first.mjs", "export const = ;\n")
        bad_two = self.write("nested/bad.js", "export const = ;\n")

        def run(command, **kwargs):
            message = f"syntax error in {Path(command[2]).name}"
            return subprocess.CompletedProcess(command, 1, "stdout detail\n", message)

        count, failures = lane.check_sources(self.root, "node-24", runner=run)

        self.assertEqual(count, 2)
        self.assertEqual([failure[0] for failure in failures], [bad_one, bad_two])
        for path, diagnostic in failures:
            with self.subTest(path=path):
                self.assertIn("stdout detail", diagnostic)
                self.assertIn("syntax error", diagnostic)

    def test_real_node_checks_module_commonjs_and_invalid_syntax_without_running(self):
        node = os.environ.get("NODE_BINARY") or shutil.which("node")
        self.assertIsNotNone(node, "Node 24 must be available on PATH for this test")
        self.write("package.json", '{"type":"module"}\n')
        module = self.write("src/native module.mjs", "export const value = 1;\n")
        commonjs = self.write("legacy/entry.cjs", "module.exports = 1;\n")
        side_effect = self.write(
            "browser probe.cjs",
            "require('node:fs').writeFileSync('unexpected-execution', 'ran');\n",
        )
        invalid = self.write("browser probe.js", "export const = ;\n")

        count, failures = lane.check_sources(self.root, node)

        self.assertEqual(count, 4)
        self.assertEqual([path for path, _ in failures], [invalid])
        self.assertIn("SyntaxError", failures[0][1])
        self.assertTrue(module.exists())
        self.assertTrue(commonjs.exists())
        self.assertFalse((self.root / "unexpected-execution").exists())
        self.assertTrue(side_effect.exists())

    def test_cli_prints_every_failing_relative_path(self):
        first = self.write("scripts/first.js")
        second = self.write("tests/second.cjs")
        output = StringIO()
        with patch.object(
            lane, "check_sources",
            return_value=(2, [(first, "first error"), (second, "second error")]),
        ), redirect_stderr(output):
            status = lane.main(["--root", str(self.root), "--node", "node-24"])

        self.assertNotEqual(status, 0)
        self.assertIn("FAIL scripts/first.js", output.getvalue())
        self.assertIn("FAIL tests/second.cjs", output.getvalue())
        self.assertIn("first error", output.getvalue())
        self.assertIn("second error", output.getvalue())

    def test_empty_scan_fails_closed_in_cli(self):
        result = subprocess.run(
            [sys.executable, "-B", str(Path(lane.__file__).resolve()),
             "--root", str(self.root), "--node", "node-24"],
            cwd=self.root, capture_output=True, text=True, encoding="utf-8", timeout=15,
        )

        self.assertNotEqual(result.returncode, 0)
        self.assertIn("no JavaScript source files found", result.stdout + result.stderr)

    def test_workflow_is_pinned_read_only_and_runs_launcher_before_scan(self):
        repo = Path(__file__).resolve().parents[2]
        workflow = (repo / ".github/workflows/node-syntax-ci.yml").read_text(
            encoding="utf-8"
        )
        self.assertIn("contents: read", workflow)
        self.assertIn("persist-credentials: false", workflow)
        self.assertIn("3d3c42e5aac5ba805825da76410c181273ba90b1", workflow)
        self.assertIn("8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce", workflow)
        self.assertIn("node-version: '24'", workflow)
        test_command = "python3 -B -m unittest discover -s tests/verification -p test_node_syntax_ci.py -v"
        scan_command = "python3 -B scripts/verification/node_syntax_ci.py"
        self.assertLess(workflow.index(test_command), workflow.index(scan_command))


if __name__ == "__main__":
    unittest.main()
