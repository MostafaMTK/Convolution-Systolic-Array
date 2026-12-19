# Convolution-Systolic-Array

CMPG307 VLSI course project, Fall 2026, team T01: a convolution accelerator built around an 8 x 8 systolic
array, from Verilog to GDS in sky130 with LibreLane 3.0.14.

The design document is [docs/design.md](docs/design.md).

## Two versions

| | Base (graded design) | Overlapped jobs (bonus) |
|---|---|---|
| RTL file list | `rtl/files.f` | `rtl/files_overlapped.f` (sources in `rtl/overlapped/`) |
| Flow configuration | `config/config.json` | `config/config_overlapped.json` |
| Final run | `final/` | `final_overlapped/` |

Both have the top module `conv_accel` with the same ports, and share the testbench, the tests and `config/lib/`.

## Layout

| Path | Content |
|---|---|
| `rtl/` | RTL, Verilog-2005 |
| `tb/`, `tests/` | testbench; public, team and reference tests |
| `model/gold.py`, `scripts/check.py` | gold model and checker from the course kit |
| `config/`, `config/lib/` | LibreLane configurations; fixed copies of the SRAM `.lib` files |
| `docs/design.md` | design document |

## Commands (from the repository root)

```bash
scripts/sim.sh rtl tests/public              # RTL simulation, base
scripts/sim.sh gls tests/public              # gate-level simulation of final/
scripts/sim.sh rtl tests/public overlapped   # the same two for the overlapped version
scripts/sim.sh gls tests/public overlapped
librelane config/config.json                 # full flow, base
librelane config/config_overlapped.json      # full flow, overlapped
```

Simulation needs Icarus Verilog 12.0 (`/usr/bin/iverilog`), outside the LibreLane `nix-shell`.

The team's first design is kept on the `base` branch.
