# Design document: convolution accelerator (T01)

The submitted design is an **output-stationary 8 × 8 systolic array** (`rtl/files.f`, `config/config.json`,
`final/`). The bonus version with overlapped jobs sits beside it (`rtl/files_overlapped.f`,
`config/config_overlapped.json`, `final_overlapped/`) and is described in section 8.

Flow: LibreLane 3.0.14, sky130A (open_pdks 8afc834…), CLOCK_PERIOD 11.5 ns, die 2300 × 1700 µm, LibreLane's own
SDC (no SDC file, no constraint setting changed).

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

**Which edge the results leave from.** Results leave from one edge row only, row 0 at the top; inner PEs
pass their sums to a neighbour and have no connection to the outside. The FAQ (updated 16 Dec) lets edge PEs
send results out from any edge of the array, and the TA confirmed by email that this design is acceptable.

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
breaks RTL simulation), operand isolation (about 0.1 % of power). The first design
(first row of the table) is kept on the `base` branch of the repository.

## 2. Flip-flops per block

3,943 flip-flops in the synthesis report (Yosys `stat.rpt`): 3,729 `dfxtp`, 213 `dfrtp` (reset to 0), 1 `dfstp` (set
to 1). Synthesis flattens the design, so the split per block comes from the name of the register each flip-flop drives
in `final/nl/conv_accel.nl.v`, which has the same 3,943.

