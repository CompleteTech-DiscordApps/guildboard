"""Print blank local-fixture observation forms from the T7 scenarios.

From the repository root: python3 scripts/verification/t7_case_worksheet.py > docs/verification/forms.md
Optionally supply a scenario document path as the sole argument. No browser or
external service is contacted; output is written only after validation succeeds.
"""

import argparse
from pathlib import Path
import re
import sys

DEFAULT_SOURCE = Path(__file__).resolve().parents[2] / "docs/verification/t7-accessibility-scenarios.md"
METHODS = {"K": "keyboard", "SR": "screen reader", "P": "single pointer"}
REQUIRED_FIELDS = (
    "Case ID / input method:",
    "Date and tester:",
    "Fixture path and full git revision / dirty state or artifact hash:",
    "OS and version; device and physical input:",
    "Browser and exact version; viewport CSS dimensions and zoom:",
    "Screen reader / assistive technology and exact version, mode and settings (or none):",
    "Reduced-motion setting, if relevant:",
    "Host: local fixture or Discord client (platform and exact version):",
    "Starting state / query:",
    "Steps actually performed:",
    "Expected focus, name, status and accepted state:",
    "Observed focus, name, exact announcement and accepted state:",
    "Outcome: PASS / FAIL / BLOCKED / NOT RUN",
    "Defect link, severity, owner and reproduction evidence (redacted):",
)


def section(document, heading):
    match = re.search(r"^## " + re.escape(heading) + r"\s*\n(.*?)(?=^## |\Z)",
                      document, re.MULTILINE | re.DOTALL)
    if not match:
        raise ValueError(f"Missing section: {heading}")
    return match.group(1).strip()


def parse_document(document):
    setup = section(document, "Setup and recording")
    if not setup:
        raise ValueError("Missing setup instructions")
    tasks = section(document, "Tasks and expected results")
    lines = tasks.splitlines()
    try:
        header = lines.index("| ID | Start, actions and expected result | Source to check |")
    except ValueError as error:
        raise ValueError("Missing task table") from error
    if header + 1 >= len(lines) or not re.fullmatch(r"\|(?:\s*-+\s*\|){3}", lines[header + 1]):
        raise ValueError("Malformed task table header")
    trials = []
    seen = set()
    table_ended = False
    for line in lines[header + 2:]:
        row = line.strip()
        if not row.startswith("|"):
            table_ended = True
            # A pipe or task label after the table signals a broken row or an
            # interrupted table, rather than prose following a complete table.
            if "|" in row or re.match(r"(?:K|SR|P)[0-9]+\s*(?:/|:)", row):
                raise ValueError("Malformed or interrupted task table")
            continue
        if table_ended or not row.endswith("|"):
            raise ValueError("Malformed or interrupted task table")
        cells = [cell.strip() for cell in row[1:-1].split("|")]
        if len(cells) != 3 or not all(cells):
            raise ValueError("Malformed task row or missing instructions")
        label, instructions, _source = cells
        ids, separator, description = label.partition(":")
        if not separator or not description.strip():
            raise ValueError("Missing task description")
        for trial_id in ids.split("/"):
            trial_id = trial_id.strip()
            match = re.fullmatch(r"(K|SR|P)([1-9][0-9]*)", trial_id)
            if not match:
                raise ValueError(f"Unrecognized trial ID: {trial_id}")
            if trial_id in seen:
                raise ValueError(f"Duplicate trial ID: {trial_id}")
            seen.add(trial_id)
            trials.append((trial_id, label, instructions))
    if not trials:
        raise ValueError("No task rows")
    evidence = section(document, "Evidence form")
    match = re.search(r"^```text\s*\n(.*?)^```\s*$", evidence, re.MULTILINE | re.DOTALL)
    if not match:
        raise ValueError("Missing evidence template")
    template = match.group(1).strip()
    if tuple(template.splitlines()) != REQUIRED_FIELDS:
        raise ValueError("Missing or altered evidence template fields")
    return trials, setup, template


def render(document):
    trials, setup, template = parse_document(document)
    forms = ["# T7 local fixture observation forms\n"]
    for trial_id, label, instructions in trials:
        prefix = re.match(r"[A-Z]+", trial_id).group()
        forms.append(
            f"## {trial_id} — {METHODS[prefix]}\n\n"
            f"### Setup and recording\n\n{setup}\n\n"
            f"### Task: {label}\n\n{instructions}\n\n"
            f"### Evidence\n\n```text\n{template}\n```\n"
        )
    return "\n".join(forms)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", nargs="?", type=Path, default=DEFAULT_SOURCE)
    args = parser.parse_args()
    try:
        result = render(args.source.read_text(encoding="utf-8"))
    except (OSError, UnicodeError, ValueError) as error:
        print(f"Cannot generate worksheets: {error}", file=sys.stderr)
        return 1
    sys.stdout.write(result)
    return 0


if __name__ == "__main__":
    sys.exit(main())
