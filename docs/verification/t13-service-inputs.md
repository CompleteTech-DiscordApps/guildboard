# GB-T13 service input handoff worksheet

Evidence level: static repository comparison with synthetic drift checks. This worksheet describes the gap for an operator reviewing a prospective deployment. It does not establish that any service entry point exists, credentials are provisioned, or a unit can run.

<!-- inputs-json-start -->
```json
{
  "api": {
    "environment_files": [
      "/etc/guildboard/guildboard.env",
      "/etc/guildboard/slot-%i.env"
    ],
    "credentials": ["session-secret", "discord-client-secret"]
  },
  "migration": {"environment_files": [], "credentials": []},
  "backup": {
    "environment_files": [],
    "credentials": ["backup-key", "offhost-backup-credential"]
  },
  "base_contract_names": [
    "DATABASE_URL",
    "DISCORD_CLIENT_ID",
    "NODE_ENV",
    "PORT",
    "SESSION_SECRET"
  ]
}
```
<!-- inputs-json-end -->

## Unit profile inputs

| Profile | Environment inputs from unit directives | Credential files delivered by `LoadCredential=` | Other documented requirements |
| --- | --- | --- | --- |
| API `guildboard-api@.service` | `/etc/guildboard/guildboard.env` and `/etc/guildboard/slot-%i.env`. ADR 0402 D3 names `NODE_ENV`, `DISCORD_CLIENT_ID`, and per-slot `PORT` as non-secret settings. | `session-secret`, `discord-client-secret` | The API parser profile also needs `DISCORD_CLIENT_ID` and `DISCORD_BOT_TOKEN`; the unit does not load the bot token. The base parser needs `DATABASE_URL` and `SESSION_SECRET`, but the unit does not declare a database URL environment setting. |
| Migration `guildboard-migrate@.service` | No `EnvironmentFile=` directive | None | Runs as `guildboard-migrate`, a member of `guildboard-db`, with `AF_UNIX` only. ADR 0402 D4 specifies socket `auth_socket`; migration entry point and its configuration handoff are absent/unverified. |
| Backup `guildboard-backup@.service` | No `EnvironmentFile=` directive | `backup-key`, `offhost-backup-credential` | Runs as `guildboard-backup`, with `guildboard-assets` and `guildboard-db` groups. Backup invocation, SQL access and recovery-cut behavior are not established by the template. |

These names come from checked-in templates and ADR 0402 D3/D4/D11. Staging and production use separate hosts and separately issued credentials per D4. The templates do not specify or prove actual host values. No credential values are included here.

## Parser and SQL handoff

`planning/configuration-contract.md` requires the base inputs `PORT`, `NODE_ENV`, `DATABASE_URL`, `DISCORD_CLIENT_ID`, and `SESSION_SECRET`. The service-specific contract adds `DISCORD_BOT_TOKEN` and either `DISCORD_CLIENT_SECRET` for API or `DISCORD_PUBLIC_KEY` for bot. The current parser receives a caller-supplied environment map; it does not read `CREDENTIALS_DIRECTORY` or system environment itself. API template names `session-secret` and `discord-client-secret` therefore need an entry-point adapter that reads those delivered files and maps their contents to the parser's expected names. The API unit does not supply `DISCORD_BOT_TOKEN`, even though the API parser profile requires it. Neither migration nor backup currently has a defined parser contract in its entry point.

ADR 0402 D3/D4 requires a private MySQL Unix socket at `/run/mysqld/`, with socket access through `guildboard-db`; D4 selects OS-account `auth_socket` and leaves per-role password files only as a fallback if driver or test evidence requires them. The parser contract instead requires `DATABASE_URL` with `mysql:` scheme, a nonempty hostname and a database path. ADR 0402 D11 explicitly leaves the socket URL form and driver socket option unresolved. A service adapter and a selected, verified SQL driver must reconcile those requirements. The unit templates and parser contract alone do not prove socket authentication, URL compatibility, host access, database readiness or SQL authorization.

## Input disposition

| Input or condition | Evidence status | Handoff |
| --- | --- | --- |
| `PORT`, `NODE_ENV`, `DISCORD_CLIENT_ID` | Names sourced in ADR 0402 D3 and its environment files | Operator settings, separated by host/slot; actual values and ownership remain unverified. |
| `SESSION_SECRET`, `DISCORD_CLIENT_SECRET` | Credential names sourced in API unit and ADR 0402 D4 | API entry-point adapter must read corresponding files from `CREDENTIALS_DIRECTORY` and map names to parser inputs. Provisioning, validity and invocation behavior remain unverified. |
| `DISCORD_BOT_TOKEN` | Required by API service parser contract but absent from API unit `LoadCredential=` directives | Missing unit/profile handoff; no token value is requested or recorded here. |
| `DATABASE_URL` | Required by configuration contract; absent from API environment directives | Adapter/contract reconciliation needed for socket host and database path, plus a driver-supported socket option. Driver support and actual database identity remain unverified. |
| Migration and backup config/credential maps | Unit templates provide only the backup credential names; no entry-point contract maps them to parser inputs | Service owners must define the caller inputs and validate role-specific access. No entry point is present in the documented profile paths. |
| SQL account, socket and grants | ADR 0402 D3/D4 and T5 requirements describe intended roles and socket access | Actual MySQL configuration, `auth_socket` behavior, grants and server reachability remain unverified. |
| Staging/production separation | ADR 0402 D4 requires separate hosts and separately issued values | This is a documented requirement, not evidence of provisioned environments or separated credentials. |

## Synthetic names-only review

A synthetic review with required names absent is:

- Base parser missing names: `DATABASE_URL`, `DISCORD_CLIENT_ID`, `NODE_ENV`, `PORT`, `SESSION_SECRET`.
- API profile missing name when its unit directives are compared with its parser contract: `DISCORD_BOT_TOKEN`.
- Bot profile names not supplied by the API unit: `DISCORD_BOT_TOKEN`, `DISCORD_PUBLIC_KEY`.
- Environment groups to keep separate: `staging`, `production`; API, migration and backup credential roles remain distinct.

This is a name-only model, not a read of any local or deployed environment. No values, host names, addresses or credentials are inspected.

## Sources and limits

- Unit text: [`guildboard-api@.service`](../../infra/godaddy/services/guildboard-api@.service), [`guildboard-migrate@.service`](../../infra/godaddy/services/guildboard-migrate@.service), [`guildboard-backup@.service`](../../infra/godaddy/services/guildboard-backup@.service), and [`services README`](../../infra/godaddy/services/README.md).
- Parser input names and validation: [`configuration-contract.md`](../../planning/configuration-contract.md) and [`@guildboard/config README`](../../packages/config/README.md).
- Deployment and SQL requirements: [ADR 0402 D3, D4 and D11](../adr/0402-deployment.md). Its systemd directive references are the official [systemd.exec](https://www.freedesktop.org/software/systemd/man/latest/systemd.exec.html) and [systemd.service](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html) manuals, consulted by the ADR on 2026-12-26. No current target host behavior is inferred.

The worksheet is not a deployment instruction. Do not enable units based on this comparison. Real GoDaddy, MySQL, driver, credential-provisioning and service-start behavior remains unproven and needs evidence from the responsible deployment, data and service owners.
