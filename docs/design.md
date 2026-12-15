# Design document: base-optimized (output-stationary 8 × 8 array)

> **Draft, part 1 of 2 (13 Dec).** Everything here comes from the RTL and the issue #1 run of this
> branch. Sections marked **TODO (team)** need the team's input: which branch is submitted, the bonus
> version, who did what, and the team's review of the decisions.

Repository layout as the handout asks: `rtl/` (with `rtl/files.f`), `tb/`, `config/config.json`,
`config/lib/`, `final/`, `docs/design.md`. Flow: LibreLane 3.0.14, sky130A (open_pdks 8afc834…),
CLOCK_PERIOD 25 ns, die 2300 × 1700 µm, LibreLane's own SDC (no SDC file, no constraint setting changed).

## 1. Architecture

### Dataflow: output-stationary

Each of the 64 PEs owns one output pixel of the current 8 × 8 output tile and keeps its running sum
(24-bit `acc`) inside the PE for the whole kernel. Only neighbours talk (`rtl/pe_array.v`):

- a **token** (weight + control bits) enters the top row and moves down one row per cycle;
- **pixels** enter the right column from 8 pixel feeders and move left one PE per shift;
- each PE also keeps a **shadow pixel** `s`, copied from the PE below, so the next kernel row starts
  without refilling the row (the bottom row copies from the bottom feeder);
- finished sums move **up** through the `acc` registers and leave from the top edge, one tile row every
  2 cycles, into 8 rescale units.

**Which edge the results leave from.** The FAQ (updated 7 Dec) lets the PEs of "the last row and of the
right column" send results out. Here they leave from one edge row only, the row where the tokens enter,
drawn as row 0 at the top; inner PEs pass their sums to a neighbour and have no connection to the outside.
Drawn upside down (row *i* renamed 7 − *i*), the same netlist has its results leaving the last row. **To
confirm with the TA (team)** that the rule is about edge PEs and not about the drawing.

Row *i* does row 0's work *i* cycles later (the token's skew); the pixel feeders receive their commands
through a register chain with the same skew, so every row stays consistent.

### Mapping and tiling

PE(*i*, *j*) computes `out[r0+i][c0+j] = Σ I[r0+i+u][c0+j+v] · W[u][v]` for the tile at (*r0*, *c0*).
Tiles go left to right in **bands** of 8 output rows, bands top to bottom. Per tile the controller issues
one command per cycle: kernel row 0 takes roundup4(s0 + K + 7) commands (fill the 8 pixels, then MACs),
kernel rows 1 … K−1 take roundup4(K) commands each (the shadow register removes the 7-pixel refill).

### Large kernels (K up to 16)

No splitting is needed: a PE accumulates all K × K products of its pixel, whatever K is. The kernel is
fetched in a circle into a 2-word prefetch queue (`rtl/weight_feeder.v`), one weight per MAC.

### Memory

3 × `sky130_sram_1kbyte_1rw1r_32x256_8` = **3 KB of the 8 KB allowed**:

