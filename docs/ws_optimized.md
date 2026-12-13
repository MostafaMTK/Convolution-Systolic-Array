# Weight-stationary optimized (`ws-optimized`)

Branch `ws-optimized`, from `weight-stationary` (af3eb29). Plan: `docs/ws_optimized_handoff.md` on `reports`
(revised 5a37392: finish the whole plan and measure it, no stop rule).

**Result.** Every step of the plan that can work is built: A1, A2, A3, A4, B2, B3, B4. B1 cannot work (section 3).
Step-by-step results are in section 1, the full flow in section 2, and the decision against base-optimized in
section 5.

The final design passes all 18 tests, both in RTL and gate-level simulation (15 existing + 3 new risk tests). It
went through one clean full LibreLane flow:

| | ws-optimized | base-optimized |
|---|---|---|
| Ref cycles K=3 / K=16 / total | 2507 / 11514 / **14,021** | 2063 / 13699 / 15,762 |
| Effective period | **15.10 ns** | 16.95 ns |
| Time | **0.2117 ms** | 0.267 ms |
| Area (stdcell + macro) | 0.635 + 0.572 = **1.208 mm²** | 0.695 + 0.572 = 1.267 mm² |
| Power | 40.60 mW | **20.58 mW** |
| Energy | 8.59 µJ | **5.50 µJ** |
| Flops | 6,046 | **3,943** |

## 1. Experiment table

Reference workload `tests/ref`: N=64 K=3, then N=64 K=16. Each row lists the tests that passed at that step
(RTL, iverilog 12).

The flop and area columns are a **Yosys proxy** (section 6). The final row is the real LibreLane flow. On the
clean weight-stationary design, the proxy gives 6,659 flops against 6,531 in the flow, and 0.376 mm² of cell
area against 0.657 mm² placed. Use the proxy for relative changes only.

| # | Change | SRAM | Ref cycles K=3 / K=16 / total | Flops (proxy) | Cell area proxy (mm²) | Tests | Kept? |
|---|---|---|---|---|---|---|---|
| 0 | weight-stationary (af3eb29) | 6 KB | 3441 / 12400 / 15841 | 6,659 (flow 6,531) | 0.3759 | 15/15 | reference (flow: 31.3 mW, 1.608 mm²) |
| A1 | full-speed output side (1 word/cycle, 2-slot skid) | 6 KB | 3411 / 12386 / 15797 | – | – | 15/15 | kept: −44 cycles |
| A2 | registered job constants, room check as a running sum | 6 KB | 3411 / 12386 / 15797 | 6,752 (A1+A2) | 0.3788 | 15/15 | kept: removes the multipliers from the in_ready / SRAM / decide paths |
| B2+B4 | no weight tag (1-bit `full`), no valid/final bits in the PEs | 6 KB | 3411 / 12386 / 15797 | 6,316 | 0.3656 | 15/15 | kept: −436 flops, 66 → 59 per PE (section 4) |
| B1 | zero-bubble segments | – | – | – | – | – | **not possible** (section 3) |
| B3 | vertical pixel reuse; every feeder read on image port 1 | 6 KB | 3411 / 12386 / 15797 | 6,038 | 0.3561 | 18/18 | kept: −278 flops, frees image port 0 for A3/A4 |
| A3+A4 | 28-row image ring in 2 × 1 KB, image loads during compute; kernel in the image macros; one output macro | **3 KB** | **2507 / 11514 / 14021** | 6,118 | 0.3563 | 18/18 | kept: −1,776 cycles, macros 0.951 → 0.572 mm² |
| flow | final combination (ecddbd2), LibreLane 3.0.14 | 3 KB | 2507 / 11514 / 14021 (GLS) | **6,046** | stdcell 0.635 | GLS 18/18 | 40.60 mW, 1.208 mm² |

A3 and A4 were built together, since A4 needs the image ports that A3 rearranges. Details:

- **Image ring:** 28 rows of 16 words, with the kernel at 224..255 of each image macro. Pixel (R, C) is in bank
  R mod 2, address (R mod 28)/2·16 + C/4.
  - A segment starts only when the rows it reads are written (`rows_done` from the input side).
  - The input side writes row R only when R < `free_row` + 28. `free_row` is the first output row of the
    oldest segment whose feeders may still read: the segment 1, 2 or 3 decisions back, depending on L, because
    a segment's feeders read for about L + 57 cycles.
- **Image port 0** is shared by image writes and kernel reads:
  - the input side takes no new word for a bank that the weight feeder reads in that cycle;
  - the weight feeder waits while a row-tail write ('pend', which cannot wait) goes into its bank.
