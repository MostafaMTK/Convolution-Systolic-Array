# Weight-stationary optimized (`ws-optimized`)

Branch `ws-optimized`, from `weight-stationary` (af3eb29). Plan: `docs/ws_optimized_handoff.md` on `reports`.

**Result: stopped by the handoff's stop rule after B2.** The flop count after B2 is about 6,200 (flow
equivalent). The rule's limit is about 5,500. B1 cannot remove the segment bubble (section 2), so the reference
workload would stay near 13,900 cycles, also above the rule's ~13,000. **base-optimized stays the submission.**
What was done (A1, A2, B2, B4) passes every test and is kept on this branch.

## 1. Experiment table

Reference workload `tests/ref`: N=64 K=3, then N=64 K=16. All 15 tests of `tests/public`, `tests/team` and
`tests/ref` pass at every step (RTL, iverilog 12, run locally in parallel).

Flops and area are a **Yosys proxy**: Yosys 0.62 `synth -flatten`, then `dfflibmap` + `abc` on
sky130_fd_sc_hd tt (`scripts/synth_proxy.sh`, section 5). On the clean weight-stationary design the proxy gives
6,659 flops against 6,531 in the full flow (×0.981). Its cell area is 0.376 mm² against 0.657 mm² placed
stdcell area: the proxy has no buffering, resizing, tap or fill cells. Use it for relative changes only. The
"flow eq." columns scale the proxy by those two ratios. Power is estimated as 3.4 µW per flop (clock tree
included) plus 1.9 mW per SRAM macro, as in the handoff.

| # | Change | SRAM | Ref cycles K=3 / K=16 / total | Flops (proxy / flow eq.) | Cell area proxy (mm²) | Power est. | Kept? |
|---|---|---|---|---|---|---|---|
| 0 | weight-stationary (af3eb29) | 6 KB | 3441 / 12400 / 15841 | 6,659 / 6,531 | 0.3759 | 31.3 mW (flow) | reference |
| A1 | full-speed output side (1 word/cycle, 2-slot skid) | 6 KB | 3411 / 12386 / 15797 | – | – | – | kept: −44 cycles |
| A2 | registered job constants, room check as a running sum | 6 KB | 3411 / 12386 / 15797 | 6,752 / 6,622 (A1+A2) | 0.3788 | – | kept: no multiplier on in_ready / SRAM / decide paths (expected −0.5 to −1 ns period, not measured yet) |
| B2+B4 | no weight tag (1-bit `full`), no valid/final bits in the PEs | 6 KB | 3411 / 12386 / 15797 | 6,316 / 6,195 | 0.3656 | ≈ 28.7 mW | kept: −436 flops, 66 → 59 per PE |
| B1 | zero-bubble segments | – | – | – | – | – | **not possible** (section 2) |
| B3, A3, A4 | vertical pixel reuse, image ring + overlap, 3 × 1 KB | – | projected ≈ 2,450 / 11,500 / 13,950 | projected ≈ 6,000 | – | projected ≈ 26 mW | **not done**: stop rule |

## 2. Why B1 (zero-bubble segments) cannot work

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

## 3. B2 as built (and why it saves less than planned)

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

## 4. Projection for the remaining steps (not built)

| | ws-optimized, projected with B3 + A3 + A4 | base-optimized (measured) |
|---|---|---|
| Ref cycles | ≈ 13,950 (K=3 ≈ 2,450: 16 split segments × 144 + fill; K=16 ≈ 11,500: 100 × 112 + kernel + first rows + fill) | 15,762 |
| Flops (flow) | ≈ 6,000 (B3 saves about 200 feeder flops) | 3,943 |
| Area | ≈ 0.64 + 0.572 ≈ 1.21 mm² | 1.267 |
| Power | ≈ 6,000 × 3.4 µW + 3 × 1.9 mW ≈ 26 mW | 20.6 mW |
| Time (@ ~16.3 ns) | ≈ 0.227 ms (−15 %) | 0.267 ms |
| Energy | ≈ 5.9 µJ (+7 %) | 5.50 µJ |

So with everything built, ws-optimized would win time (−15 %) and area (−4 %) but lose energy (+7 %). All
three are well within the 1.25× band of each other, so the grade would not change. That does not justify
three large RTL changes (image ring, kernel in the image macros, single output macro) and a new full flow.

## 5. How the numbers were measured

- RTL simulation: iverilog 12 in the `Ubuntu-VLSI` WSL distro, every test of a folder in parallel, then
  `scripts/check.py` (the same compile line as `scripts/sim.sh rtl`).
- Flop and area proxy (`scripts/synth_proxy.sh`, YOSYS=<path> to pick a binary):
  `read_verilog -lib <sram macros>; read_verilog <rtl/files.f>; synth -flatten -top conv_accel;
  dfflibmap -liberty <hd tt lib>; abc -liberty <hd tt lib>; stat -liberty <hd tt lib>`,
  flops = all `sky130_fd_sc_hd__df*` / `edf*` / `sdf*` cells.
- No LibreLane run was made for ws-optimized: the stop rule applied before the final combination.
