# 0072. The native core budget is 1.125 MiB

- Status: accepted (2026-11-30)
- Date: 2026-11-30
- Deciders: Claude (engineering lead), for mz to overrule
- Amends: [ADR 0025](0025-shared-rust-core.md) (gate "Native slice size")

## Context

ADR 0025 set a gate of 1 MiB (1,048,576 bytes) for each stripped native
slice of the shared core. The number is a default taken from Bipe ADR 0267,
not a product limit. ADR 0025 says that a failed gate needs a new ADR with
the numbers.

On 2026-11-30 the Linux x86_64 JVM slice (`libseptena_core.so`, stripped) on
`main` was 1,047,944 bytes: 632 bytes under the gate. Item keys (#501,
TASK_REFERENCES_SPEC §3.1) add about 1 KiB. Four smaller forms of the same
parser, without Unicode case tables and without recursion, all stayed over
(1,048,856 to 1,049,144 bytes). Every rule that moves into the core from now
on meets the same wall. The other slices (Apple, Android, Windows, Linux
ARM64) were under the gate.

## Decision

The gate for each stripped native slice is 1.125 MiB (1,179,648 bytes).
`BUDGET_NATIVE` in `.github/workflows/core.yml` holds the number. The WASM
gate (300 KiB Brotli) and the time gate do not change.

## Consequences

- About 128 KiB of room for rules that move into the core (ADR 0025 §3).
- A slice is still a small part of each app download.
- When a slice reaches the new gate, a new ADR records the numbers again.

## Links

ADR 0025, `docs/SHARED_CORE_SPEC.md`, #501