- **Output macro:**
  - K ≤ 8: a 1024-pixel ring.
  - K > 8: a 512-pixel ring, with psums at 128 + 64b + m.
  - One write channel: psum writes first, then the oldest pending output word (2-bit age per stream). At a
    split-mode row end, 4 streams can each flush twice within 4 cycles. With a fixed priority, a second
    flush would overwrite a word that has not been written yet; oldest-first prevents this.
- **Flow config, workflow and SRAM lib fix** are taken from base-optimized, unchanged except
  `VERILOG_FILES` (`psum_feeder.v` instead of `bottom_feeder.v`): 3 macros in the corners and antenna margins
  of 20 %.

New tests (`tests/team`, from `model/gold.py`):
- `t09_ring_stalls`: K=16, K=3, K=9 and K=2 back to back, with input stalls of 40 % up to 6 cycles and output
  stalls of 30 % up to 10 cycles. The image arrives late while the array computes.
- `t10_k_boundary`: K=9..16 with Wout 5, 8, 16, 22 and 7, plus K=8 and K=5 jobs; odd and small Wout.
- `t11_k16_outstall`: K=16 and K=11, with output stalls of 60 % up to 30 cycles during the psum traffic.

## 2. Full flow (local, LibreLane 3.0.14)

The flow ran locally in the `Ubuntu-VLSI` WSL distro, at the user's request, instead of on GitHub Actions. It
used the nix LibreLane 3.0.14 and the same PDK hash as CI (8afc834…). The arguments were the same as
`flow.yml` without `--dockerized`: `--run-tag local --manual-pdk --skip KLayout.Render`. Runtime: 71 min.
Outputs are in `results/ws-optimized/`: `ppa.md`, `gls.log`, `ref_cycles.log`, `metrics.json`/`.csv`, the tt
power report, `flow_summary.md` and `drc_outside_macros.txt`.

The issue #1 rerun (11 Dec, commit 4d5d6b2: both DRC checks on, 136 min) gave the same PPA to the last digit,
with Magic and KLayout DRC at 0. `results/ws-optimized/` now holds that run, except the tt power report,
which is from the first run (same power).