- `image_ram` (2 macros): a ring of 24 image row slots (16 words = 64 pixels each, row-aligned by the
  input side's realigner) plus one copy of the kernel in each bank (addresses 192–255), so a weight read
  can use whichever bank is free. The array reads at most 8 + K − 1 ≤ 23 rows per band, so the next
  band's rows are loaded into the slots the previous band has left: **the image loads while the array
  computes**.
- `out_ram` (1 macro): 16 output row slots = two bands, so the array fills one band while the output side
  still sends the previous one. A tile row is exactly 2 aligned words, so one write port is enough.

Port use never collides by construction: every kernel row starts on a multiple of 4 cycles, so pixel
feeder *f* only reads on cycles ≡ *f* + 1 (mod 4); feeders 0–3 use port 0, 4–7 port 1
(`rtl/pixel_feeder.v`, `rtl/bottom_feeder.v`).

### Controller

Two layers (`rtl/controller.v`): a job FSM (IDLE → LOAD_KERNEL → COMPUTE → FINISH → DONE; `ready` only in
IDLE, `done` one cycle in DONE) and a command sequencer that walks band → tile → kernel row → weight and
issues one command per cycle. A kernel row starts as soon as the image rows it reads are in the ring, so
the first band starts after about 9 image rows instead of the whole image.

### Decisions and the numbers behind them

Reference workload `tests/ref` (N = 64: K = 3 then K = 16). Cycles K=3 / K=16 / total:

| Step | Change | SRAM | Cycles | Effect |
|---|---|---|---|---|
| base | output-stationary array, result chain | 6 KB | 3543 / 19956 / 23499 | starting point |
| E1 | full-speed output side (skid register) | 6 KB | 3451 / 19944 / 23395 | −0.4 % cycles |
| E2 | registered job constants | 6 KB | same | removes the N×N → in_ready worst path |
| E3 | shadow pixel register + bottom feeder | 6 KB | 2428 / 14068 / 16496 | −30 % cycles |
| E4 | 32-row image ring in 2 × 1 KB, image loads during compute | 4 KB | 1852 / 13292 / 15144 | macros 0.951 → 0.763 mm², −8 % cycles |
| E6a | no result chain (sums drain through `acc`) | 4 KB | 2060 / 13676 / 15736 | +3.9 % cycles, about −1,550 flip-flops |
| E5 | 3 × 1 KB: kernel in the image macros, 24-row ring | 3 KB | **2063 / 13699 / 15762** | macros 0.763 → 0.572 mm², about −1.5 mW |

Tried and dropped: a one-stage rescale (became the critical path, 15.15 ns before place and route), macros
side by side in the die centre (detailed routing did not finish in 6 h), clock gating in RTL (the ICG cell
breaks RTL simulation), operand isolation (about 0.1 % of power). Full list: `docs/comparison.md` on the
`reports` branch.

## 2. Flip-flops per block

3,943 flip-flops (`metrics.json`: 3,729 `dfxtp`, 213 `dfrtp`, 1 `dfstp`). The design is flattened, so
each flip-flop is attributed by the name of the register it drives in `final/nl/conv_accel.nl.v`.

| Block | Flip-flops | What it stores |
|---|---|---|
| `pe_array` (64 PEs) | 2,467 (≈ 38.5 per PE) | per PE: running sum `acc` (24 b), pixel `x`, shadow pixel `s`, the token passed down (weight + 6 control bits); synthesis drops constant and unused bits |
| `rescale` × 8 | 528 (66 each) | 2-stage pipeline: product `acc × M` (32 b), output pixel, valid |
| `pixel_feeder` × 8 | 389 | SRAM word register (32 b) and lane per feeder, the skewed command chain (slot, column, shift/cap/bottom) |
| `controller` | 108 | job settings N, K, M, s; FSM; band, tile, kernel-row and weight counters; the command register |
| `input_side` | 87 | realigner hold bytes, pending SRAM write (address, data, mask), row/column counters |
| `output_side` | 86 | output word, skid register, packer hold bytes, read address, rows read |
| `weight_feeder` | 78 | 2-word weight prefetch queue, its count, fetch pointer, token stage registers |
| `bottom_feeder` | 70 | the two words (8 pixels) of image row r0+u+8, stage bits |
| `output_writer` | 70 | tile position, pending SRAM write (address, data, mask), rows ready |
| `image_ram` | 8 | port grant registers |
| `out_ram` | 0 | — |
| renamed by the resizer | 52 | registers whose output net was renamed during repair; block not recoverable |
| **Total** | **3,943** | |

## 3. Macros

| Macro | Count | Capacity | Use |
|---|---|---|---|
| `sky130_sram_1kbyte_1rw1r_32x256_8` | 3 | 3 × 1 KB = **3 KB** | 2 × image ring + kernel, 1 × output buffer |

Macro area 0.572 mm². Placed in the corners as in the base design.

## 4. Waived flow checks

**None.** DRC (Magic and KLayout), LVS, antenna and XOR all pass, and both DRC checks stop the flow on any
violation (`ERROR_ON_MAGIC_DRC` and `ERROR_ON_KLAYOUT_DRC` true). Magic checks the SRAM macros through the
PDK abstract views (`MAGIC_DRC_MAGLEFS`: pins and obstructions), so every cell and wire of ours, also over
and around the macros, is checked; only the vendor layout inside the macros is not re-checked. KLayout
checks the full GDS. Result in `final/metrics.json`: Magic DRC 0, KLayout DRC 0, LVS 0, XOR 0, antenna 0.

## 5. The .lib side effect (extrapolated slews)

The shipped SRAM `.lib` files give `addr0`, `addr1` and `wmask0` a `max_transition` of 0.04 ns, which no
sky130 cell can drive (RSZ-0090). As the handout requires, `config/lib/` holds a copy of the one `.lib`
used (`sky130_sram_1kbyte_1rw1r_32x256_8_TT_1p8V_25C.lib`) with those three values set to 0.5 ns (the library default, as in OpenRAM PR #306), and the config
points to them. **Side effect:** the macros' timing tables stop at 0.04 ns, so for the real, slower edges on
those pins the tools extrapolate beyond the table; the SRAM setup and delay numbers on those pins are
therefore estimates.

## 6. Max slew and max capacitance (FAQ)

Not part of a clean flow, but listed here as the FAQ asks. At the graded tt corner
(`56-openroad-stapostpnr/nom_tt_025C_1v80/checks.rpt`):

| Check | Violations at tt | Limit | Where |
|---|---|---|---|
| Max slew | 3,224 | 0.75 ns | 2,548 logic-cell inputs (worst −0.52 ns), 587 fanout-buffer inputs (worst 1.58 ns, −0.83 ns), 67 antenna diodes on those nets, 17 SRAM macro pins (worst −0.30 ns), 3 clock-tree pins |
| Max capacitance | 112 | 0.2 pF | 73 SRAM macro output pins (worst −0.03 pF), 24 repair buffers, 11 logic cells, 3 clock-tree buffers (worst 0.40 pF) |

All corners together: 20,254 slew / 244 cap, most at the slow ss corner. **Reducing them is still open:** it
needs new flow runs (for example stronger design repair before CTS), which have not been made yet.

## 7. PPA of the submitted run

From `final/metrics.json` and gate-level simulation of `final/nl/conv_accel.nl.v` on `tests/ref`:

| Ref cycles (K=3 / K=16 / total) | tt setup WS | Effective period | **Time** | Stdcell area | Macro area | **Area** | Power | **Energy** |
|---|---|---|---|---|---|---|---|---|
| 2063 / 13699 / 15762 | +8.05 ns | 16.95 ns | **0.267 ms** | 0.695 mm² | 0.572 mm² | **1.267 mm²** | 20.58 mW | **5.50 µJ** |

Signoff: tt setup and hold violations 0 (hold WS +0.38 ns), route DRC 0, Magic and KLayout DRC 0, LVS 0,
XOR 0, antenna 0. GLS passes public 6/6, team 8/8 and ref 1/1 with the kit's 1 Dec testbench and Icarus
Verilog 12.0, the grading version. Tests: `tests/public/` (kit), `tests/team/` and `tests/ref/` (ours).

## 8. Bonus: overlapped jobs beside the base — TODO (team)

**Where it goes (FAQ, 15 Dec):** in this same repository and branch, not in a branch of its own:
`rtl/files_overlapped.f`, `config/config_overlapped.json` and `final_overlapped/` (same file rules as
`final/`). Top module `conv_accel` with the same ports; testbench, tests, `config/lib/` and this document are
shared. This section sets its area, power and batch total cycles beside the base design's.

**To decide:** which overlapped version is presented. The existing one is the `pipeline` branch: the first
base design (`main`) plus a second kernel slot, per-job config copies and a 2-entry output job queue. It is not
yet in the layout above, and it overlaps the `main` design, not this one. Issue #1 runs, same flow:

| | base (`main`) | overlapped (`pipeline`) |
|---|---|---|
| Area (mm²) | 1.643 | 1.656 (+0.8 %) |
| Power (mW) | 26.58 | 27.44 (+3.3 %) |
| Batch total cycles, `tests/ref` | 23,500 | 22,347 (−4.9 %) |
| Batch total cycles, `t05_stalls` | 10,404 | 7,714 (−26 %) |

Beside this design, which needs 15,763 batch cycles on `tests/ref` without overlapping jobs, the `pipeline`
version is slower (22,347) and larger. An overlapped version of this design would need the same additions
ported here, plus its own clean flow run and GLS.

## 9. Who did what — TODO (team)

## 10. Team review of the decisions — TODO (team)
