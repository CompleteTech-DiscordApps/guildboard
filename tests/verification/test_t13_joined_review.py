"""Check synthetic joined-review examples against their recorded identities."""

from dataclasses import dataclass
from pathlib import Path
import unittest


ROOT = Path(__file__).resolve().parents[2]
GUIDE = ROOT / "docs/verification/t13-joined-review.md"
BASE = "1" * 40
MOVED_BASE = "2" * 40
HEAD_A = "a" * 40
HEAD_B = "b" * 40
HEAD_JOIN = "c" * 40
HEAD_A_CHANGED = "d" * 40


@dataclass(frozen=True)
class Review:
    reviewer: str
    revision: str
    paths: frozenset[str]
    blocking_open: bool = False


@dataclass(frozen=True)
class Example:
    base: str
    current_main: str
    member_heads: dict[int, str]
    member_review_heads: dict[int, str]
    member_reviewers: frozenset[str]
    joined_head: str
    joined_review: Review
    excluded_paths: frozenset[str]
    excluded_covered: frozenset[str]
    checks: tuple[tuple[str, str, bool], ...]


def outstanding(example: Example) -> list[str]:
    actions = []
    changed_members = [number for number, head in example.member_heads.items()
                       if example.member_review_heads.get(number) != head]
    if changed_members:
        actions.append("two fresh member reviews at each changed member head")
        actions.append("rebuild the join and repeat joined review and CI")
    if example.current_main != example.base:
        actions.append("rebuild from current main and repeat joined review and CI")
    if example.joined_review.revision != example.joined_head:
        actions.append("fresh joined-delta review at the exact joined head")
    if example.joined_review.reviewer in example.member_reviewers:
        actions.append("joined-delta review by a reviewer independent of every member")
    uncovered = example.excluded_paths - example.excluded_covered
    if uncovered:
        actions.append("independent coverage for excluded paths: " + ", ".join(sorted(uncovered)))
    if example.joined_review.blocking_open:
        actions.append("resolve the open blocking finding and repeat affected exact-head checks")
    if any(base != example.base or head != example.joined_head or not passed
           for base, head, passed in example.checks):
        actions.append("passing integration checks and CI for the exact base/head pair")
    return actions


def complete() -> Example:
    return Example(
        base=BASE,
        current_main=BASE,
        member_heads={701: HEAD_A, 702: HEAD_B},
        member_review_heads={701: HEAD_A, 702: HEAD_B},
        member_reviewers=frozenset({"Mira Chen", "Theo Park", "Noor Imani", "Eli Navarro"}),
        joined_head=HEAD_JOIN,
        joined_review=Review("Jo Lin", HEAD_JOIN,
                             frozenset({"src/board.ts", "docs/board.md", "src/presence.ts"})),
        excluded_paths=frozenset(),
        excluded_covered=frozenset(),
        checks=((BASE, HEAD_JOIN, True), (BASE, HEAD_JOIN, True)),
    )


class JoinedReviewExerciseTests(unittest.TestCase):
    def test_complete_example_has_exact_distinct_member_and_join_coverage(self):
        example = complete()
        self.assertEqual(len(set(example.member_heads.values())), 2)
        self.assertEqual(example.member_review_heads, example.member_heads)
        self.assertNotIn(example.joined_review.reviewer, example.member_reviewers)
        self.assertEqual(example.joined_review.revision, example.joined_head)
        self.assertEqual(outstanding(example), [])

    def test_changed_member_requires_new_member_and_join_evidence(self):
        example = complete()
        example = Example(**{
            **example.__dict__,
            "member_heads": {701: HEAD_A_CHANGED, 702: HEAD_B},
        })
        self.assertEqual(outstanding(example), [
            "two fresh member reviews at each changed member head",
            "rebuild the join and repeat joined review and CI",
        ])

    def test_moved_main_invalidates_join_base(self):
        example = complete()
        example = Example(**{**example.__dict__, "current_main": MOVED_BASE})
        self.assertEqual(outstanding(example), [
            "rebuild from current main and repeat joined review and CI",
        ])

    def test_excluded_path_without_independent_coverage_stays_open(self):
        example = complete()
        example = Example(**{
            **example.__dict__,
            "excluded_paths": frozenset({"docs/board.md"}),
        })
        self.assertEqual(outstanding(example), [
            "independent coverage for excluded paths: docs/board.md",
        ])

    def test_open_blocking_finding_stays_open_despite_green_checks(self):
        example = complete()
        example = Example(**{
            **example.__dict__,
            "joined_review": Review("Jo Lin", HEAD_JOIN,
                                     frozenset({"src/board.ts", "docs/board.md", "src/presence.ts"}),
                                     blocking_open=True),
        })
        self.assertEqual(outstanding(example), [
            "resolve the open blocking finding and repeat affected exact-head checks",
        ])

    def test_wrong_revision_or_failed_check_is_not_counted_as_green(self):
        example = complete()
        example = Example(**{
            **example.__dict__,
            "checks": ((BASE, HEAD_JOIN, True), (MOVED_BASE, HEAD_JOIN, True)),
        })
        self.assertEqual(outstanding(example), [
            "passing integration checks and CI for the exact base/head pair",
        ])

    def test_guide_documents_all_cases_and_synthetic_limit(self):
        guide = GUIDE.read_text(encoding="utf-8")
        for text in (
            "Changed member", "Moved `main`", "Missing excluded-file review",
            "Unresolved blocking finding", "Jo Lin", "`1111…`", "`cccc…`",
            "not live\nrepository evidence", "do\nnot perform or authorize a merge",
        ):
            self.assertIn(text, guide)


if __name__ == "__main__":
    unittest.main()
