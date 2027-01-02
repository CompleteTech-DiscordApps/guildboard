#!/usr/bin/env python3
"""Find unittest definitions that Python replaces before discovery.

The checker parses source only. It never imports the test modules it examines.
"""

from __future__ import annotations

import argparse
import ast
from dataclasses import dataclass
from pathlib import Path
import sys


SUITES = ("verification", "research", "planning", "release")


@dataclass(frozen=True)
class Definition:
    name: str
    kind: str
    line: int
    column: int
    branch: tuple[tuple[int, int], ...]


@dataclass(frozen=True)
class Finding:
    path: str
    scope: str
    name: str
    first: Definition
    later: Definition
    certainty: str


def _branch_bodies(statement: ast.stmt) -> list[tuple[int, list[ast.stmt]]]:
    """Return statement alternatives and their stable ordinal within a node."""
    if isinstance(statement, ast.If):
        return [(index, body) for index, body in
                ((0, statement.body), (1, statement.orelse)) if body]
    if isinstance(statement, (ast.For, ast.AsyncFor, ast.While)):
        result = [(0, statement.body)]
        if statement.orelse:
            result.append((1, statement.orelse))
        return result
    if isinstance(statement, (ast.With, ast.AsyncWith)):
        return [(0, statement.body)]
    if isinstance(statement, (ast.Try, getattr(ast, "TryStar", ast.Try))):
        result = [(0, statement.body)]
        result.extend((index + 1, handler.body) for index, handler in enumerate(statement.handlers))
        if statement.orelse:
            result.append((len(result), statement.orelse))
        if statement.finalbody:
            result.append((len(result), statement.finalbody))
        return result
    if isinstance(statement, ast.Match):
        return [(index, case.body) for index, case in enumerate(statement.cases) if case.body]
    return []


def _definitions(body: list[ast.stmt], *, kind: str, branch: tuple = ()) -> list[Definition]:
    found: list[Definition] = []
    for statement in body:
        if kind == "test class":
            if isinstance(statement, ast.ClassDef) and _is_test_class(statement):
                found.append(Definition(statement.name, kind, statement.lineno,
                                        statement.col_offset, branch))
        elif isinstance(statement, (ast.FunctionDef, ast.AsyncFunctionDef)):
            if statement.name.startswith("test"):
                found.append(Definition(statement.name, kind, statement.lineno,
                                        statement.col_offset, branch))

        # Walk control-flow suites in the same lexical scope. A nested function
        # or class owns its own namespace and must not contribute here.
        for ordinal, nested_body in _branch_bodies(statement):
            found.extend(_definitions(nested_body, kind=kind,
                                      branch=branch + ((statement.lineno, ordinal),)))
    return found


def _class_methods(node: ast.ClassDef) -> list[Definition]:
    return _definitions(node.body, kind="test method")


def inspect_source(source: str, path: str) -> tuple[list[Finding], str | None]:
    try:
        tree = ast.parse(source, filename=path)
    except (SyntaxError, ValueError) as error:
        line = error.lineno or 1
        return [], f"{path}:{line}: syntax error"

    findings: list[Finding] = []
    module_classes: list[tuple[ast.ClassDef, tuple]] = []
    _collect_all_classes(tree.body, (), module_classes)
    test_class_names = _test_class_names(node for node, _ in module_classes)
    classes = [Definition(node.name, "test class", node.lineno, node.col_offset, branch)
               for node, branch in module_classes
               if _is_test_class(node, test_class_names)]
    findings.extend(_duplicates(classes, path, "module", "test class"))

    # Only classes in the module's lexical scope (including conditional module
    # suites) are considered; nested classes are not unittest module tests.
    class_nodes: list[tuple[ast.ClassDef, tuple]] = []
    _collect_classes(tree.body, (), class_nodes, test_class_names)
    for node, class_branch in class_nodes:
        methods = _class_methods(node)
        # A method inside a conditional suite inherits that condition.
        methods = [Definition(item.name, item.kind, item.line, item.column,
                              class_branch + item.branch) for item in methods]
        findings.extend(_duplicates(methods, path, node.name, "test method"))
    findings.sort(key=lambda item: (item.path, item.first.line, item.later.line,
                                    item.scope, item.name, item.certainty))
    return findings, None


