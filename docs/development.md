# Development setup

<a id="local-foundation-setup"></a>
## Build and test the repository foundation

Use a fresh Linux checkout, Git, Node.js 24 with npm, Python 3.11 or later, and writable checkout and temporary directories. Dependency installation needs access to the npm registry or a populated cache for the committed lockfile. The checks use local fixtures and require no `.env`, Discord credentials, database server or GoDaddy VPS. The root Node suite also needs Google Chrome for the local shell fixture.

From the checkout root, prepare the pinned SDK URL helper used by the research suite. The existing probe verifies the archive and selected module before extraction. Keep the temporary directory until the tests finish.

```sh
task_sdk_tmp=$(mktemp -d)
npm pack @discord/embedded-app-sdk@2.5.0 --pack-destination "$task_sdk_tmp" --silent
TASK_SDK_TMP="$task_sdk_tmp" python3 - <<'PYTHON'
import os
from pathlib import Path
import runpy

folder = Path(os.environ["TASK_SDK_TMP"])
_, module = runpy.run_path("scripts/research/t1-sdk-probe.py")["inspect"](next(folder.glob("*.tgz")))
(folder / "url.mjs").write_bytes(module)
PYTHON
export T1_SDK_URL_MODULE="$task_sdk_tmp/url.mjs"
```

Confirm the toolchain and run the checks in order.

```sh
git rev-parse HEAD
node --version
npm --version
python3 --version
python3 scripts/github-bootstrap/validate.py
npm ci --ignore-scripts
npm ci --ignore-scripts --prefix research-fixtures/canvas
npm ci --ignore-scripts --prefix database
npm run lint
npm run typecheck
npm run format:check
npm run boundaries
npm run test:engineering
npm test
npm run build
npm run test:config
node scripts/verification/verify_engineering.mjs
```

Use Node 24 if the version check shows a different major. If a tool is missing, install it or select the installed toolchain on your PATH, check its version, and repeat the sequence from the root. If dependency installation fails, resolve the registry or cache failure and rerun `npm ci --ignore-scripts`. Use npm to regenerate the lockfile when changing dependencies.

The engineering suite checks that root package scripts named in this guide’s shell blocks (`sh`, `bash` and `shell`) and inline code exist in `package.json`. It recognizes `npm test`, `npm run` and `npm run-script`, including boolean and equals-form options and separate values for `--workspace`, `-w`, `--prefix`, `--loglevel` and `--registry` before the subcommand or script. It follows list and blockquote fences, joins shell lines continued with an unescaped backslash and separates script names from file redirects. It handles simple quoted words, including the npm executable. The scanner recognizes the Markdown and shell conventions used here. It does not implement full Markdown or shell syntax or support other separate option values. Run the sequence above to verify command execution and arguments.

The standalone database install supplies mysql2 and the compiler for the database suites built by `npm test`. The separate canvas fixture installation uses its own committed lockfile and supplies dependencies for its Node suites. The shell fixture launches `google-chrome` on PATH, or the executable given by `CHROME_BIN`, in headless mode; it does not verify a real Discord client. The root `npm test` builds the workspaces and discovers Node test files recursively using `*.test.js`, `*.test.mjs`, `*.test.cjs`, `*.test.ts` and `*-test-*.mjs` (also `.js`, `.cjs` and `.ts`) names. It excludes hidden directories, dependencies, build outputs and coverage output. TypeScript suites must be under `database/test/` or a workspace `test/` directory and emitted by its build; missing output fails the command. Node runs the discovered suites with its experimental coverage report and one test worker (nested runner checks can start another). A failing build or suite fails the command. Python suites and real-platform tests are separate.

The build compiles workspace sources and emits `engineering-build/manifest.json` after every workspace succeeds. Typecheck removes the previous manifest and emits declarations for workspace resolution. If a build fails or is interrupted, partial `dist` files can remain. After the build process stops, rerun `npm run build` and confirm it exits successfully and produces a fresh manifest. Then rerun `npm run test:config`. The manifest attests to a completed engineering build. The Activity, API and bot remain scaffolds.

GitHub CLI is needed only for remote planning operations. The remote audit was not runnable in the local verification below because authenticated GitHub access was unavailable. Authenticate with the required read access for `python3 scripts/github-bootstrap/audit.py`. Follow the [bootstrap guide](../scripts/github-bootstrap/README.md) for any authorized remote mutation.

### Local verification, 26 December 2026

