"""Find unittest definitions shadowed by later definitions without importing tests.

Definitions inside conditional suites are treated as belonging to their enclosing
module or class namespace, so mutually exclusive branches are reported as a
possible shadow. Nested functions and classes form separate scopes and are not
inspected as unittest tests. Only test modules matching unittest's ``test*.py``
discovery pattern are scanned.
"""

from __future__ import annotations

import argparse
import ast
import json
import os
from pathlib import Path
import sys


IGNORED_DIRECTORIES = {".git", ".venv", "__pycache__", "build", "dist", "node_modules", "venv"}


def _location(node: ast.AST) -> dict[str, int]:
    return {"line": int(getattr(node, "lineno", 1)), "column": int(getattr(node, "col_offset", 0)) + 1}


def _scope_statements(statements):
    """Yield definitions in this scope, descending through compound statements."""
    for statement in statements:
        if isinstance(statement, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            yield statement
            continue
        if isinstance(statement, (ast.If, ast.For, ast.AsyncFor, ast.While)):
            yield from _scope_statements(statement.body)
            yield from _scope_statements(statement.orelse)
        elif isinstance(statement, (ast.With, ast.AsyncWith)):
            yield from _scope_statements(statement.body)
        elif isinstance(statement, (ast.Try, getattr(ast, "TryStar", ast.Try))):
            yield from _scope_statements(statement.body)
            for handler in statement.handlers:
                yield from _scope_statements(handler.body)
            yield from _scope_statements(statement.orelse)
            yield from _scope_statements(statement.finalbody)
        elif isinstance(statement, ast.Match):
            for case in statement.cases:
                yield from _scope_statements(case.body)


def _unittest_aliases(tree: ast.Module) -> tuple[set[str], set[str]]:
    module_aliases = {"unittest"}
    testcase_aliases = {"TestCase"}
    for statement in tree.body:
        if isinstance(statement, ast.Import):
            for alias in statement.names:
                if alias.name == "unittest":
                    module_aliases.add(alias.asname or "unittest")
        elif isinstance(statement, ast.ImportFrom) and statement.module == "unittest":
            for alias in statement.names:
                if alias.name == "TestCase":
                    testcase_aliases.add(alias.asname or alias.name)
    return module_aliases, testcase_aliases


def _is_testcase_class(node: ast.ClassDef, module_aliases, testcase_aliases, known_classes) -> bool:
    for base in node.bases:
        if isinstance(base, ast.Name):
            if base.id in testcase_aliases or base.id in known_classes:
                return True
        elif isinstance(base, ast.Attribute) and base.attr == "TestCase":
            if isinstance(base.value, ast.Name) and base.value.id in module_aliases:
                return True
    return False


def _scan_tree(tree: ast.Module, relative_path: str) -> list[dict]:
    module_aliases, testcase_aliases = _unittest_aliases(tree)
    module_classes = [item for item in _scope_statements(tree.body) if isinstance(item, ast.ClassDef)]
    known_classes: set[str] = set()
    test_class_nodes: set[int] = set()
    changed = True
    while changed:
        changed = False
        for node in module_classes:
            if id(node) not in test_class_nodes and _is_testcase_class(
                node, module_aliases, testcase_aliases, known_classes
            ):
                test_class_nodes.add(id(node))
                known_classes.add(node.name)
                changed = True

    findings = []

    def repeated(kind, name, nodes):
        previous = {}
        for node in nodes:
            if name(node) in previous:
                findings.append({
                    "kind": kind,
                    "name": name(node),
                    "path": relative_path,
                    "first": previous[name(node)],
                    "duplicate": _location(node),
                })
            previous[name(node)] = _location(node)

    test_class_names = {node.name for node in module_classes if id(node) in test_class_nodes}
    collided_test_classes = [node for node in module_classes if node.name in test_class_names]
    if collided_test_classes:
        repeated("duplicate_test_class", lambda node: node.name, collided_test_classes)

    test_classes = [node for node in module_classes if id(node) in test_class_nodes]

    for class_node in test_classes:
        test_methods = [
            node for node in _scope_statements(class_node.body)
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name.startswith("test")
        ]
        repeated("duplicate_test_method", lambda node: f"{class_node.name}.{node.name}", test_methods)

    return findings


def scan_repository(root: Path) -> list[dict]:
    """Scan unittest source modules below *root*, returning stable relative findings."""
    root = Path(root).resolve()
    findings = []
    for current, directories, files in os.walk(root, followlinks=False):
        directories[:] = sorted(name for name in directories if name not in IGNORED_DIRECTORIES)
        for filename in sorted(files):
            if not filename.startswith("test") or not filename.endswith(".py"):
                continue
            path = Path(current) / filename
            relative = path.relative_to(root).as_posix()
            try:
                source = path.read_text(encoding="utf-8")
            except (OSError, UnicodeError) as error:
                findings.append({"kind": "read_error", "name": "", "path": relative,
                                 "first": {"line": 1, "column": 1}, "duplicate": {"line": 1, "column": 1},
                                 "message": type(error).__name__})
                continue
            try:
                tree = ast.parse(source, filename=relative)
            except SyntaxError as error:
                findings.append({"kind": "syntax_error", "name": "", "path": relative,
                                 "first": {"line": error.lineno or 1, "column": error.offset or 1},
                                 "duplicate": {"line": error.lineno or 1, "column": error.offset or 1},
                                 "message": error.msg})
                continue
            findings.extend(_scan_tree(tree, relative))
    return sorted(findings, key=lambda item: (
        item["path"], item["first"]["line"], item["duplicate"]["line"], item["kind"], item["name"]
    ))


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", nargs="?", type=Path, default=Path.cwd(), help="repository root to scan")
    arguments = parser.parse_args(argv)
    findings = scan_repository(arguments.root)
    if findings:
        print(json.dumps(findings, indent=2, sort_keys=True))
        return 1
    print("No duplicate unittest definitions or syntax errors found.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
