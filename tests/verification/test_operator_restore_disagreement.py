"""Independent expected outcomes for the restore disagreement tabletop."""
import re
import unittest
from pathlib import Path
from urllib.parse import unquote

from scripts.verification.t11_restore_observations import Inventory, Row, compare


ROOT = Path(__file__).resolve().parents[2]
GUIDE = ROOT / "docs/verification/operator-restore-disagreement.md"
SCOPE = ("guild-demo", "board-demo", "lineage-demo")
ACK_ROWS = (
    Row(*SCOPE, "actor-demo", "op-7", 7),
    Row(*SCOPE, "actor-demo", "op-8", 8),
    Row(*SCOPE, "actor-demo", "op-9", 9),
)
ACKNOWLEDGMENTS = Inventory("guild-demo", "board-demo", 9, ACK_ROWS)


def restored(rows, through=9):
    return Inventory("guild-demo", "board-demo", through, tuple(rows))


def compare_run(rows, through=9):
    return compare(SCOPE, 9, 7, 2, ACKNOWLEDGMENTS, restored(rows, through))


def local_links(text):
    broken = []
    for target in re.findall(r"\]\(([^)]+)\)", text):
        if "://" in target or target.startswith("mailto:"):
            continue
        path, _, fragment = target.partition("#")
        destination = (GUIDE.parent / unquote(path)).resolve() if path else GUIDE
        if not destination.is_file():
            broken.append(target)
        elif fragment:
            source = destination.read_text(encoding="utf-8")
            anchors = set(re.findall(r'<a\s+id="([^"]+)"', source))
            headings = {
                re.sub(r"[^\w\- ]", "", heading.lower()).replace(" ", "-")
                for heading in re.findall(r"^#{1,6}\s+(.+?)\s*#*$", source, re.M)
            }
            if unquote(fragment) not in anchors | headings:
                broken.append(target)
    return broken


class OperatorRestoreDisagreement(unittest.TestCase):
    def test_incomplete_coverage_is_unknown_while_other_run_is_complete(self):
        partial = compare_run(ACK_ROWS[:2], through=8)
        complete = compare_run(ACK_ROWS)

        self.assertEqual(partial.present, ACK_ROWS[:2])
        self.assertEqual(partial.missing, ())
        self.assertEqual(partial.unresolved, (ACK_ROWS[2],))
        self.assertEqual(partial.loss, "unknown")
        self.assertIn("recovered: incomplete coverage", partial.gaps)
        self.assertEqual(complete.present, ACK_ROWS)
        self.assertEqual(complete.loss, "none")

    def test_complete_coverage_establishes_loss_in_one_run(self):
        lost = compare_run(ACK_ROWS[1:])
        intact = compare_run(ACK_ROWS)

        self.assertEqual(lost.missing, (ACK_ROWS[0],))
        self.assertEqual(lost.unresolved, ())
        self.assertEqual(lost.loss, "at_or_before_cut")
        self.assertEqual(intact.missing, ())
        self.assertEqual(intact.loss, "none")

    def test_conflicting_positions_are_reported_separately(self):
        intact = compare_run(ACK_ROWS)
        conflict = compare_run((ACK_ROWS[0], ACK_ROWS[1],
                                Row(*SCOPE, "actor-demo", "op-8", 9)))

        self.assertEqual(intact.contradictions, ())
        self.assertEqual(intact.loss, "none")
        self.assertTrue(conflict.contradictions)
        self.assertEqual(conflict.loss, "contradictory")

    def test_matching_runs_still_expose_the_same_acknowledged_omission(self):
        run_a = compare_run(ACK_ROWS[1:])
        run_b = compare_run(ACK_ROWS[1:])

        self.assertEqual(run_a, run_b)
        self.assertEqual(run_a.missing, (ACK_ROWS[0],))
        self.assertEqual(run_a.loss, "at_or_before_cut")

    def test_guide_links_resolve_and_names_the_contract_and_drill(self):
        text = GUIDE.read_text(encoding="utf-8")
        self.assertEqual(local_links(text), [])
        self.assertIn("t11-recovery-drill.md", text)
        self.assertIn("GB-T11-S1-sre-operations-contract.md", text)


if __name__ == "__main__":
    unittest.main()
