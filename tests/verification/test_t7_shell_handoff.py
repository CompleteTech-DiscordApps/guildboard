"""Source checks for the T7 shell walkthrough and its cited decision branches."""

import re
import unittest
from pathlib import Path
from urllib.parse import unquote


ROOT = Path(__file__).resolve().parents[2]
DOC = ROOT / "docs/verification/t7-shell-handoff.md"
T7 = ROOT / "docs/workstreams/T7.md"
T0 = ROOT / "docs/specifications/GB-T0-S1-system-contract.md"
FIXTURE = ROOT / "research-fixtures/t7-shell/index.html"


def heading_slug(title):
    title = re.sub(r"`([^`]*)`", r"\1", title)
    title = re.sub(r"\[([^]]+)\]\([^)]*\)", r"\1", title)
    title = re.sub(r"[^\w\- ]", "", title.lower())
    return re.sub(r"[\s]+", "-", title.strip())


def reference_errors(markdown, base=None):
    base = DOC.parent if base is None else base
    errors = []
    for target in re.findall(r"\[[^]]+\]\(([^)]+)\)", markdown):
        if re.match(r"^[a-zA-Z][a-zA-Z0-9+.-]*:", target) or target.startswith("#"):
            continue
        path_text, _, fragment = target.partition("#")
        path_text = unquote(path_text)
        path = (base / path_text).resolve()
        if not path.is_file():
            errors.append(f"missing target: {target}")
            continue
        if fragment:
            headings = {
                heading_slug(match.group(1))
                for match in re.finditer(r"^#{1,6}\s+(.+?)\s*#*\s*$", path.read_text(encoding="utf-8"), re.M)
            }
            if unquote(fragment) not in headings:
                errors.append(f"missing fragment: {target}")
    return errors


def function_body(source, name, next_name):
    start = source.index(f"function {name}(")
    end = source.index(f"function {next_name}(", start)
    return source[start:end]


class T7ShellHandoffTests(unittest.TestCase):
    def setUp(self):
        self.doc = DOC.read_text(encoding="utf-8")
        self.t7 = re.sub(r"\s+", " ", T7.read_text(encoding="utf-8"))
        self.t0 = re.sub(r"\s+", " ", T0.read_text(encoding="utf-8"))
        self.fixture = FIXTURE.read_text(encoding="utf-8")

    def test_walkthrough_references_resolve(self):
        self.assertEqual(reference_errors(self.doc), [])

    def test_t0_contract_status_and_intended_behavior_are_qualified(self):
        self.assertIn("was adopted under PR #481", self.doc)
        self.assertIn("its pinned header still says “proposed, not accepted", self.doc)
        self.assertIn("It specifies the intended server authority", self.doc)

    def test_broken_reference_is_reported(self):
        errors = reference_errors(self.doc + "\n[broken](not-here.md#missing)\n")
        self.assertIn("missing target: not-here.md#missing", errors)

    def test_invalid_submission_preserves_snapshot_and_focuses_field(self):
        submit = function_body(self.fixture, "receiveReceipt", "mockReceipt")
        form = self.fixture.split('form.addEventListener("submit"', 1)[1].split("accept.addEventListener", 1)[0]
        self.assertIn('showFieldError(textInput, "Enter 1 to 80 characters', form)
        self.assertIn('showFieldError(xInput, "Enter a whole-number position', form)
        self.assertIn('input.setAttribute("aria-invalid", "true")', self.fixture)
        self.assertIn('input.setAttribute("aria-describedby", error.id)', self.fixture)
        self.assertIn("input.focus()", self.fixture)
        self.assertIn('id="accepted-revision"', self.fixture)
        self.assertNotIn("accepted =", form)
        self.assertIn("acceptedBoardSlice", self.t7)

    def test_pending_interruption_retries_the_frozen_operation(self):
        self.assertIn("operation = {", self.fixture)
        self.assertIn("baseRevision: accepted.revision", self.fixture)
        self.assertIn('if (phase === "retry") {\n        setPhase("pending");', self.fixture)
        self.assertIn('if (phase === "pending") setPhase("unconfirmed")', self.fixture)
        self.assertIn('if (phase === "unconfirmed") setPhase("retry")', self.fixture)
        self.assertIn("reuse the same operation identity, payload and preconditions", self.t7)

    def test_definitive_rejection_keeps_draft_without_advancing_snapshot(self):
        reject = self.fixture.split('reject.addEventListener("click"', 1)[1].split('stale.addEventListener', 1)[0]
        self.assertIn('setPhase(writeAccess ? "rejected" : "view-only")', reject)
        self.assertIn('The simulated save was rejected. Review the draft', reject)
        self.assertNotIn("showAccepted()", reject)
        self.assertIn("A definitive, precommit rejection leaves the draft available", self.t7)

    def test_only_matching_receipt_can_promote_to_saved(self):
        receive = function_body(self.fixture, "receiveReceipt", "mockReceipt")
        guard = receive.split("return;", 1)[0]
        for required in (
            "receipt.version !== version",
            'receipt.outcome !== "accepted"',
            "receipt.operationId !== operation.operationId",
            "receipt.boardId !== boardId",
            "receipt.lineageId !== lineageId",
            "receipt.revision !== nextRevision(accepted.revision)",
        ):
            self.assertIn(required, guard)
        self.assertLess(receive.index("return;"), receive.index("accepted = { ...operation.payload"))
        self.assertIn("A duplicate or unrelated receipt cannot advance the accepted view", self.t7)
        self.assertIn("with board snapshots and events updating content separately", self.t7)
        self.assertIn("authoritative event body fetched only after current read authorization", self.t0)

    def test_write_loss_retains_reading_while_read_loss_withdraws_content(self):
        write_loss = self.fixture.split('getElementById("lose-write").addEventListener', 1)[1].split('getElementById("lose-read")', 1)[0]
        read_loss = self.fixture.split('getElementById("lose-read").addEventListener', 1)[1].split('details.addEventListener', 1)[0]
        self.assertIn("writeAccess = false", write_loss)
        self.assertNotIn("readAccess = false", write_loss)
        self.assertIn('document.getElementById("workspace").hidden = true', read_loss)
        self.assertIn('for (const id of ["accepted-text", "accepted-x", "accepted-revision"])', read_loss)
        self.assertIn('dialog.close()', read_loss)
        self.assertIn('status.focus()', read_loss)
        self.assertIn("Preserve authorized read navigation when write authority alone is lost", self.t7)
        self.assertIn("withdraw board and participant details", self.t7)


if __name__ == "__main__":
    unittest.main()
