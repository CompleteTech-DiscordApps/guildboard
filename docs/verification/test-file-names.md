# Checking Node test file names

The root `npm test` command builds the workspaces, then recursively discovers files from the repository root with the rules in [`scripts/engineering/test.mjs`](../../scripts/engineering/test.mjs). A file is selected when its basename matches `(?:\.test|-test-.+)\.(?:[cm]?js|ts)$`: for example, `board.test.mjs`, `board.test.ts`, and `board-test-v1.mjs`. A name ending in `.spec.js` or using a hyphen without the `-test-` segment is not selected. Matching is case-sensitive.

The walk skips hidden directories and directories named `node_modules`, `dist`, `coverage`, or `engineering-build`. It descends into other directories, including nested folders and folders whose names contain spaces. It considers regular files only. The root discovery itself is broader than the workspace TypeScript compilation mapping: a discovered TypeScript file must be under `database/test/` or `apps/<workspace>/test/` / `packages/<workspace>/test/`, or the root runner fails while locating its compiled output. Put runnable TypeScript workspace suites in those `test/` directories.

## Audit likely tests

Run the local audit from the repository root:

```sh
node scripts/engineering/test-name-check.mjs
```

To check one proposed path, pass the path as an argument:

```sh
node scripts/engineering/test-name-check.mjs 'packages/example/test/new-suite.test.ts'
```

The audit inventories likely JavaScript and TypeScript test candidates in workspace `test/` folders and `tests/`, compares their names with the root runner’s actual discovery behavior, and reports candidates that the root runner would miss with a concrete naming suggestion. It inspects source for `node:test` imports and registration calls, plus direct test-style registration calls, so helper modules can be distinguished from likely suites. This is a syntax based aid: unusual aliases, re-exports, wrappers, generated files, or dynamic registration can be ambiguous. Review its candidate and helper classifications when adopting a new file.

A likely test should import from `node:test` and register at least one test with `test`, `it`, `describe`, or another supported registration form. A file with test-like naming but no registration call may be a shared helper. Keep helpers named clearly as helpers and do not rename existing files solely to silence the audit; it reports likely candidates for maintainers to assess.

## Difference from the engineering command

`npm run test:engineering` builds `@guildboard/auth` and invokes Node on the explicit shell glob `tests/engineering/*.test.mjs` from [`package.json`](../../package.json). That command is a focused engineering suite and does not use the root runner’s recursive discovery. `npm test` invokes `scripts/engineering/test.mjs`, which builds and runs every matching suite it discovers. The audit is read-only and reports naming and likely-test coverage; it does not build, execute suites, or alter root discovery.

Use the audit as local diagnostic evidence. A clean result does not prove that a file’s test behavior passes, that TypeScript emits a runnable suite, or that CI and other supported environments pass. Run the applicable focused test command and rely on CI for hosted checks.
