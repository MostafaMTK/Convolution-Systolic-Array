# Verification beyond the course tests

Tests aimed at the weak spots of our architecture, with expected outputs from the course's gold model
(`model/gold.py`), so every expected value is the course's own. The course tests in `tests/` are run with
`scripts/sim.sh`; everything here is extra.

## Files

| File | What it does |
|---|---|
| `make_hard.py <repo> <dir>` | writes 141 tests (3,007 jobs), see the groups below |
| `fuzz.py <repo> <dir> <tests> <seed>` | random tests over the full legal range (N, K, M, s, stalls, start delay) |
| `make_gate.py <repo> <dir>` | 6 short, hard tests, sized for gate-level simulation |
| `garbage_padding.py <dir>` | puts random values in the unused padding bytes (the gold model writes 0 there) |
| `aim_collisions.py <repo> <dir> <tests> <seed>` | overlapped version: next job's image arrives while a large job computes its last band |
| `run_hard.sh <repo> <dir> <file list> <checks yes/no> <parallel> [icarus]` | runs a folder of tests, then `scripts/check.py`; Verilator by default, Icarus (the grading simulator) on request |
| `hard_checks.v` | internal checks, base version: memory port clashes, lost writes, late weights, X values; counts how often each corner case was reached |
| `overlap_checks.v` | internal checks, overlapped version: port clashes, lost reads, read and write of the same word in one cycle; use `CHECKS=overlap_checks.v` |
| `planted_bugs.sh <repo> <dir>` | plants 14 small bugs in a copy of the RTL, one at a time; each must be caught |
| `codex-review-report.md` | an independent review of both versions by a second AI agent (19 Dec) |

| Test group (`make_hard.py`) | Risk it targets |
|---|---|
| `geo` | all 735 legal (N, K) pairs: row realigner, partial tiles, output packing |
| `geost` | the same with stalls, late starts and random padding bytes: full ring, full output buffer, memory port sharing |
| `wpos` | a kernel with a single 1 at each position: a wrong pixel or weight address shows as a shifted image |
| `arith` | exact halves, clamp edges, all 32 shifts, the largest sum (16,646,400 in 24 bits) |
| `trans` | back-to-back jobs with extreme size changes: state left from the previous job |
| `stall` | freezes up to 3,000 cycles and slow trickles, at the kernel sizes where the controller changes behaviour |

## Example

```bash
python3 verification/make_hard.py . /tmp/hard
SRAM=<folder with the two sky130 SRAM .v models> \
  bash verification/run_hard.sh . /tmp/hard rtl/files.f yes 8            # base version, with hard_checks.v
python3 verification/aim_collisions.py . /tmp/aim 500 1
CHECKS=overlap_checks.v SRAM=... \
  bash verification/run_hard.sh . /tmp/aim rtl/files_overlapped.f yes 8  # overlapped version
```

Needs `verilator` (5.044 was used), `g++` and `make` in the PATH, and the sky130 SRAM models in `$SRAM` or
`<repo>/sram`. Verilator is about 500 times faster than Icarus here; it gives unknown values random bits, so a design
that relies on an X fails. An output stall of 100 % never ends in the course testbench, so keep it at 99 % or less.

## Results of the submitted versions (tag `submission`)

| | Base | Overlapped |
|---|---|---|
| Course tests, RTL and gate level (Icarus 12.0) | 15 / 15 | 15 / 15 |
| Hard tests, 141 tests (3,007 jobs), RTL | pass | pass |
| Random tests (fuzz), 250 tests (4,533 jobs), RTL | pass | pass |
| Aimed collision tests, 3,000 tests (18,000 jobs), RTL | pass | pass, 0 collisions (50 before the fix) |
| Further gate-level tests (hard + aimed) | 6 / 6 | 12 / 12, with the 2 tests that collide in Icarus before the fix |

`planted_bugs.sh` caught all 14 planted bugs (19 Dec). The overlapped version was also run with every skipped read (row or column 64 and up) loading random data instead:
every output stayed correct, so no counted pixel depends on those reads.
