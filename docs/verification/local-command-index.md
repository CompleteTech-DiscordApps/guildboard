# Local command index

This page is a manifest-backed directory of root and package scripts. The root
workspace patterns are `apps/*` and `packages/*`, which currently select eight
npm workspaces. `database/` and `research-fixtures/canvas/` have their own
package manifests and lockfiles; they are isolated packages, not npm
workspaces. Package identity comes from each manifest's `name`. Commands below
are written for the repository root.

<!-- command-index:start -->
| Location | Package | Script | Run from repository root |
| --- | --- | --- | --- |
| Root | guildboard | boundaries | npm run boundaries |
| Root | guildboard | build | npm run build |
| Root | guildboard | build:config | npm run build:config |
| Root | guildboard | format:check | npm run format:check |
| Root | guildboard | lint | npm run lint |
| Root | guildboard | planning:audit | npm run planning:audit |
| Root | guildboard | planning:validate | npm run planning:validate |
| Root | guildboard | test | npm run test |
| Root | guildboard | test:config | npm run test:config |
| Root | guildboard | test:engineering | npm run test:engineering |
| Root | guildboard | typecheck | npm run typecheck |
| Root | guildboard | typecheck:config | npm run typecheck:config |
| Workspace | @guildboard/activity | build | npm run build --workspace @guildboard/activity |
| Workspace | @guildboard/api | test | npm run test --workspace @guildboard/api |
| Workspace | @guildboard/bot | test | npm run test --workspace @guildboard/bot |
| Workspace | @guildboard/auth | build | npm run build --workspace @guildboard/auth |
| Workspace | @guildboard/auth | test | npm run test --workspace @guildboard/auth |
| Workspace | @guildboard/auth | typecheck | npm run typecheck --workspace @guildboard/auth |
| Workspace | @guildboard/canvas | build | npm run build --workspace @guildboard/canvas |
| Workspace | @guildboard/canvas | test | npm run test --workspace @guildboard/canvas |
| Workspace | @guildboard/canvas | typecheck | npm run typecheck --workspace @guildboard/canvas |
| Workspace | @guildboard/collaboration | build | npm run build --workspace @guildboard/collaboration |
| Workspace | @guildboard/collaboration | test | npm run test --workspace @guildboard/collaboration |
| Workspace | @guildboard/collaboration | typecheck | npm run typecheck --workspace @guildboard/collaboration |
| Workspace | @guildboard/config | build | npm run build --workspace @guildboard/config |
| Workspace | @guildboard/config | test | npm run test --workspace @guildboard/config |
| Workspace | @guildboard/config | typecheck | npm run typecheck --workspace @guildboard/config |
| Workspace | @guildboard/contracts | build | npm run build --workspace @guildboard/contracts |
| Workspace | @guildboard/contracts | test | npm run test --workspace @guildboard/contracts |
| Workspace | @guildboard/contracts | typecheck | npm run typecheck --workspace @guildboard/contracts |
| Isolated package | @guildboard/database | build | npm --prefix database run build |
| Isolated package | @guildboard/database | migrate | npm --prefix database run migrate |
| Isolated package | @guildboard/database | test | npm --prefix database run test |
| Isolated package | @guildboard/database | test:engine | npm --prefix database run test:engine |
| Isolated package | @guildboard/database | typecheck | npm --prefix database run typecheck |
| Isolated package | guildboard-canvas-research | build | npm --prefix research-fixtures/canvas run build |
| Isolated package | guildboard-canvas-research | probe | npm --prefix research-fixtures/canvas run probe |
| Isolated package | guildboard-canvas-research | probe:network | npm --prefix research-fixtures/canvas run probe:network |
| Isolated package | guildboard-canvas-research | test | npm --prefix research-fixtures/canvas run test |
<!-- command-index:end -->

## Prerequisites and choosing a command

The repository declares Node.js `>=24 <25`. Use Node 24 and npm from the
repository's supported toolchain. For root commands, install the committed root
lockfile dependencies first with `npm ci --ignore-scripts`. The root build
compiles the eight workspaces and builds the Activity shell; it needs installed
root dependencies but does not require a database, Discord credentials, a
browser, or a running service. `npm run test:engineering` uses Node's built-in
test runner and builds the auth workspace before running engineering tests.

The database and canvas research packages have independent lockfiles and
dependencies. Install their dependencies separately when using them, for
example `npm ci --ignore-scripts --prefix database`. The canvas research
package is not an application workspace and its results do not qualify the
application's canvas adapter.

Some commands have extra prerequisites. The root `npm test` suite includes a
local browser shell fixture and needs Google Chrome available as `google-chrome`
or through `CHROME_BIN`; database-specific integration scenarios need the
disposable engine setup documented in `database/README.md`. The database
`migrate` command and `test:engine` need an explicitly configured isolated SQL
instance and appropriate fixture credentials; never point them at a shared or
production database. The canvas `probe` uses the installed browser fixture.
`probe:network` runs the managed browser against two loopback fixture servers
only and makes no external network requests, so it can run offline once Chromium
is installed. Read each package's setup instructions before selecting those
examples.

The generated block is checked without executing any manifest script:

```sh
node scripts/engineering/command-index.mjs --check docs/verification/local-command-index.md
node --test tests/engineering/command-index.test.mjs
```