The setup sequence was exercised on Linux at base revision `1fbfa89103c17ab818c584d382d013298e1ad632` with the guide changes, Node 24.24.0, npm 11.21.3 and Python 3.12.3. The SDK archive preparation and both clean installations succeeded. The validation, lint, typecheck, formatting, boundaries, engineering tests, build, configuration tests and independent engineering verification passed. The full Node suite initially failed because Chrome could not start and an asset baseline timed out using the default temporary filesystem. After providing cached Chromium and its missing libraries, the browser cases passed, but the asset baseline timed out again. The full suite passed with `TMPDIR` set to a memory-backed temporary directory. This host cannot use Chromium’s sandbox, so the local fixture used a temporary wrapper with `--no-sandbox`; this does not establish browser sandbox security.

The local shell fixture is not a real Discord client or a physical device. VPS, real Discord and device verification remain open for their respective owners. Independent setup review and authenticated remote planning operations also remain open.

<a id="configuration-parser"></a>
## Configuration

The pure [configuration parser](../packages/config/README.md) accepts an environment map supplied by its caller. The [configuration contract](../planning/configuration-contract.md) requires these five names and defines their validation.

| Name | Required value |
| --- | --- |
| `PORT` | ASCII decimal port from 1 to 65535 |
| `NODE_ENV` | `development`, `test` or `production` |
| `DATABASE_URL` | MySQL URL with a host and database path |
| `DISCORD_CLIENT_ID` | Nonempty string of ASCII decimal digits |
| `SESSION_SECRET` | At least 32 JavaScript string characters with at least one non-whitespace character |

Invalid input returns `CONFIG_INVALID` and sorted, unique variable names. The parser performs structural checks without reading the process environment, opening a connection or binding a port. Keep populated `.env` files out of source control and keep development, staging and production secrets separate. Avoid logging a successful result or the raw environment because they can contain credentials. `DISCORD_CLIENT_SECRET` and `DISCORD_BOT_TOKEN` in [the environment example](../.env.example) are placeholders for future service integration. Startup wiring and credential verification remain separate work.

<a id="workspace-boundaries"></a>
## Workspace boundaries

| Workspace | Permitted workspace imports | Intended responsibility |
| --- | --- | --- |
| `apps/activity` | contracts, canvas | Discord Activity UI and HTTPS/WSS client |
| `apps/api` | contracts, config, auth, collaboration | Server-side session and HTTP/WSS entry points |
| `apps/bot` | contracts, config, auth, collaboration | Verified Discord interactions and moderation commands |
| `packages/contracts` | None | Shared versioned interfaces |
| `packages/canvas` | contracts | Editor adapter |
| `packages/auth` | contracts | Identity evidence and scoped access policy |
| `packages/collaboration` | contracts, auth | Authorized operations, sequencing and recovery |
| `packages/config` | None | Server-only configuration parsing |

Apps cannot import each other. Activity, canvas and contracts cannot import Node built-ins. The [boundary checker](../scripts/engineering/boundaries.mjs) evaluates workspace source and tests, including type imports and local aliases. The checker enforces repository import rules. Runtime authorization belongs to the service boundaries.

<a id="planned-auth-and-data-flow"></a>
## Planned authentication and data flow

The [architecture guide](architecture.md) describes the Activity, API, bot, collaboration and data flows under the [accepted T0 boundaries](workstreams/T0.md#t0-integration-and-handoff). In the planned runtime, the server verifies session and Discord evidence before deriving tenant scope. Client-supplied roles and board selectors carry no authority. HTTP, WSS and bot mutations use a shared authorization and command path. State, revision, receipt and accepted event commit together in private storage. The server rechecks read authority before releasing protected data and before replay or snapshot recovery. SQL and assets stay private behind the service boundary.

<a id="setup-verification-handoff"></a>
## Setup verification handoff

The maintainer and documentation owner coordinates setup and architecture consumer review for [GB-T13.01.01.T1](https://github.com/CompleteTech-DiscordApps/guildboard/issues/424). For [GB-T13.01.01.V1](https://github.com/CompleteTech-DiscordApps/guildboard/issues/425), record the exact archive revision, OS, tool versions and raw command outputs. Alongside the clean run, exercise a missing local tool, the names-only invalid-config result, and an engineering build interrupted before manifest publication followed by a successful retry. The engineering and configuration test suites contain focused scenarios for those build and parser boundaries.

The [T13 handoff](workstreams/T13.md#evidence-and-handoff) tracks independent verification. Runtime behavior, Discord client/proxy integration and GoDaddy deployment require separate acceptance evidence.
