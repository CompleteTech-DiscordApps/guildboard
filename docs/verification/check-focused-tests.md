# Focused Node test guard

The `node-focused-tests-ci` workflow runs a parser-based check before accepting
changes to repository Node test files. It scans files with the same name
patterns as `scripts/engineering/test.mjs`: `*.test.js`, `*.test.mjs`,
`*.test.cjs`, `*.test.ts`, and `*-test-*.js`, `*-test-*.mjs`,
`*-test-*.cjs`, or `*-test-*.ts`.

The checker parses source with the repository's pinned TypeScript package. It
does not import, evaluate, or execute discovered test files. It reports these
forms:

- Calls to `test.only(...)`, `describe.only(...)`, or `it.only(...)`.
- A direct object argument to `test(...)`, `describe(...)`, or `it(...)` with a
  literal `only: true` property. Identifier, quoted-string, and computed
  quoted-string property names are supported. Parentheses and TypeScript
  assertions around the object or `true` value are also supported.

Calls and options may span multiple lines. Comments, strings, templates and
regular-expression literals are parsed as syntax and do not trigger a report.
Computed or nonliteral values such as `only: enabled`, `only: Boolean(flag)`,
or `only: false` are not reported. `skip` options remain allowed. The check
does not resolve aliases, indirect calls, dynamically constructed options, or
property access other than the three named `.only` forms above.

Hidden directories and `node_modules`, `dist`, `coverage`, and
`engineering-build` directories are excluded. Symbolic links are not followed.
Files are sorted by repository-relative path, then diagnostics by path, source
line, and reason. A repository with no discovered Node test files passes with
an explicit empty-discovery message. Invalid source syntax fails closed with a
file and line diagnostic.

Run the focused suite and scanner from the repository root:

```sh
node --test --test-concurrency=1 tests/engineering/check-focused-tests.test.mjs
node scripts/engineering/check-focused-tests.mjs
```

The workflow uses Node 24, the committed npm lockfile, `npm ci --ignore-scripts`,
and read-only repository permissions. This guard does not alter test selection
or prohibit legitimate skips.
