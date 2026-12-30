# Historical VPS disk envelope cross-check

Stable ID: GB-T10.01.01.T1. Evidence level: synthetic arithmetic over historical candidate and envelope values; no usable disk capacity or release footprint was measured.

The historical research records 100 GB and 200 GB disk candidates alongside 54 GiB and 120 GiB envelopes. The SRE research proposes strict disk usage below 70%. To compare them, this cross-check interprets the candidate labels as decimal GB (`1 GB = 1,000,000,000 bytes`) and the envelope labels as binary GiB (`1 GiB = 1,073,741,824 bytes`). It treats each envelope as the usage numerator and each candidate as the total-capacity denominator.

| Historical row | Candidate capacity (bytes) | Envelope (bytes) | Nominal utilization | Margin to 70% boundary (bytes; decimal GB) | Minimum usable capacity meeting `<70%` (bytes; decimal GB) |
| --- | ---: | ---: | ---: | ---: | ---: |
| Staging: 100 GB / 54 GiB | 100,000,000,000 | 57,982,058,496 | 57.98% | 12,017,941,504; 12.018 GB | 82,831,512,138; 82.832 GB |
| Production: 200 GB / 120 GiB | 200,000,000,000 | 128,849,018,880 | 64.42% | 11,150,981,120; 11.151 GB | 184,070,026,972; 184.070 GB |

The margin is `0.70 × candidate capacity − envelope`. A positive margin means the envelope is below the proposed boundary for that candidate. These are arithmetic comparisons only; they do not establish how much disk is usable on a host.

The strict test is `10 × envelope_bytes < 7 × usable_capacity_bytes`. Therefore the least integer capacity that passes is `floor(10 × envelope_bytes / 7) + 1`. At that minimum, one byte less fails: for staging, `7 × (82,831,512,137) − 10 × 57,982,058,496 = −1`; for production, `7 × (184,070,026,971) − 10 × 128,849,018,880 = −3`. The negative values show the exact integer inequality fails before any rounding.

Comparing the raw GiB counts directly with decimal GB gives 54/100 = 54% and 120/200 = 60%, with apparent margins of 16 GB and 20 GB to 70%. That mixes units. Under the explicit byte conversion above, utilization is about 3.98 and 4.42 percentage points higher, and the actual boundary margins are about 3.982 GB and 8.849 GB smaller, respectively.

## Calculation

This uses only the Python standard library. The independent expected byte values below make the two documented cases explicit. Integer comparisons determine pass/fail and minimum capacity; rounding is only for the displayed percentages and decimal GB.

```sh
python3 -I -B - <<'PY'
from decimal import Decimal, ROUND_HALF_UP

ROWS = (
    ("staging", 100, 54, 57_982_058_496, 82_831_512_138),
    ("production", 200, 120, 128_849_018_880, 184_070_026_972),
)
GIB = 1 << 30
DECIMAL_GB = 10**9

for label, candidate_gb, envelope_gib, expected_envelope, expected_minimum in ROWS:
    candidate = candidate_gb * DECIMAL_GB
    envelope = envelope_gib * GIB
    assert envelope == expected_envelope

    boundary_margin = 7 * candidate // 10 - envelope
    assert 10 * envelope < 7 * candidate

    minimum = (10 * envelope) // 7 + 1
    assert minimum == expected_minimum
    assert 10 * envelope < 7 * minimum
    assert not (10 * envelope < 7 * (minimum - 1))

    utilization = (Decimal(envelope) * 100 / Decimal(candidate)).quantize(
        Decimal("0.01"), rounding=ROUND_HALF_UP
    )
    margin_gb = (Decimal(boundary_margin) / DECIMAL_GB).quantize(
        Decimal("0.001"), rounding=ROUND_HALF_UP
    )
    minimum_gb = (Decimal(minimum) / DECIMAL_GB).quantize(
        Decimal("0.001"), rounding=ROUND_HALF_UP
    )
    print(
        f"{label}: capacity={candidate} B envelope={envelope} B "
        f"utilization={utilization}% margin={boundary_margin} B ({margin_gb} GB) "
        f"minimum={minimum} B ({minimum_gb} GB); one byte less fails"
    )
PY
```

Expected output:

```text
staging: capacity=100000000000 B envelope=57982058496 B utilization=57.98% margin=12017941504 B (12.018 GB) minimum=82831512138 B (82.832 GB); one byte less fails
production: capacity=200000000000 B envelope=128849018880 B utilization=64.42% margin=11150981120 B (11.151 GB) minimum=184070026972 B (184.070 GB); one byte less fails
```

## Scope and uncertainty

PR #633 (`fbb324c`, merged in the recorded repository history) specifies the T10 topology and rollback contract. It makes release and rollback paths relevant to sizing, but supplies no measured disk consumption. ADR 0402 (GB-T10.S1, #325) is still marked proposed in this checkout; its provider-dependent choices remain conditional on the open T10 research prerequisite GB-T10.R1 (#324). The cross-check #328 depends on the deployment specification GB-T10.S1 (#325). ADR 0402's design retains active and previous releases, may stage a candidate, retains public Activity bundle namespaces for supported shells, and uses temporary files during attempts. Those requirements identify possible contributors to real peak usage; they do not give their sizes or a measured peak.

The historical envelope already names OS/images, SQL, assets, bounded logs, and backup staging. This document does not add separate estimates for those categories or count them twice. Filesystem metadata, reserved blocks, actual usable capacity, release and bundle footprints, temporary-space peaks, growth, and provider-specific capacity remain unknown. The historical candidates and envelope are not measured host results, and the proposed 70% objective is not an accepted capacity measurement.

This cross-check does not select a tier, price or provision a host, recommend deployment changes, set another threshold, or change the source research or earlier capacity tests. #325 remains open; acceptance remains open.

## Dependency reference check

From the repository root, check the issue references against the local ADR and dependency ledger:

```sh
python3 -I -B - <<'PY'
from pathlib import Path

doc = Path("docs/research/guildboard-vps-sizing.md").read_text()
adr = Path("docs/adr/0402-deployment.md").read_text()
deps = Path("planning/DEPENDENCIES.md").read_text()
research = Path("docs/research/t10-godaddy-vps-research.md").read_text()
assert "research prerequisite GB-T10.R1 (#324)" in doc
assert "#328 depends on the deployment specification GB-T10.S1 (#325)" in doc
assert "Stable issue ID: GB-T10.S1" in adr and "Prerequisite research GB-T10.R1" in adr
assert "#324 needs Platform Engineering review" in research and "storage limits" in research
lines = deps.splitlines()
assert any("GB-T10.S1" in line and "/325)" in line and "GB-T10.R1" in line and "/324)" in line for line in lines)
assert any("GB-T10.01.01.T1" in line and "/328)" in line and "GB-T10.S1" in line and "/325)" in line for line in lines)
print("Dependency references match local sources")
PY
```
