# Offline exercise: overlapping maintenance sources

This synthetic exercise extends the [maintenance intake guide](../maintenance-intake.md)
and its [verification handoff](../maintenance-intake.md#verification-handoff).
It is for training only. The counts, dates, source labels, corrections, review
roles and dispositions below are invented; they are not product observations,
authorized collection, release evidence or an actual priority decision. The
exercise does not establish Discord, browser or service behavior.

Follow the guide's privacy and suppression rules. Do not collect or add person,
guild, board, channel or session identifiers, hashes, message or board content,
raw logs, addresses, screenshots or free-text exports. Keep source references
restricted in a real intake. No approved public disclosure threshold is assumed
here, so the worked values remain synthetic and must not be copied into public
intake summaries. Missing information is not zero.

## Training setup

Imagine two approved reporting channels summarize reconnect reports for the
same fictional release and a UTC interval. Channel A reports 18 events and
channel B reports 12. Both totals count the same defined event type for the
same complete interval, but the intersection is unknown and may be partial.
The counts do not identify people or unique incidents. The comparison is useful
only as an aggregate exercise under the guide's source authorization and
retention requirements.

A separate control has two known disjoint partitions for the same event
measure and complete interval: 4 and 7. Because the partitions are known to be
disjoint, the combined control count is exactly 11. This is a synthetic control
for the arithmetic, not evidence that the two main channels are disjoint.

## Work the counts

For A and B, let `I` be the number of reports in their intersection. With
identical units, population, event definition and complete interval, the union
is `18 + 12 - I`. Since the available evidence only establishes
`0 <= I <= 12`, the defensible union bound is **18 to 30 events**. The lower
bound assumes every B report is also in A; the upper bound assumes no shared
reports. Do not select a point estimate or claim an exact total without an
approved reconciliation that establishes the intersection. The disjoint
control is exactly **4 + 7 = 11**, because its disjointness is known.

These bounds apply to the described event reports, not unique users or
incidents. If a reporting channel counts retry attempts and another counts
incidents, even the event units differ: adding the counts or applying the
intersection formula would be invalid. Retries can make an attempt total rise
without establishing more distinct incidents. Preserve each source's measure
and unit; request a common definition and reconciled evidence before comparing.

Suppose channel A covers Monday 00:00–Tuesday 00:00 UTC and B covers Monday
12:00–Tuesday 12:00 UTC, but the half-day partitions are unavailable. The
channel totals no longer describe the same interval. The 18–30 bound cannot be
used for a common-day backlog estimate: interval coverage is missing, and the
unobserved half-days are not zero. Keep the comparison pending until source
owners provide approved aligned windows and partition evidence.

## Denominators and backlog decisions

The same caution applies to rates. In a separate synthetic example, one source
reports 18 failed reconnect attempts / 900 eligible attempts (2%) while another
reports 12 failed reconnect sessions / 400 eligible sessions (3%). Those
percentages use different units and denominator definitions. They do not show
that one surface has a higher comparable failure rate. A retry policy can also
increase attempts in the numerator and denominator. Preserve the definitions,
coverage and baseline for each source; do not normalize by guessing.

The reviewer can record the event-count bounds as a provisional aggregate
observation, but cannot rank this item against another backlog candidate using
the incompatible rates or missing intervals. Record the workflow impact,
workaround, evidence strength, coverage gap, dependencies and a revisit trigger
under the maintenance guide. Leave the priority comparison unresolved pending
aligned definitions, windows and approved evidence. Do not invent priority
weights or displace mandatory hosting, release, security or recovery work.
Route any identified mandatory gap to its existing work item and owner.

## Revised intake record after source correction

For the synthetic common-window example, assume the owner later corrects
channel B's aggregate from 12 to 10 after discovering that two retry attempts
were included contrary to the agreed event definition. This is a source
correction, not evidence that the two channels' intersection is now known. Keep
the original draft and decision trail in the restricted record, label the
original B value as superseded, and append the correction with its source
reference, correction date, reason, owner and review outcome. Do not erase or
silently overwrite the earlier value.

The revised record refers to A = 18 and corrected B = 10 for the same complete
interval. The unknown intersection is now bounded by `0 <= I <= 10`, so the
corrected union is **18 to 28 events**. Retain the earlier **18 to 30** bound
as the superseded calculation in the private trail. The revised disposition
remains provisional: the intersection is still unknown, attempts are not
incidents, and any comparison using the mismatched rate denominators or
incomplete intervals remains unresolved. If the correction cannot be traced to
an authorized source or reviewed, mark the revised value pending rather than
accepting it.

## Exercise checks

A reviewer should be able to confirm all of the following from this document:

- The known disjoint control sums to 11, while the unknown partial overlap gives
  a justified inclusive range of 18–30.
- The corrected B count gives 18–28, and the earlier calculation remains in the
  decision trail as superseded.
- Retry attempts, incident counts, denominators and incomplete time coverage
  are not silently treated as comparable measures.
- Priority remains unresolved where definitions or intervals do not align;
  no weights or mandatory-work substitution are introduced.
- The exercise is synthetic, uses aggregate counts only and points back to the
  maintenance intake guide for privacy and disclosure handling.

No actual intake execution or acceptance is claimed. Applying this procedure
to real evidence requires the authorized release and source approvals, approved
retention and disclosure rules, restricted evidence access, source-owner
reconciliation, a maintainer decision and the applicable independent review.