| Block | Flip-flops | What it stores |
|---|---|---|
| `pe_array` (64 PEs) | 2,467 (≈ 38.5 per PE) | per PE: running sum `acc` (24 b), pixel `x`, shadow pixel `s`, the token passed down (weight + 6 control bits); synthesis drops constant and unused bits |
| `rescale` × 8 | 528 (66 each) | 2-stage pipeline: product `acc × M` (32 b), output pixel, valid |
| `pixel_feeder` × 8 | 389 | SRAM word register (32 b) and lane per feeder, the skewed command chain (slot, column, shift/cap/bottom) |
| `controller` | 121 | job settings N, K, M, s and the constants derived from them; FSM; band, tile, kernel-row and weight counters; the command register |
| `output_side` | 119 | output word, skid register, packer hold bytes, read address, rows read |
| `input_side` | 87 | realigner hold bytes, pending SRAM write (address, data, mask), row/column counters |
| `weight_feeder` | 83 | 2-word weight prefetch queue, its count, fetch pointer, token stage registers |
| `bottom_feeder` | 71 | the two words (8 pixels) of image row r0+u+8, stage bits |
| `output_writer` | 70 | tile position, pending SRAM write (address, data, mask), rows ready |
| `image_ram` | 8 | port grant registers |
| `out_ram` | 0 | — |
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
sky130 cell can drive (RSZ-0090). As the handout requires, `config/lib/` holds copies of the two `.lib`
files used, `sky130_sram_1kbyte_1rw1r_32x256_8` (both versions) and `sky130_sram_2kbyte_1rw1r_32x512_8` (overlapped
version only), with those three values set to 0.5 ns (the library default, as in OpenRAM PR #306), and the configs
point to them. **Side effect:** the macros' timing tables stop at 0.04 ns, so for the real, slower edges on
those pins the tools extrapolate beyond the table; the SRAM setup and delay numbers on those pins are
therefore estimates.

## 6. Timing, slew and capacitance warnings

Not part of a clean flow, but listed here as the FAQ asks. At the graded corner (nom_tt_025C_1v80):

| Check | Violations at tt | Limit | Where |
|---|---|---|---|
| Max slew | 3,020 | 0.75 ns (SRAM address and mask pins 0.5 ns) | 2,411 logic-cell inputs (worst 1.48 ns), 534 repair-buffer inputs (worst 1.48 ns), 29 antenna diodes on those nets, 43 SRAM pins (worst 1.54 ns), 3 clock pins |
| Max capacitance | 97 | 0.2 pF (SRAM outputs 0.028 pF) | 57 SRAM output pins (worst 0.070 pF), 22 repair buffers, 14 logic cells (worst 0.43 pF), 4 clock pins (worst 0.39 pF) |

All corners together: 16,612 slew and 217 capacitance warnings, most of them at the slow corner.
Timing-driven placement cut the tt slew warnings from 4,709 to 67 in a test at 14.5 ns, but its extra repair
buffers made the area 4 % larger, so it was not used.

**Corners.** Timing is judged at the typical corner only, because the SRAM `.lib` files exist only for it. Setup
and hold pass there (worst setup slack +1.86 ns, worst hold slack +0.144 ns). The corners that are not judged have misses:

| Corner (worst of min, nom and max wires) | Setup: worst slack, paths that miss | Hold: worst slack, paths that miss |
|---|---|---|
| Typical, 25 °C, 1.80 V (**judged**) | +1.77 ns, **0** | +0.144 ns, **0** |
| Fast, -40 °C, 1.95 V | +2.88 ns, 0 | -0.022 ns, up to 12 |
| Slow, 100 °C, 1.60 V | -6.15 ns, up to 1,894 | -1.03 ns, up to 126 |

The setup misses come from the 11.5 ns clock, which was chosen for the typical corner: at the slow corner the cells are much
slower, and the design would need a clock of about 17.7 ns. The hold misses come with the zero hold margin, and a slower
clock does not fix them. A chip meant for manufacturing would need both fixed, with SRAM models for every corner.

## 7. PPA of the submitted run

From `final/metrics.json` and gate-level simulation of `final/nl/conv_accel.nl.v` on `tests/ref`:

| Ref cycles (K=3 / K=16 / total) | tt setup WS | Effective period | **Time** | Stdcell area | Macro area | **Area** | Power | **Energy** |
|---|---|---|---|---|---|---|---|---|
| 2063 / 13699 / 15762 | +1.86 ns | 9.64 ns | **0.152 ms** | 0.648 mm² | 0.572 mm² | **1.221 mm²** | 41.58 mW | **6.32 µJ** |

Signoff: Magic DRC 0, KLayout DRC 0, LVS 0, XOR 0, antenna 0 and routing DRC 0 errors, with no setup or hold violation at the typical
corner. The gate-level simulation of this netlist passes all 15 tests (6 public, 8 team, 1 reference). In RTL simulation both
versions also pass 3,007 further jobs: every legal (N, K) pair with and without stalls, rounding and clamp edges, all 32 shifts,
the largest sums, back-to-back jobs and long stalls on both streams.

### How the flow settings were chosen

The settings were chosen by running the flow with one or a few changes at a time and comparing time × area × energy
(T·A·E) with the first run of this RTL (25 ns clock, density 35 %).

| Run | Time (ms) | Area (mm²) | Power (mW) | Energy (µJ) | T·A·E |
|---|---|---|---|---|---|
| 25 ns clock, starting point | 0.267 | 1.267 | 20.58 | 5.50 | – |
| 14.5 ns clock | 0.181 | 1.275 | 35.46 | 6.43 | −20.1 % |
| + delay cells excluded, hold margin 0 | 0.177 | 1.216 | 35.37 | 6.25 | −27.8 % |
| 12 ns, + no output-port buffers | 0.157 | 1.217 | 42.75 | 6.69 | −31.5 % |
| + placement density 75 % | 0.157 | 1.218 | 39.83 | 6.24 | −36.1 % |
| **11.5 ns clock (submitted)** | **0.152** | **1.221** | **41.58** | **6.32** | **−37.0 %** |

- **Clock 11.5 ns.** At 45 % density, 12 ns gave −29.4 %, 11 ns −28.9 % and 13 ns −28.9 % (13 ns with output-port
  buffers), so the optimum is flat. At 75 % density, 11.5 ns beat 12 ns (−37.0 % against −36.1 %). At 11 ns three kinds of
  paths stay near 9.8 ns, so a faster clock mostly adds power.
- **Delay cells excluded** (`EXTRA_EXCLUDED_CELLS`). The repair steps used slow delay cells as ordinary buffers.
- **Hold margin 0.** The extra margin added thousands of hold cells, some on the slowest path (SRAM to register).
- **No output-port buffers.** They sat on the `in_ready` path, which went from 10.28 to 9.56 ns without them.
- **Density 75 %.** Shorter wires, fewer repair buffers, less power. At 12 ns, 55 % and 65 % both gave −34.8 %, 70 % −34.1 %,
  78 % −34.0 %, 85 % −30.1 % and 45 % −29.4 %: layouts differ by several percent from run to run.
- **Tried and dropped:** other synthesis strategies (area grows or the SRAM path gets slower), smaller clock
  buffers, tighter clock clustering (+23 % clock power), timing-driven placement (+4 % area).

## 8. Bonus: overlapped jobs beside the base

The overlapped version accepts the next job while the current one is still computing and sending its results. It is
built on the team's first output-stationary design (branch `base`), which has the same 8 × 8 array and output rule
but a plainer memory system: 2 × 2 KB image memory and 2 × 1 KB for the output buffer and the kernels (6 KB).

**What overlapping adds:** a second kernel slot (the next kernel loads while the current one is used), a copy of the
job settings for each stage (load, compute, output), and a 2-entry queue of jobs waiting for their output. Results leave in job
order and every job has its own one-cycle `done`.

| | First design (`base` branch) | **Overlapped** (`final_overlapped/`) | Submitted base (`final/`) |
|---|---|---|---|
| Area (mm²) | 1.643 | **1.655** | 1.221 |
| Power (mW) | 26.58 (25 ns clock) | **26.58** (25 ns clock) | 41.58 (11.5 ns clock) |
| Batch total cycles, `tests/ref` | 23,500 | **22,347** | 15,763 |
| Batch total cycles, `t05_stalls` | 10,404 | **7,714** | 6,877 |
| Effective period (ns) | 16.73 | **17.37** | 9.64 |
| SRAM | 6 KB | 6 KB | 3 KB |
| Flip-flops | 4,725 | 4,923 | 3,943 |

- **Against the design it extends**, overlapping saves 4.9 % of the batch cycles on `tests/ref` and 26 % on
  `t05_stalls`, for 0.7 % more area and the same power at the 25 ns clock. Its effective period is 3.8 % longer, so on
  `tests/ref` the time saved is about 1 %.
- **Against the submitted base it is slower.** The submitted base loads the image while the array computes and needs
  fewer cycles per kernel row, which saves more than overlapping does on the first design.

**Reads past the image.** For N of 58 and more, the last tiles reach past row or column 63. Those pixels only feed PEs
whose results are discarded, but their addresses would wrap to rows 0 to 6, which the next job may be writing in the same
cycle. `rtl/overlapped/pixel_feeder.v` therefore does not start reads at row or column 64 and up, so the two SRAM ports
never read and write the same image word at once.

Signoff of `final_overlapped/`: Magic and KLayout DRC 0, LVS 0, XOR 0, antenna 0, route DRC 0; tt setup slack
+7.63 ns and hold slack +0.259 ns. Remaining warnings at tt: 870 slew, 106 capacitance. Flip-flops: `pe_array`
3,489, `rescale` 528, `pixel_feeder` 391, `controller` 196, `input_side` 94, `output_side` 90, `output_writer` 56,
`weight_feeder` 44, renamed by the resizer 35.

In the corners that are not judged, setup misses at the slow corner (worst -5.58 ns, up to 287 paths) and one hold path misses
by 0.241 ns there. The fast corner has no misses.

This netlist passes the same 15 tests in gate-level simulation.

## 9. Who did what

| Member | ID | Part |
|---|---|---|
| Mostafa Mohammed | 91240765 | Input side |
| Abdulrahman Jalal | 91240413 | Controller and compute core |
| Moslem Ahmed | 91241062 | Feeders and RAMs |
| Mariam Sameh | 91240739 | Output side |
