# Synthetic Activity mapping preflight

This local review tool models an ordered list of mappings for each supplied
environment. It does not register mappings or send requests. T10's
[deployment contract](../workstreams/T10.md#deployment-topology-v1) calls for
specific API, scoped asset and WSS prefixes before a covering Activity shell
fallback. The [Discord developer guide](../discord-developer-guide.md#discord-registration-mappings)
records host or directory targets without schemes and more specific prefixes
before parents. The guide cites the [Discord local development guide](https://docs.discord.com/developers/activities/development-guides/local-development),
checked 2026-11-17. The model below uses segment boundaries for its coverage
checks; actual Discord matching and forwarding behavior remain unproven by it.

Run from the repository root with Python 3; this complete example uses invented
hosts and routes, not defaults or approved routes:

```sh
python3 scripts/verification/t1_mapping_preflight.py <<'JSON'
{
  "environments": [
    {
      "label": "trial",
      "mappings": [
        {"kind": "api", "prefix": "/service", "target": "edge.example.test/service"},
        {"kind": "asset", "prefix": "/private/files", "target": "edge.example.test/files"},
        {"kind": "wss", "prefix": "/realtime", "target": "edge.example.test/realtime"},
        {"kind": "fallback", "prefix": "/", "target": "shell.example.test"}
      ],
      "samples": [
        {"path": "/service/boards", "target": "edge.example.test/service"},
        {"path": "/private/files/item", "target": "edge.example.test/files"},
        {"path": "/realtime/connect", "target": "edge.example.test/realtime"},
        {"path": "/services", "target": "shell.example.test"}
      ]
    }
  ]
}
JSON
python3 -m unittest discover -s tests/verification -p test_t1_mapping_preflight.py
```

Alternatively pass a regular fixture JSON file as the sole argument. A successful
check prints `mapping preflight passed` and exits 0; any invalid or uncheckable
input exits 1 with a bounded, value-free diagnostic. Input is capped at 256 KiB,
100 environments, and 100 mappings and samples per environment. Each label is
unique. Each environment has exactly one `api`, `asset`, `wss` and `fallback`
mapping; additional mappings use kind `other`. Every required kind needs a
sample that actually selects it. Samples declare the entire expected mapping
target, not a rewritten URL. The fallback must cover each required prefix.
All overlapping mappings, including `other`, must put children before parents;
duplicate prefixes fail. `/service` covers `/service` and `/service/boards`,
not `/services`. Order and samples are checked independently per environment.

For a deliberately bad example, move the fallback to the start of the list
above: the check rejects the parent preceding its children. Removing the asset
mapping or changing a sample target also fails. The checker accepts only simple
absolute paths without trailing slashes (except `/`), percent escapes, query
strings, dot segments or Unicode, and simple scheme-free host/directory target
strings. Such inputs are rejected rather than normalized or guessed. These
constraints define this review fixture, not the full Portal grammar. Do not put
credentials, private addresses or real sensitive data in fixtures.

Portal registration, approved routes and targets, identity, cookies and origin
rules remain with the Discord and platform owners. They must verify actual
proxy forwarding, HTTPS/WSS upgrades and reconnects, and each supported
client on approved infrastructure. A passing fixture is not platform, security,
authorization or compatibility evidence. Independent review and live issue
coordination remain open.
