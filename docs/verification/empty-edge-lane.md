# Empty-edge CI lane

`empty-edge.yml` runs the existing Nginx experiment when its fixture, test,
guide, or lane files change in a pull request, and when those files change on
`main`. It checks for `nginx` and `openssl` on the hosted Ubuntu runner and
fails with the missing command named. The runner must provide both tools; this
workflow does not install packages. The check prints `nginx -v` and
`openssl version` to make the observed prerequisites visible in CI.

After the prerequisite check, the lane invokes only
`tests/infra/test_nginx_empty_edge.py`. That experiment generates an ephemeral
certificate and key in a temporary directory, binds Nginx to loopback, and
removes the temporary files on cleanup. The workflow requires a nonzero
unittest count and propagates test failures. It does not configure a host, use
a public certificate, deploy anything, or test Discord networking.

Run the same commands locally from the repository root:

```sh
command -v nginx
command -v openssl
nginx -v
openssl version
set -uo pipefail
output="$(python -m unittest discover -s tests/infra -p test_nginx_empty_edge.py -v 2>&1)" || {
  status=$?
  printf '%s\n' "$output"
  exit "$status"
}
printf '%s\n' "$output"
printf '%s\n' "$output" | grep -Eq '^Ran [1-9][0-9]* tests?'
```

The lane's structural checks use synthetic prerequisite and unittest results;
they do not run Nginx. A successful hosted run provides loopback fixture
evidence only. Actual host configuration, certificate chain and renewal,
IPv4/IPv6, WSS, Discord Activity mappings, and VPS behavior remain unproven and
require the owners and external environments identified in [the T10
workstream](../workstreams/T10.md#local-empty-edge-experiment-gb-t100201).
