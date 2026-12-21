# Convolution-Systolic-Array

CMPG307 VLSI course project, Fall 2026, team T01: a convolution accelerator built around an 8 × 8 output-stationary
systolic array, from Verilog to GDS in sky130A with LibreLane 3.0.14.

- **Design document:** [docs/design.md](docs/design.md)
- **Submitted version:** tag [`submission`](../../tree/submission) (commit e305979, sent as `T01.zip` on 20 Dec 2026).
  `main` holds the same design plus documentation added after the deadline.
- **Interactive pages:** [docs/pages/](docs/pages/), including the
  [design discussion guide](https://claude.ai/artifact/V1kP4QrJru8LjsQ9iMqRtm) and the
  [explorer](https://claude.ai/artifact/U6aPoB65oz98cVQmkB7q1H)

## Results

| | Base (graded design) | Overlapped jobs (bonus) |
|---|---|---|
| Clock period (set / effective) | 11.5 ns / 9.64 ns | 25 ns / 17.37 ns |
| Reference batch (`tests/ref`) | 15,762 cycles, **0.152 ms** | 22,347 cycles |
| Area (standard cells + macros) | **1.221 mm²** | 1.655 mm² |
| Power | 41.58 mW | 26.58 mW |
| Energy | **6.32 µJ** | |
| SRAM | 3 KB | 6 KB |
| Signoff | DRC, LVS, XOR, antenna: 0; no setup or hold violation at the typical corner | the same |

Time × area × energy of the base is 37.0 % below the team's first 25 ns run. Both netlists pass every course test in
gate-level simulation with Icarus 12.0.

## Two versions

| | Base | Overlapped jobs |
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
| `final/`, `final_overlapped/` | signed-off results: netlists, layout, timing, `metrics.json` |
| `scripts/` | simulation, flow and CI helpers |
| `docs/design.md` | design document |
| `docs/pages/` | interactive pages: explorer, discussion guide, base-design lesson and more |
| `docs/optimization/` | how the flow settings were chosen: plan, results of all 44 runs, baseline |
| `verification/` | hard, random and aimed tests beyond the course tests, internal checks, review report |

## Commands (from the repository root)

```bash
scripts/sim.sh rtl tests/public              # RTL simulation, base
scripts/sim.sh gls tests/public              # gate-level simulation of final/
scripts/sim.sh rtl tests/public overlapped   # the same two for the overlapped version
scripts/sim.sh gls tests/public overlapped
librelane config/config.json                 # full flow, base
librelane config/config_overlapped.json      # full flow, overlapped
```

Simulation needs Icarus Verilog 12.0 (`/usr/bin/iverilog`), outside the LibreLane `nix-shell`. `sim.sh` hides the
SRAM model's read/write messages; read the raw `vvp` output to see them. The extra tests are described in
[verification/README.md](verification/README.md).

## Branches

| Branch or tag | Content |
|---|---|
| `main` | the submitted design and its documentation |
| tag `submission` | exactly what was submitted |
| `base` | the team's first design (output-stationary, 6 KB SRAM); the overlapped version extends it |
| `base-optimized`, `pipeline`, `weight-stationary`, `ws-optimized` | the other designs the team built and compared |
| `archive/*-final` | the same designs with the `final/` of their full flow runs |
| `archive/faq-rep` | the optimization plan as it was revised after the FAQ of 15 and 16 Dec |
| `reports` | the first optimization plan |

## Team

| Member | Part |
|---|---|
| Mostafa Mohammed | Input side |
| Abdulrahman Jalal | Controller and compute core |
| Moslem Ahmed | Feeders and RAMs |
| Mariam Sameh | Output side |
