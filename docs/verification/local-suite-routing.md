# Choosing a local verification command

Use the narrowest command that includes the behavior under change, from the
repository root unless a command below says otherwise. A focused green result
only covers that suite and its stated prerequisites. The test-harness decision
in [ADR 0401](../adr/0401-test-harness.md) standardizes Node tests on Node 24's
`node:test` and Python verification on the standard-library `unittest` runner.
Keep Node worker concurrency at two or less on shared hosts.

## Route by source path

| What changed | Representative source | Small focused command | Prerequisites and what it covers |
| --- | --- | --- | --- |
| Auth TypeScript decisions | `packages/auth/test/decision.test.ts`, `packages/auth/test/grants.test.ts` | `npm run test --workspace @guildboard/auth` | Root npm dependencies and Node 24. The workspace script compiles the package, then runs its emitted `dist/test/*.test.js` files with `node:test`. It covers the auth package tests, not an HTTP, Discord or browser journey. |
| Contracts JavaScript | `packages/contracts/test/core.test.mjs` (or the relevant neighboring `.test.mjs`) | `npm run test --workspace @guildboard/contracts` | Root npm dependencies and Node 24. This script builds the contracts package before running its JavaScript test files. |
| Database TypeScript unit tests | `database/test/migrations.test.ts` (and other `database/test/*.test.ts` suites) in the database package (`@guildboard/database`) | `npm --prefix database test` | Install the database package's locked dependencies first (`npm ci --ignore-scripts --prefix database`) and use Node 24. The package test builds then runs emitted `database/dist/test/*.test.js`. These tests do not by themselves prove either supported SQL engine's behavior. |
| Database engine case | `database/test/engine/migration_engine.ts` | `npm --prefix database run test:engine` | Same package build prerequisites plus an explicitly configured, disposable supported engine as required by the engine case. The command selects only the compiled engine test. Without the engine and its approved fixture, do not treat a unit result as engine evidence. |
| Isolated Excalidraw canvas fixture (`guildboard-canvas-research`) | `research-fixtures/canvas/clipboard-probe.test.mjs` (and neighboring `*.test.mjs` suites) | `npm --prefix research-fixtures/canvas test` | Install this fixture separately with `npm ci --ignore-scripts --prefix research-fixtures/canvas`; its own lockfile pins fixture dependencies. Run in the supported browser/OS setup described by the fixture workflow. This is a research fixture, not the Activity application integration. |
| Activity browser shell | `research-fixtures/t7-shell/shell.test.mjs` | `node --test --test-concurrency=2 research-fixtures/t7-shell/shell.test.mjs` | Node 24 and a local Chrome executable: `google-chrome` on `PATH` or `CHROME_BIN` set to its path. The suite uses a headless browser shell; it does not exercise a real Discord client, proxy or physical device. |
| Python verification | One file such as `tests/verification/test_t12_sql_fixture.py` | `python3 -B -m unittest discover -s tests/verification -p 'test_t12_sql_fixture.py' -v` | Python 3 and standard library only. `-p` narrows discovery to matching filenames. The test's own documented synthetic or external prerequisites still determine its evidence level. |

For a Python test added under `tests/verification`, use its exact filename in
the discovery pattern. For example, this guide's routing regression is run as:

```sh
python3 -B -m unittest discover -s tests/verification -p 'test_local_suite_routing.py' -v
```

Do not use `npm run test:engineering` for that file: its script runs the root
`tests/engineering/*.test.mjs` glob, and it invokes Node's runner rather than
Python's `unittest`. A green result there says nothing about a Python suite it
never selected.

## Root discovery is broader than the engineering glob

The root `npm test` invokes `scripts/engineering/test.mjs`. That script builds
the workspaces, recursively discovers JavaScript and TypeScript test filenames
outside hidden directories, `node_modules`, `dist`, `coverage` and
`engineering-build`, then runs the discovered Node suites. The patterns include
`.test.js`, `.test.mjs`, `.test.cjs`, `.test.ts` and `-test-*.{js,mjs,cjs,ts}`.
TypeScript tests must live in `database/test/` or a workspace `test/` directory
so the build emits the expected `dist` file. If the compiled output is missing,
root discovery fails explicitly; it does not silently run the source TypeScript
file as JavaScript.

By contrast, `npm run test:engineering` first builds `@guildboard/auth`, then
runs only `tests/engineering/*.test.mjs` with concurrency one. It is a useful
focused engineering suite but is not the root discovery mechanism. Neither
command discovers Python `unittest` files. A misplaced TypeScript test may also
be rejected because there is no supported source-to-compiled-output mapping.

Use `npm test` when you need the repository's discovered Node suite, not as a
shortcut for an individual package test. It still does not run Python tests,
establish browser evidence unless the selected browser suite actually runs, or
prove real SQL engine behavior when no engine is connected. Use the runner for
the actual source path and retain the command, runtime, revision, raw result
and limitations in any evidence record.

## Green unit tests leave separate evidence open

Node unit tests run in Node. They do not establish DOM layout, browser CSP,
Activity iframe/proxy behavior, assistive technology behavior, physical touch,
or GoDaddy networking. Even the local shell and canvas browser fixtures are
bounded browser observations, not real Discord or device evidence. A database
unit suite with synthetic ports does not establish MySQL 8.4 or MariaDB 11.4
locking, migration, privilege or recovery behavior; those require the distinct
engine lane and its real-engine evidence. Root discovery passing also does not
turn skipped or unavailable prerequisites into evidence. Follow the evidence
levels and CI ownership in [ADR 0401](../adr/0401-test-harness.md), and state
which hosted CI or platform checks remain outstanding.

## Worked routing example

Suppose a contributor adds `tests/verification/test_new_fixture_case.py` and
sees a green `npm run test:engineering`. Trace the source path first: the new
file is Python under `tests/verification`, so the engineering command's
`tests/engineering/*.test.mjs` glob cannot select it. Run
`python3 -B -m unittest discover -s tests/verification -p
'test_new_fixture_case.py' -v` from the repository root. Then inspect that
test's assertions and fixture notes to identify whether it proves only
synthetic behavior or needs an external engine/browser prerequisite. The
engineering command can remain green while this suite is broken or never
started; the Python command's own result is the relevant evidence.