| Check | Result |
|---|---|
| LVS errors | 0 |
| Antenna violating nets | 0 (647 diodes inserted) |
| Route DRC | 0 (7 detailed-route iterations) |
| KLayout DRC | 0 |
| Magic DRC | **0** in the issue #1 run (macros checked through the PDK abstract views). The first run here had 8,319,444, of which 7,143,224 in the drc report were inside the SRAM macros and 0 outside |
| tt setup / hold violations | 0 / 0 |
| tt setup WS / hold WS | **+9.90 ns** / +0.35 ns |
| ss corner setup WS | −2.27 ns (not graded: timing is judged at tt only, and the SRAM libs are tt-only) |
| Max slew / cap violations at tt | 758 / 84 (all corners: 16,171 / 117) |
| GLS public + team + ref | 18/18 PASS, same cycle counts as RTL (again with the kit's 1 Dec testbench) |

Flow problems handled:
- The first local attempt stopped at once ("The PDK sky130A was not found"): `--pdk-root` pointed at
  `~/.ciel`, but locally the PDK is under `~/.ciel/ciel/sky130/versions/<hash>/`. The path was fixed and the
  flow rerun from the start.
- Magic logs many "Error while reading cell" lines during DRC. They come from reading the SRAM GDS and do not
  affect the result: KLayout DRC is 0 and nothing is reported outside the macros.

### Why the power is 40.6 mW

`power__total` is the max_ff corner value, the same key used for every branch:
- max_ff: 40.60 mW
- nom_tt: 35.06 mW (internal 24.5, switching 10.5)
- nom_ss: 28.95 mW

The tt split is:
- sequential: 11.6 mW
- combinational: 9.7 mW
- clock: 9.1 mW
- macros: 4.6 mW

The main cause is **hold buffering**. The final netlist has **4,826 `dlygate4sd3_1` hold delay cells**, plus
other timing-repair buffers (8,740 timing-repair cells in all, 0.086 mm²). Almost every hold delay cell sits on
a plain register-to-register shift, the basic move of a weight-stationary snake:

| Source of the hold-fixed path | delay cells |
|---|---|
| weight path: `w_sh → w_act` copy (512), token shift `wt_q` (504), `wv_q` / `full` (125) | 1,141 |
| psum snake `p_q` (short LSB paths through the adder) | 519 |
| swap bit `sw_q` | 116 |
| pixel feeders and vertical-reuse words (`nxt_b`, `cur_a`, `ch_word`, `pixel`, …) | ≈ 700 |
| output packer / skid words | ≈ 310 |
| unnamed internal nets | 1,211 |

LibreLane repairs hold at every corner, including ff. `HOLD_VIOLATION_CORNERS` = tt only changes the final
check, not the repair. Power analysis is vectorless, so a delay cell on the weight path (which changes once per
chunk) is charged like a cell on a data path. Output-stationary base-optimized has far fewer bare shifts, so it
pays much less of this.

The flow config must stay the same as base-optimized (handoff section 5), so it was not changed. A test of
hold repair at tt only would have to be run on **both** designs (section 5).

## 3. Why B1 (zero-bubble segments) cannot work

The handoff expected K=16 segments of 98 cycles instead of 112, by starting the next segment's pixel fill
while the current segment's tail is still in the array. But the bubble is set by the pixel input bandwidth,
not by the schedule:

- With W1 (pixels against psums), output column m of a stream meets pixel columns m..m+7 of its image row.
  So each stream needs Wout + 7 pixels per row and segment, entering at one pixel every 2 cycles. Pixel
  column c enters the row's edge PE at 2c − 7, relative to the stream's first psum.
- Streams A and B alternate cycle by cycle, so **the edge PE of every row takes a pixel in every cycle** of
  the segment's 2(Wout + 7) cycles (pixel_feeder.v: lanes at tc = 1 + b + 2l).
- If the next segment started 2·Wout cycles after this one, its first 14 pixels (columns 0..6 of both
  streams) and this segment's last 14 (columns Wout..Wout+6) would have to enter the same edge PE in the
  same 14 cycles. That is 28 pixels in 14 cycles into a register that takes one per cycle.
- The tail pixels cannot be dropped either: column Wout+d is still needed at positions p = d+1..7 of the row
  (by output columns Wout+d−p of the current segment), and the head pixels must cross the whole row to
  reach positions 0..d.

So L = 2(Wout + 7) is the floor for this mapping. For the reference K=16 (Wout = 49), L = 112 already: B1 gains
nothing on the reference workload. It could only help where the rounding of L to a multiple of 8, or the
88-cycle minimum for K > 8, is the binding limit (small Wout), which the reference does not exercise.

Concatenating rows, running chunks in reverse order, or merging chunks 0 and 1 (same image rows, 8 columns
apart) were checked too: each still needs Wout + 7 distinct pixel entries per row and stream, or puts two
chunks' psums in the same PE in the same cycle.

## 4. B2 as built (and why it saves less than planned)

The handoff proposed `w_sh` as a 64-stage shift chain plus a 1-bit marker, to save about 800 flops. A
forward shift chain only gives each PE a different weight if every stage stops shifting **in the same
cycle**. A stop wave that moves with the data leaves every PE holding the same weight. That needs either a
broadcast enable to all 64 PEs, which breaks the neighbours-only rule, or a stop wave moving against the data.
The second only works with tokens 2 cycles apart, so 128 cycles per chunk, longer than the 112-cycle K=16
segment.

Built instead:
- Tokens still travel the snake (weight 8 b + valid 1 b per hop).
- A PE keeps the **first** token that reaches it while its 1-bit `full` is 0, and passes later tokens on.
  The 64 tokens leave the weight feeder in snake order, so PE s keeps token s.
- The swap wave clears `full`. The next chunk's tokens always travel behind the swap, at least 3 cycles
  later, so a PE is never refilled before its swap.
- The load timing is identical to the tag version: token s still reaches PE s at t + 2s. So the controller's
  load-before-swap checks (88-cycle minimum, split-mode 40-cycle quiet) are unchanged.
- After a K > 8 job's last segment, no spare chunk is loaded (`wl_start` needs `seg_left`). Every PE
  therefore ends a job with `full` = 0, ready for the next job's first chunk.

Saving: 6-bit tag − 1-bit full = 5 flops per PE, 320 in the array.

B4: the swap bit already leaves position 63 one slot ahead of every segment's slot 0. The output writer keeps
its own segment order (row pair, chunk) and slot counter (≈ 20 flops), and derives valid (column < Wout, row
< Wout, per exit) and final (K ≤ 8 or chunk 3) from them. This saves 2 flops per PE, 128 in the array.

Per PE: x 8, psum 24, swap 1, token 8 + valid 1, full 1, w_act 8, w_sh 8 = **59 flops** (was 66). The
handoff's plan reached about 50 only with the shift-chain B2.

B3: stream B of array row i is image row R_A + 1, which is stream A of row i+1, and row i+1 runs 8 cycles
later.
- Feeder i holds that word in `cur_b` from its tc = 8w+10 to 8w+18. Feeder i+1 needs it at feeder i's tc
  8w+17, so it simply takes `cur_b` over: no read, no extra register.
- Only the head of a chain reads stream A: feeder 0, and feeder 4 in split mode.
- Image reads fall from 16 to 8 or 10 per 8 cycles, all on port 1: rows R and R+1 are in different banks, and
  each feeder owns one phase.

## 5. Decision: ws-optimized against base-optimized

See `docs/comparison.md` for all five designs.

| | ws-optimized | base-optimized | ratio ws/base |
|---|---|---|---|
| Time (ms) | **0.2117** | 0.267 | 0.79 |
| Area (mm²) | **1.208** | 1.267 | 0.95 |
| Power (mW) | 40.60 | **20.58** | 1.97 |
| Energy (µJ) | 8.59 | **5.50** | 1.56 |
| Time × Area × Energy (ms·mm²·µJ) | 2.197 | **1.861** | 1.18 |
| Marks vs the better of the two (T / A / E) | 1 / 1 / 0.75 | 0.75 ¹ / 1 / 1 | |
| PPA (1 + marks) | 3.75 | 3.75 | |

¹ base-optimized's time is 1.261× ws-optimized's, just past the 1.25× edge.

Risk notes:
- **Flow cleanliness.** Both are clean at signoff: Magic and KLayout DRC 0 (issue #1), LVS 0, antenna 0, route
  DRC 0, and 0 tt setup/hold violations. Both issue #1 runs were local, with the same LibreLane version and
  PDK hash as CI. ws-optimized has 758 max-slew violations at tt; these do not count in the grade.
- **Timing margin.** ws-optimized has more tt setup slack (+9.90 against +8.05 ns), and a tt hold WS of +0.35 ns.
- **Test coverage.** ws-optimized passes 18/18 in RTL and GLS. base-optimized passes the 15 tests its flow was
  checked on, and its RTL also passes the 3 new tests (run here on origin/base-optimized 530f50f).
- **Hidden tests with small images and K > 8.** ws-optimized is much slower than base-optimized there. Every
  K > 8 segment lasts at least 88 cycles and a row pair needs 4 of them, while base-optimized's tiles shrink
  with the image:

  | job | ws-optimized | base-optimized |
  |---|---|---|
  | N=16 K=12 (Wout 5) | 1,187 | **272** |
  | N=23 K=16 (Wout 8) | 1,576 | **431** |
  | N=24 K=9 (Wout 16) | 2,963 | **612** |
  | N=31 K=10 (Wout 22) | 4,044 | **1,354** |
  | N=33 K=9 (Wout 25, stalls) | 4,914 | **2,309** |
  | N=64 K=16 (ref) | **11,514** | 13,699 |
  | N=40 K=8 | **1,569** | 2,169 |

  ws-optimized only wins on the large-kernel, large-image jobs that the reference workload uses.
- **Complexity.** ws-optimized adds a lot: the image ring, three shared SRAM ports, a single output write
  channel with age arbitration, and a free-row history. base-optimized has been through more flow runs.
- **Margins to the 1.25× edge.** ws-optimized's energy is 1.56× base-optimized's, far past the edge.
  base-optimized's time is 1.261×, just past it. A design elsewhere in the class that is slightly faster or
  more frugal would move these marks.

**Recommendation: submit base-optimized.**
- Against each other, the two tie on PPA marks (3.75 each).
- base-optimized has an 18 % lower time × area × energy and half the power.
- Its one lost mark (time) misses the edge by 0.9 %, while ws-optimized's lost mark (energy) misses it by
  25 %. Against the best designs in the class, base-optimized is the safer bet.
- It is also the simpler, better-tested design, and it is 2–4× faster on small images with K > 8.

ws-optimized would only overtake it if its energy came within 1.25× of base-optimized's: power ≤ 32.5 mW at the
same time. The single biggest lever is the hold buffering in section 2. A team experiment with hold repair
limited to the graded tt corner, run on **both** designs so the comparison stays fair, would show whether that
is possible.

## 6. How the numbers were measured

- RTL simulation: iverilog 12 in the `Ubuntu-VLSI` WSL distro, the same compile line as `scripts/sim.sh rtl`,
  at most 6 tests in parallel, then `scripts/check.py`.
- GLS: the same compile line as `scripts/sim.sh gls` on `final/nl/conv_accel.nl.v`, at most 6 tests in
  parallel.
- Flop and area proxy (`scripts/synth_proxy.sh`, YOSYS=<path> to pick a binary):
  `read_verilog -lib <sram macros>; read_verilog <rtl/files.f>; synth -flatten -top conv_accel;
  dfflibmap -liberty <hd tt lib>; abc -liberty <hd tt lib>; stat -liberty <hd tt lib>`,
  flops = all `sky130_fd_sc_hd__df*` / `edf*` / `sdf*` cells.
- PPA: `scripts/ppa.py final/metrics.json ref_cycles.log ws-optimized`
  (Time = ref cycles × (25 ns − tt setup WS), Energy = power__total × Time).