def _collect_all_classes(body: list[ast.stmt], branch: tuple,
                         target: list[tuple[ast.ClassDef, tuple]]) -> None:
    for statement in body:
        if isinstance(statement, ast.ClassDef):
            target.append((statement, branch))
        for ordinal, nested_body in _branch_bodies(statement):
            _collect_all_classes(nested_body, branch + ((statement.lineno, ordinal),), target)


def _collect_classes(body: list[ast.stmt], branch: tuple,
                     target: list[tuple[ast.ClassDef, tuple]],
                     test_class_names: set[str]) -> None:
    for statement in body:
        if isinstance(statement, ast.ClassDef) and _is_test_class(statement, test_class_names):
            target.append((statement, branch))
        for ordinal, nested_body in _branch_bodies(statement):
            _collect_classes(nested_body, branch + ((statement.lineno, ordinal),),
                             target, test_class_names)


def _test_class_names(nodes) -> set[str]:
    classes = list(nodes)
    names = {node.name for node in classes
             if node.name.startswith("Test") or _has_testcase_base(node)}
    changed = True
    while changed:
        changed = False
        for node in classes:
            if node.name not in names and any(
                    isinstance(base, ast.Name) and base.id in names for base in node.bases):
                names.add(node.name)
                changed = True
    return names


def _has_testcase_base(node: ast.ClassDef) -> bool:
    return any((isinstance(base, ast.Name) and base.id == "TestCase") or
               (isinstance(base, ast.Attribute) and base.attr == "TestCase")
               for base in node.bases)


def _is_test_class(node: ast.ClassDef, test_class_names: set[str]) -> bool:
    if node.name.startswith("Test"):
        return True
    return node.name in test_class_names


def _duplicates(definitions: list[Definition], path: str, scope: str,
                kind: str) -> list[Finding]:
    grouped: dict[str, list[Definition]] = {}
    for definition in definitions:
        grouped.setdefault(definition.name, []).append(definition)
    findings = []
    for name, entries in grouped.items():
        entries.sort(key=lambda item: (item.line, item.column))
        for first, later in zip(entries, entries[1:]):
            certainty = "definite" if first.branch == later.branch else "conditional"
            findings.append(Finding(path, scope, name, first, later, certainty))
    return findings


def scan(root: Path, suites: tuple[str, ...] = SUITES) -> tuple[list[Finding], list[str]]:
    findings: list[Finding] = []
    errors: list[str] = []
    paths = sorted({path for suite in suites for path in (root / "tests" / suite).rglob("*.py")})
    for path in paths:
        relative = path.relative_to(root).as_posix()
        try:
            source = path.read_text(encoding="utf-8")
        except (OSError, UnicodeError):
            errors.append(f"{relative}: unreadable source")
            continue
        result, error = inspect_source(source, relative)
        findings.extend(result)
        if error:
            errors.append(error)
    findings.sort(key=lambda item: (item.path, item.first.line, item.later.line,
                                    item.scope, item.name))
    return findings, errors


def _format(finding: Finding) -> str:
    first = finding.first
    later = finding.later
    return (f"{finding.path}: {finding.certainty} overwrite of {finding.name} "
            f"in {finding.scope} ({first.line}:{first.column + 1} -> "
            f"{later.line}:{later.column + 1})")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[2])
    args = parser.parse_args(argv)
    root = args.root.resolve()
    findings, errors = scan(root)
    for error in errors:
        print(f"ERROR {error}")
    for finding in findings:
        print(_format(finding))
    print(f"Scanned {sum(1 for suite in SUITES if (root / 'tests' / suite).is_dir())} suites; "
          f"{len(findings)} shadow pair(s); {len(errors)} source error(s)")
    return 1 if errors else 0


if __name__ == "__main__":
    raise SystemExit(main())
