# T13 synthetic Discord client comparison exercise

This offline review exercise compares two fictional reports with the
[Discord developer guide](../discord-developer-guide.md). It uses no Discord
account, application, device, service, or network. These scenarios are review
fixtures, not observations. The guide's claims remain unresolved until the
owners and consumers named there verify them in their required environments.

## Compare the reports

### Report A: shell loaded, mapped WSS failed

A synthetic report says an Activity shell returned successfully in a preview
Discord client. A request for the shell's static HTML and assets completed over
HTTPS. The client then attempted the mapped WSS URL and did not complete the
WebSocket upgrade. No `AuthV1` message was sent, no board room was joined, and
no protected board response was received.

This report supports only the narrow statement that the described shell request
completed in the stated synthetic setup. It does not show that the mapped WSS
path works, that the client authenticated, or that a member can access a board.
The missing observations are the exact client build and channel, configured URL
mapping and forwarded path, HTTPS and WSS request/upgrade results, proxy and
server logs with secrets removed, and a retry/reconnect result. The T8 transport
owner must inspect the upgrade and auth boundary; T10 must provide actual
proxy/VPS observations; T1 and the client owner must identify the supported
client and launch context. Quality Engineering records the qualifying T12
receipt. A shell response cannot stand in for any of those observations.

### Report B: transport succeeded, membership is unverified

A second synthetic report says HTTPS completed and the WSS connection upgraded.
It does not include an authenticated guild result. The membership lookup is
marked unavailable or unverified; there is no authoritative membership source,
observation time, freshness deadline, guild/channel scope, or role evidence.

This report supports only the stated transport outcome in its synthetic setup.
It does not establish that the user belongs to the guild, can view the channel,
or may use Guildboard. An unverified membership outcome is **unknown**, not a
confirmed denial and not a successful membership check. Stop before issuing a
session or allowing a protected board read or write. T1 owns identity and
membership evidence and freshness; T8 owns the transport/authentication
handoff; T2 owns policy decisions that consume verified evidence. The relevant
owners must provide an authoritative, scoped, dated observation and a qualifying
T12 receipt before anyone records an access outcome. Do not retry by trusting
client-supplied guild, channel, role, or permission values.

## Compare evidence classes and handoffs

Use the [Discord developer guide's mapping instructions](../discord-developer-guide.md#discord-registration-mappings),
[planned HTTP/WSS contract](../discord-developer-guide.md#discord-http-wss-contract),
and [verification handoff](../discord-developer-guide.md#discord-verification-handoff)
to identify the questions. Those sections are planned guidance, not proof that
the described Guildboard runtime exists. The guide links the official Discord
[networking guide](https://docs.discord.com/developers/activities/development-guides/networking),
[Embedded App SDK reference](https://docs.discord.com/developers/developer-tools/embedded-app-sdk),
and [OAuth2 guide](https://docs.discord.com/developers/topics/oauth2). These links
are pointers for review; this exercise does not fetch or revalidate their live
contents.

| Question | Report A | Report B | Evidence owner / T12 handoff |
| --- | --- | --- | --- |
| Did the shell load? | Synthetic HTTPS success only. | Synthetic HTTPS success only. | Client owner records exact Activity build and client environment. |
| Did mapped WSS upgrade? | No; this is the unresolved transport failure. | Yes, in the synthetic report only. | T8 owns transport/auth; T10 owns actual mapping and proxy evidence. T12 `production-discord` includes `mapped-proxy` and `upgrade`. |
| Was the user authenticated? | No authenticated message was sent. | Not established by a successful upgrade. | T1/T8 record the exact auth result; T12 `discord-startup` includes `activity-startup` and `authenticated-guild`. |
| Was guild/channel membership verified? | No membership result exists. | No authoritative membership evidence; outcome is unknown. | T1 supplies source, scope, observation time, freshness and result; T2 consumes it for policy. |
| Does this establish stable support? | No. | No. | T12 real Discord rows stay `not-run` until candidate-scoped evidence and support decisions exist. |

### Preview and local fake limits

A preview build can help explore a preview client, but the T12 matrix keeps
`discord-previews` separate from stable client rows. Its required evidence
includes the exact preview build/channel, a launch and proxy smoke observation,
and a separation from the stable gate. It cannot establish a stable desktop or
mobile claim. Stable Windows and macOS desktop, and physical iOS and Android,
rows each need their own candidate build, exact Discord/OS/device versions,
launch and authorization evidence, the applicable mapped HTTPS/WSS observation,
and dated redacted receipts. Firefox remains separately support-gated in T12.

A local fake can check the exercise's wording, links, and matrix references. It
cannot establish Discord iframe behavior, a real URL mapping or WSS upgrade,
provider authentication, membership, client rendering, or a physical device
result. The T12 environment registry marks these client and VPS observations
`not-run`; this exercise does not change that state or mark a platform check
passed. Actual Discord evidence belongs to the named T1/T8/T10 owners and
Quality Engineering, with approved scope and the exact candidate environment.

## Blank redacted comparison form

Leave every value blank until a real, authorized observation is recorded. Do
not enter tokens, secrets, user names, guild/channel IDs, private addresses, or
raw private traces. Store access-controlled evidence only in its approved
location and put a redacted reference or digest here.

| Field | Value |
| --- | --- |
| Stable issue ID and scenario |  |
| App build / exact commit |  |
| SDK version and integrity reference |  |
| Discord client build and channel |  |
| OS, browser or physical device build |  |
| T12 environment row and evidence class |  |
| Approved test scope and owner |  |
| URL mapping prefix and redacted target label |  |
| HTTPS shell result and timestamp |  |
| WSS route, upgrade result and timestamp |  |
| Authentication result and interface version |  |
| Membership evidence source and observation time |  |
| Guild/channel scope, freshness deadline and outcome |  |
| Reconnect or interruption result |  |
| Redacted artifact digest and date |  |
| Missing observations and responsible owner |  |
| T12 native issue, case IDs and receipt |  |
| Reviewer and exact reviewed commit |  |
| Limitations / still pending |  |

## Local evidence

Run the focused check from the repository root:

```sh
PYTHONDONTWRITEBYTECODE=1 python3 -B -m unittest discover -s tests/verification -p test_t13_client_comparison.py -v
```

This test checks local guide links and official guide URL references, report
separation, the T12 regression case names and environment-specific evidence
fields, and that the comparison form remains blank and redacted. It does not
open the links or execute Discord, a browser, a proxy, membership lookup, a
server, or a device. Hosted CI and all real Discord, GoDaddy, stable desktop,
mobile, and independent review checks remain pending under their native issues.
