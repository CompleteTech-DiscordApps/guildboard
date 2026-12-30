# Changelog

## Unreleased

- Reuse checked TypeScript programs within each build and verify synthetic release
  receipts once per handoff. Skip engineering on unrelated document-only pull requests.

- Record the remaining channel-default authorization and integration handoff.
- Add a disconnected Activity shell and static production build.
- Add a non-listening Fastify API foundation with fail-closed integration hooks and bounded JSON validation.
- Add a pure ADR 0110 authorization decision and local tests.
- Validate service-specific Discord configuration with names-only diagnostics.
- Update the GoDaddy guide to map offline infrastructure files and deployment gaps.
- Add fail-closed signed Discord interaction intake and verified PING handling.
- Add a local Nginx empty-edge syntax and route experiment for ADR 0402.
- Add offline systemd service profiles and validation for the planned VPS deployment.

- Add dependency-free deterministic test clock, timer queue and repeatable ID
  helpers in [`tests/support/`](tests/support/README.md) for `node:test` suites.
- Exercise synthetic access loss and late receipts in the standalone T7 shell.

- Establish engineering roadmap, native GitHub hierarchy and repository foundation.
- Document the [release versioning policy](docs/release-versioning.md) and add a
  [synthetic candidate notes example](docs/releases/synthetic-candidate-notes.md).
- Retry temporary HTTP 429, 5xx and timeout errors with bounded exponential
  backoff in research public-input fetch scripts while failing immediately on
  unapproved URLs, redirects, size mismatches and changed digests.
- No application release or deployment is available.

### Authorization policy

- Add pure request-to-draw and temporary-grant transitions, server-time expiry,
  cleanup hooks and policy-generation helpers for transaction integrations.
