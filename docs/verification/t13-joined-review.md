# Offline joined pull request review exercise

Use this synthetic exercise with the joined pull request rules in
[`AGENTS.md`](../../AGENTS.md#validation-and-review) and the review evidence
requirements in [ADR 0120](../../adr/0120-api-and-bot.md#review-and-consumer-handoffs)
when applicable. It models the 29 December 2026 owner decision recorded in
commit `b91ba9e18b1e4d205c5f322f5bee4a478e04176b`. Every name, pull request,
revision, finding and result below is fictional. The records are not live
repository evidence, approval, sign-off, a merge, or proof that any external
check passed.

## Rules to apply

For each member, record its PR number, full reviewed head SHA, two fresh and
independent reviewers, their scopes and findings, and whether a blocking finding
remains open. A member review covers only that member's exact head. A changed
member must be reviewed again at the new head. Do not infer review coverage from
a branch name, a comment, or a green check.

Build the join from the current `main` SHA. Include each member PR number in the
joined PR description. Each member must have a distinct head, be joined without
conflict, and remain unedited during integration. Record the full base and joined
head SHAs, plus checks bound to that exact pair. A conflict resolution or any
other edit made for the join breaks the unedited-join condition.

At least one additional fresh reviewer, independent of every member, reviews
the complete joined delta against current `main` at the exact joined head. This
review includes interactions between members and changes on `main` after member
reviews. It must cover every changed path. If a path is excluded from a review
service, record the path and reason and arrange qualified independent coverage
for it when allowed by campaign policy. The additional joined-delta reviewer
must not be a member reviewer.

Immediately before a proposed squash merge, compare the current full `main`
SHA with the reviewed base and compare the candidate full head SHA with the
reviewed joined head. Read back the exact-head reviews, findings and green CI
for that pair. If `main` moves, rebuild the join. If either SHA changes, repeat
the required joined review and CI. A held member stays out; split the join when
a member or joined check cannot pass. These steps are a review exercise and do
not perform or authorize a merge.

## Synthetic records

The complete example uses these fictional identities:

| Record | Identity / revision |
| --- | --- |
| Reviewed base `main` | `1111111111111111111111111111111111111111` |
| Member PR #701 head | `aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa` |
| Member PR #702 head | `bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb` |
| Joined head | `cccccccccccccccccccccccccccccccccccccccc` |

Member #701 has fresh independent reviews by Mira Chen and Theo Park, both at
its `aaaa…` head, covering `src/board.ts` and `docs/board.md`. Member #702 has
fresh independent reviews by Noor Imani and Eli Navarro, both at its `bbbb…`
head, covering `src/presence.ts`. Every member review records no open blocking
finding. None of those four reviewers reviews the joined delta.

The synthetic join record lists PRs #701 and #702, records no conflicts and no
join edits, and records the exact base `1111…` and joined head `cccc…`. Jo Lin,
who did not review either member, reviews the complete joined delta against
`1111…` at `cccc…`, including cross-member interactions. Jo's review covers all
three changed paths and records no open blocking finding. A separately recorded
integration check and CI result both identify the same base and joined head and
pass. Immediately before the hypothetical merge, the synthetic readback says
current `main` is still `1111…`, the candidate is still `cccc…`, all required
reviews remain current, no blocking finding is open, and the exact-pair CI is
green. The expected outstanding actions are empty; this is only the example's
synthetic outcome.

## Contrast cases and expected outstanding actions

1. **Changed member.** Keep the complete example's member #701 reviews at
   `aaaaaaaa…`, but record member #701's actual head as
   `dddddddddddddddddddddddddddddddddddddddd`. Its old reviews do not cover the
   changed head. Outstanding: obtain two fresh independent member reviews at
   `dddd…`, resolve any blocking finding, rebuild the join without edits, and
   repeat exact joined-head review and CI for the new joined head.
2. **Moved `main`.** Keep the joined review and checks bound to base `1111…` and
   head `cccc…`, but record current `main` as
   `2222222222222222222222222222222222222222`. Outstanding: rebuild the join
   from `2222…`, record its new full head, and repeat the joined-delta review and
   exact-pair CI. The old review cannot cover the new base comparison.
3. **Missing excluded-file review.** Keep all identities from the complete
   example, but record `docs/board.md` as excluded from Jo's review and no
   independent review covering that path. Outstanding: obtain and record
   qualified independent coverage of `docs/board.md` at joined head `cccc…`,
   including relevant integration, then confirm all exact-head requirements.
   The excluded path and exclusion reason remain recorded.
4. **Unresolved blocking finding.** Keep the identities and passing checks from
   the complete example, but record Jo's finding `JF-4` against `src/presence.ts`
   as blocking and open. Outstanding: resolve or explicitly disposition the
   finding under the applicable process, verify the change at its resulting
   joined head, and repeat required exact-head reviews and CI. Until then, hold
   the join or split out the affected member; passing CI does not clear the
   finding.

## Reviewer's walk-through

For each case, check the reviewer identity against the member-reviewer list,
then compare every review's full revision with the member or joined revision it
claims to cover. Compare the join base to the immediately-before-merge `main`
revision and the join head to the review and CI revisions. Finally, derive the
outstanding actions from the mismatch, missing coverage or open finding. Do not
carry forward a passing result whose identity or revision no longer matches.

The examples are synthetic fixtures only. Live PR readback, reviewer
qualification, native approval, protected-branch requirements, hosted CI and
actual merge status stay unproven here and require their authorized repository
owners and systems.
