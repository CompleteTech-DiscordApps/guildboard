# Hypothetical release correction rehearsal

This is a local documentation exercise for GB-T13.03.02.T1 (#441). Both
examples below are synthetic; they name no Guildboard release, version, user,
artifact, approval, or publication. The rehearsal demonstrates how to compare
notes already prepared against the [versioning policy](../release-versioning.md)
and the [GB-T13 release contract](../specifications/GB-T13-S1-documentation-release-contract.md).
It does not change a changelog or publish notes.

## Example A: correct the candidate before publication

A hypothetical draft has three discrepancies:

| Item | Before | Proposed after | Review required |
| --- | --- | --- | --- |
| Documentation reference | `../guides/old.md#retired-heading` (missing local target) | `../release-versioning.md#choose-the-version-and-document-compatibility` | Docs owner verifies the target and referenced claim at the source revision. |
| Compatibility claim | “All clients are supported.” | “Compatibility for the legacy adapter is unverified; supported client scope remains pending.” | Relevant consumer owners must check the exact compatibility claim and evidence. |
| Candidate payload | Synthetic payload bytes `synthetic-before` | Synthetic payload bytes `synthetic-after` | Release owner recomputes the checksum index, candidate identity and notes digest, then obtains review for the changed bytes. |

The before payload in this illustration is the UTF-8 byte sequence
`Guide: docs/guide.md#retired-heading\nCompatibility: all clients supported\nPayload: synthetic-before\n`.
Its SHA-256 is `b527f5bcb8c5fd8f37c38341a103393fe384408e138ff95a359e1624b3291104`.
The proposed after payload is
`Guide: docs/guide.md#current-heading\nCompatibility: legacy adapter not verified\nPayload: synthetic-after\n`.
Its SHA-256 is `e8194f71f7410af646a217116bfdefe716e7aaade6016c5f2f9eb1c21bad6237`.
These are illustrative payload digests, not the contract's artifact digest
(which is the SHA-256 of the final checksum index). They differ, so this is a
new candidate identity. Correcting the candidate before publication does not
reserve a release version or approve the new bytes. The maintainer must decide
the appropriate version under the compatibility policy; the applicable
reviewers and release gate must approve the exact corrected identity. Until
then approval is pending and no publication is authorized.

## Example B: correct a hypothetical already published artifact

Assume instead that the original synthetic bytes have an authoritative
publication receipt and have already been distributed. The original artifact
identity, version reservation, receipt and bytes remain historical evidence.
Do not replace the files under that identity, edit the old notes in place, or
pretend a corrected checksum is the same artifact. Verify the original
publication by authoritative readback first. If a correction is warranted,
prepare a separate candidate with the changed bytes, recompute the full
candidate identity and evidence, and ask the maintainer to decide a higher
SemVer-precedence version and obtain new approval for that exact candidate.
The contract requires a new decision; higher precedence alone is not approval.

If the correction's publication status is uncertain, reconcile the authoritative
version record, current pointer, files and receipt before retrying. A matching
historical version reservation is a read-only retry and must retain its original
identity. Contradictory or unavailable readback stays unresolved; do not retry a
possible commit blindly. Existing history is retained in either case.

## Local check and open decisions

The useful regression checks are deliberately bounded to synthetic material:
that changed bytes produce different digests, the earlier record remains in
history, missing approval leaves the correction pending, and documentation
links resolve to repository-local files and headings. Passing those checks
proves only the local examples and references. It does not verify any actual
candidate, compatibility claim, published bytes, approval, release adapter,
Discord client, hosted CI result or deployment.

Open decisions remain with the maintainer and applicable owners: whether the
hypothetical compatibility correction is accurate, which version would be
appropriate for a real candidate, which evidence and reviews apply, and whether
a real artifact was published and must be handled through historical readback.
No value in this rehearsal answers those decisions.
