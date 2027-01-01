# Compare known issues in successive release notes

Use this exercise when reviewing [Known limitations and notices in the notes
workbook](notes-review-workbook.md#known-limitations-and-notices) for
GB-T13.03.02.T1. **An omission leaves the problem open.** Restore its impact
and workaround in the draft or obtain a resolution record for that exact issue,
public surface and candidate revision. Check each surface separately.

This read-only comparison uses synthetic review lists. It reads standard input
and prints a report. It never looks up an issue, follows a reference, modifies
a manifest, stages notes, publishes anything or grants release gate credit.
Keep the lists separate from the notes body and the
[T13 release evidence schema](../specifications/GB-T13-S1-documentation-release-contract.md#release-evidence-schema).

## Prepare the two lists

Use one UTF-8 JSON object of at most 256 KiB with `previous` and `candidate`.
Each has a `revision` (40 lowercase hexadecimal characters), an `issues` list
and a `resolutions` list. Use `[]` for an empty list. Supply exactly the
fields in the example. Each list accepts up to 128 rows. Each string must
contain 1–256 printable characters without outer whitespace.

- Key each row by `issue` (a stable GB identifier matching
  `GB-T[0-9]+(\.[A-Z0-9]+)*`) and `surface` (one of `http-api`, `websocket`,
  `data-export`, `configuration`, `operator`). Repeat a multi-surface issue
  once per affected surface. Duplicate keys within a list are invalid.
- In `issues`, give the current `impact` and `workaround`. Write “None known”
  if appropriate. The comparison checks both strings exactly. Use disclosure-safe
  synthetic text because the report includes it.
- In `resolutions`, record only explicit resolutions. Give the exact `revision`
  covered by the evidence and a `ref` to a synthetic review record. Use a
  relative path of at most 256 characters with slash-separated components
  matching `[A-Za-z0-9_-][A-Za-z0-9_.-]*`. A reviewer must check the record's
  scope, result, date and environment. Matching labels cannot verify its contents.
  Include prior resolutions to distinguish a reopened issue from a first disclosure.

## Two fictional candidates

Save this example as `review.json` outside the checkout. Both revisions and all
references are fictional. The same problem affects the HTTP API and exports.
Only the API has evidence for the second candidate.

```json
{
  "previous": {
    "revision": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "issues": [
      {"issue": "GB-T13.DEMO1", "surface": "http-api", "impact": "List omits rows", "workaround": "Request smaller pages"},
      {"issue": "GB-T13.DEMO1", "surface": "data-export", "impact": "Export omits rows", "workaround": "Export smaller ranges"},
      {"issue": "GB-T13.DEMO2", "surface": "websocket", "impact": "Updates lag", "workaround": "Reconnect"},
      {"issue": "GB-T13.DEMO3", "surface": "operator", "impact": "Report is delayed", "workaround": "Retry later"}
    ],
    "resolutions": [
      {"issue": "GB-T13.DEMO4", "surface": "configuration", "revision": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "ref": "synthetic/first/config.md"}
    ]
  },
  "candidate": {
    "revision": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    "issues": [
      {"issue": "GB-T13.DEMO2", "surface": "websocket", "impact": "Updates lag", "workaround": "Refresh the view"},
      {"issue": "GB-T13.DEMO3", "surface": "operator", "impact": "Report is delayed", "workaround": "Retry later"},
      {"issue": "GB-T13.DEMO4", "surface": "configuration", "impact": "Defaults are ignored", "workaround": "Set values explicitly"},
      {"issue": "GB-T13.DEMO5", "surface": "http-api", "impact": "Labels are truncated", "workaround": "None known"}
    ],
    "resolutions": [
      {"issue": "GB-T13.DEMO1", "surface": "http-api", "revision": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "ref": "synthetic/second/api.md"},
      {"issue": "GB-T13.DEMO1", "surface": "data-export", "revision": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "ref": "synthetic/first/export.md"}
    ]
  }
}
```

From the repository root, run the comparison with Python 3.11 or later.
Replace the input path with the location of the saved example.

```sh
python3 -I -B scripts/release/known_issue_carryover.py < ../review.json
```

| Report group | Expected finding | Review action |
| --- | --- | --- |
| `omitted` | DEMO1 on data export | Restore the export warning. The cited check covers the previous revision. |
| `resolved` | DEMO1 on HTTP API | Inspect the second candidate's API record before accepting this explanation. |
| `changed` | DEMO2 on WebSocket | Confirm the new workaround “Refresh the view” replaces “Reconnect”. |
| `continuing` | DEMO3 on the operator interface | Retain the impact and workaround. |
| `reopened` | DEMO4 on configuration | Disclose the recurrence despite the earlier resolution. |
| `newly_disclosed` | DEMO5 on HTTP API | Review the new impact and lack of a known workaround. |

The report also lists unused evidence under `unused_resolutions`. A stale
revision gives `revision_mismatch`, as in the export example. A current
disclosure takes precedence over conflicting evidence (`still_disclosed`).
Evidence for a scope absent from the previous issues gives `no_previous_issue`
on the candidate side. Input order has no effect on the report.

Exit 0 means the comparison ran. Invalid input, including duplicate JSON
members, returns 2 with no report. Discard interrupted output and rerun with
both complete lists. Keep unexplained omissions in the next review's baseline
so they cannot silently drop out. The tool keeps no history. The maintainer
and affected consumers still own [release notes verification](../release-versioning.md#verification-handoff).

Run the focused synthetic checks from the repository root.

```sh
python3 -I -B -m unittest discover -s tests/release -p test_known_issue_carryover.py -v
```
