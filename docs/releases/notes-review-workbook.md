# Release notes body review workbook

Use this worksheet for the editable release notes body. It follows the
[versioning policy](../release-versioning.md) and the [T13 release contract](../specifications/GB-T13-S1-documentation-release-contract.md).
The staging command receives only this body through `--notes-body`; it
generates the three-line `Version`, `Revision` and `Artifact SHA-256` header,
then one blank line, when it assembles the complete notes. Do not put that
generated header in this file. Review the complete staged notes bytes and
their manifest digests before approval.

## Editable body worksheet

Copy these headings into a candidate body and replace every bracketed prompt.
Use `not applicable` with a reason where a section does not apply. Link to
reviewed, disclosure-safe evidence with its exact revision, date, environment,
result and scope. Mark evidence or decisions that are still pending; a planned
step is not a verified result.

### Changes, affected consumers and compatibility

- Change and user/operator impact: [describe the change and its observable scope]
- Affected consumers and public surfaces: [HTTP API, WebSocket protocol, data/export, configuration, operator interface, or none]
- Supported versions/ranges and compatibility during transition: [state tested or approved ranges; otherwise say not yet established]
- Deprecation/removal: [affected versions, advance notice, replacement, end-of-support decision/date, or not applicable]
- Version impact and rationale: [product and independently versioned surface SemVer, or candidate decision pending]

### Upgrade order and recovery

- Prerequisites and ordered steps: [include dependent services, client rollout, backup and verification]
- Rollback: [conditions and safe steps, or explain why rollback is unavailable]
- Forward recovery: [steps if rollback is unsafe or incomplete]
- Data/configuration changes: [migration and compatibility details, or explain why there is no migration]

### Known limitations and notices

- Known issues, impact and workaround: [include unresolved or unverified behavior]
- Project license notice: [cite the applicable license]
- Third-party notices: [cite the payload/dependency review and applicable notices; state review status]

### Evidence and pending gates

- Acceptance and tests: [exact evidence references, revision, date, environment, outcome and scope]
- Reviews: [exact review evidence and reviewed revision, or pending]
- Deployment/platform checks: [dated environment evidence, or pending]
- Open approvals, prerequisites and owners: [name the pending decision/check and responsible role]

## Worked synthetic compatibility review

This example is a fictional review exercise, not a product change, release
candidate, approval or deployment record. It demonstrates how to expose an
incompatible change and its unresolved release decisions in body-only notes.

<!-- example-body:start -->

### Changes, affected consumers and compatibility

The hypothetical change removes a legacy field from a public board export
format. It affects export producers and consumers that read the legacy field.
The replacement field and its exact schema are intentionally unspecified in
this exercise. The compatible ranges for API, WebSocket protocol, export
format, configuration and operator interfaces have not been established for
this hypothetical candidate. A real release must name the actual supported
ranges and consumer combinations from its release record.

If this were a stable public surface, removal would require a major version
for that surface under the [versioning policy](../release-versioning.md#choose-the-version-and-document-compatibility),
with the product SemVer impact recorded. Before removal, announce the
deprecation in a minor release, identify affected versions and consumers, and
publish the replacement and transition plan. No version has been selected
here. For a pre-1.0 or prerelease surface, the actual notes must instead
identify the interfaces that may change and give an upgrade path or state the
incompatibility.

### Upgrade order and recovery

Illustrative order, pending implementation-owner review: (1) inventory
export-producing and consuming clients, (2) deploy consumers that understand
both fields, (3) deploy producers that emit the replacement, (4) verify
representative exports and imports, and (5) remove the legacy field only
after the announced compatibility window. These are proposed steps, not
verified behavior or a supported procedure.

Before any real migration, the release owner must decide whether stored
exports need conversion and specify backup and verification steps. If the
new format has not been consumed or persisted, rollback may restore the
previous producer and consumer versions. Once new-format data exists, the
owner must establish whether the old software can read it; if not, recovery
must use a forward-compatible consumer or a verified data conversion. No
rollback or forward-recovery path is proven by this synthetic review.

### Known limitations and notices

This exercise defines no schema, implementation, consumer inventory, test
result or support window. It cannot establish whether the old field is used,
whether dual-format transition works, or whether data conversion is safe.
Those questions remain open for the release maintainer and export-format
consumers.

The repository license is [MIT](../../LICENSE). No payload or third-party
dependency inventory exists for this hypothetical change, so applicable
third-party notices remain pending actual payload and dependency/license
review.

### Evidence and pending gates

The [T13 contract acceptance record](https://github.com/CompleteTech-DiscordApps/guildboard/issues/421#issuecomment-6963209428)
reports 16 passing synthetic model tests and six passing default-branch
workflows for the contract revision `60b3b53587c1a5a046d12c5c104c1150b89a1964`.
That evidence covers the contract, not this hypothetical compatibility
change. The existing [synthetic candidate notes](synthetic-candidate-notes.md)
also state that their example is not a real release and that real Discord and
GoDaddy deployment/recovery evidence is pending. Neither source proves this
change, its upgrade procedure, a current candidate approval, or a deployment.

Pending before real release notes can claim support: the maintainer must
choose the actual version and support ranges; export-format consumers must
review the transition and recovery plan; the exact candidate needs applicable
acceptance and test evidence, reviews and gate approval; and platform checks
need dated results from their required environments. The [staging guide](../release-automation.md#stage-the-candidate)
describes the body input and generated header. Staging or a successful local
synthetic test alone does not satisfy these pending decisions.

<!-- example-body:end -->
