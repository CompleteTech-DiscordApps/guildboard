# Workspace import boundaries

This reference mirrors the literal graph and browser designation in
[`scripts/engineering/boundaries.mjs`](../../scripts/engineering/boundaries.mjs).
The table describes permitted direct imports between the eight production
workspaces.

| Workspace                | Permitted direct workspace dependencies                                            | Runtime |
| ------------------------ | ---------------------------------------------------------------------------------- | ------- |
| `apps/activity`          | `packages/contracts`, `packages/canvas`                                            | Browser |
| `apps/api`               | `packages/contracts`, `packages/config`, `packages/auth`, `packages/collaboration` | Server  |
| `apps/bot`               | `packages/contracts`, `packages/config`, `packages/auth`, `packages/collaboration` | Server  |
| `packages/contracts`     | —                                                                                  | Browser |
| `packages/canvas`        | `packages/contracts`                                                               | Browser |
| `packages/auth`          | `packages/contracts`                                                               | Server  |
| `packages/collaboration` | `packages/contracts`, `packages/auth`                                              | Server  |
| `packages/config`        | —                                                                                  | Server  |

`Browser` workspaces cannot import Node built-ins or access `process`.
`Server` means the workspace is not subject to those browser-specific checks.
The row lists only direct workspace dependencies; it is not a transitive
dependency list.

## Diagnosing a forbidden edge

Run `npm run boundaries` to check source imports. The diagnostic names the
source file and line, the forbidden `source -> target` workspace edge, and the
specifier that resolved to that target. Inspect that import and its TypeScript
resolution in the source workspace. Remove the dependency or route the shared
contract through a workspace that is already permitted, then run the boundary
check again. Do not make a new edge permissible by changing this reference;
the graph in `boundaries.mjs` is the enforcement source.

## What permission means

A permitted edge answers only whether one workspace may import another
directly. It does not show that either workspace is implemented, that its
contract is complete, or that its behavior is safe, integrated, tested, or
ready to ship. Follow the accepted architecture decisions and the owning
workstream's implementation and verification gates for readiness evidence.

## Checking this reference for drift

Run `node scripts/engineering/workspace-doc-boundaries.mjs` to compare the table
with the graph and browser set extracted by the installed TypeScript parser.
The checker parses those declarations without running `boundaries.mjs` and
only reads the source and this document. Unsupported declaration syntax fails
closed so the documented graph cannot silently fall out of sync.
