# Config optimization plan: base-optimized

Plan written 14 Dec, revised 16 Dec (FAQ of 16 Dec, memory and thread limits, final run), **revised 18 Dec
evening after stage 1 (section 0 supersedes the older sections where they disagree)**. Goal: better graded PPA
for base-optimized **by changing `config/config.json` only** (no RTL change), with the flow staying clean and
every rule kept.

Files for running it are in `~/opt-base-optimized/opt/` (section 6). Stage 1 ran on 18 Dec (17 screening runs,
2 finish runs); results in `opt/results.md` and on the dashboard (http://localhost:8766).

## 0. Status on 18 Dec, 23:00, and the plan for 19-20 Dec

### 0.1 Stage 1 results (screened to step 56; all GLS 15/15 PASS, 15,762 cycles, unless marked)

| Config | P (ns) | WS nom_tt | eff (ns) | Time (ms) | Area (mm²) | Power (mW) | Energy (µJ) | T·A·E vs base | Status |
|---|---|---|---|---|---|---|---|---|---|
| baseline | 25 | 8.049 | 16.951 | 0.2672 | 1.2674 | 20.575 | 5.497 | — | issue #1 run |
| **p14_5** | 14.5 | 2.996 | 11.504 | 0.1813 | 1.2751 | 35.459 | 6.430 | **−20.1 %** | **chosen P; banking (resume to 76) in progress** |
| p13 | 13 | 2.107 | 10.893 | 0.1717 | 1.2790 | 39.544 | 6.790 | −19.9 % | gates ok (worst tt WS 1.61); finish (resume to 76) in progress beside p14_5 |
| p16 | 16 | 3.585 | 12.415 | 0.1957 | 1.2689 | 32.128 | 6.287 | −16.1 % | gates ok |
| p17 | 17 | 4.016 | 12.984 | 0.2047 | 1.2676 | 30.249 | 6.191 | −13.7 % | gates ok |
| p12 | 12 | 1.109 | 10.891 | 0.1717 | 1.2760 | 42.855 | 7.356 | −13.5 % | gates ok, hold WS only 0.154 |
| p18 | 18 | 4.588 | 13.412 | 0.2114 | 1.2672 | 28.568 | 6.039 | −13.1 % | gates ok |
| p19_25 | 19.25 | 5.183 | 14.067 | 0.2217 | 1.2669 | 26.711 | 5.922 | −10.6 % | **signoff PASS (current fallback)** |
| p20, p19_5, p21_5, p23 | 20–23 | | | | | | | −10.1 … −4.1 % | gates ok |
| p10 | 10 | −0.844 | 10.844 | 0.1709 | 1.2746 | 51.409 | 8.787 | +2.8 % | **rejected**: tt setup violations |
| p8 | 8 | −2.921 | 10.921 | 0.1721 | 1.2709 | 64.285 | 11.066 | +30 % | **rejected**: tt setup and hold violations |

Not run: p15, p14 (stopped, replaced by the halving search), p11, p9 (cannot beat p13/p14_5). `p13_k1` (K1 at
P 13) is paused at step 45 and can be resumed.

### 0.2 What stage 1 showed

1. **eff(P) has two regimes.** Down to P ≈ 13: eff ≈ P/2 + 4.4 ns (the SRAM falling-edge → register path), as the
   model said. Below 13 there is a **floor at ≈ 10.85 ns**: a full-cycle register → register path
   (`u_array.row[6].col[0].u_pe.mac_q` → … , same path at P 13, 10 and 8). The plan's assumed 14.1 ns
   register floor did not exist: the resizer shortens those paths when the clock tightens.
2. **Power is exactly ∝ 1/P** in every run, and area hardly moves (1.267 → 1.279 mm²). So T·A·E ≈ eff²/P: it
   improves while eff follows P/2, and is flat on the plateau P ≈ 13–14.5 ns. Below the floor, every ns of P
   only adds ~8 % power: p12 −13.5 %, p10 +2.8 %, p8 +30 %.
3. **The floor and the SRAM path are mostly buffer delay, not logic.** On p13's floor path, 10 of its 24 cells
   are `sky130_fd_sc_hd__clkdlybuf4s25_1` (a slow clock-delay cell) for **6.35 of 10.30 ns**; the real logic
   (inv, and2, a22o, a21o) is ≈ 1.3 ns. Traced step by step: these cells are inserted by the **fanout/slew/cap
   repair after placement (step 32, `RepairDesignPostGPL`)**, which uses `clkdlybuf4s25_1` as its buffer
   (log: "Inserted 7909 buffers in 1411 nets"; 1,147 fanout, 659 slew, 175 cap violations). It is **not** the
   hold repair (that one inserts `dlygate4sd3_1`, 3,329 cells). The PDK's `drc_exclude.cells` bans
   `clkdlybuf4s15_1` and `clkdlybuf4s18_1` but not `clkdlybuf4s25_*`. p13's netlist has 3,746
   `clkdlybuf4s25_1`, 295 `dlymetal6s*` and 28 `clkdlybuf4s15_2` placed by the repair.
   At the chosen P 14.5 the worst path (SRAM `u_img.u_bank1` falling edge → register) also carries one
   `clkdlybuf4s25_1` (0.56 ns), one `dlymetal6s2s_1` (0.45 ns) and one hold cell `dlygate4sd3_1` (0.57 ns).
   The same 4,955 `clkdlybuf4s25_1` are in the baseline run: every run so far has carried them.
   Also on that path, not yet a knob: the SRAM clock passes three CTS cells `delaybuf_0/1/2_clk` (clkbuf_16,
   0.77 ns together) before `clk0`, so the SRAM launches later than the register tree. Look at it only if the
   SRAM path is still the limit after K13/K1.
4. **Timing repair after global routing (step 43) recovers ≈ 3 ns**: p13 went from WS −0.07 ns after CTS to
   +2.79 ns after it. **Never judge a run on its slack before step 56.**
5. **Resume works** (p19_25: LibreLane loaded the step-56 state, ran 57–76, `netlist_same_as_gls=yes`), and
   all metrics at step 56 equal `final/metrics.json` (checked on the baseline, 294 metrics, and p19_25, 298).
6. **Run times:** a screen takes 45–55 min at P ≥ 16 and **79–85 min at P ≤ 14.5** (2 in parallel); GLS 35–37 min
   (the team suite and ref test are long); a finish run ≈ 55 min.
7. **Memory:** 3 screens at once drove free RAM to **52 MB** (batch 1, no OOM). 2 screens, staggered, stayed
   above 3.6 GB.

### 0.3 Decisions in force

- **P = 14.5 ns is the base for stage 2** (ties p13 within noise, with twice the tt slack margin, lower power and
  area, fewer slew warnings). It is being banked (resume to step 76); if it passes, it replaces p19_25 as the
  fallback.
- No further clock-only runs: below 13 ns the floor makes them worse (0.2.2). The clock is re-checked only after
  a knob moves the floor or the SRAM path.
- Rules from 18 Dec (the number of flows is now set by 0.5): at most **2 screening flows**, staggered (a new one starts only when the other is past the
  heavy steps 45 and 53–56); a finish run has at most 1 screening run beside it; **never stop a screen on an
  intermediate slack**, only a LibreLane failure or the step-56 result decides.
- Still open: **K2 needs the team's agreement**; K12 (macro moves) is not run unattended.

### 0.4 Stage 2, 19-20 Dec: knobs ranked by expected gain (re-ranked 19 Dec from the p14_5 run)

What the p14_5 run shows (max_ff power, step-56 area):

- **Power: clock tree 41.7 %, flip-flops 35.4 %, SRAMs 22.5 %, combinational 0.4 %.** Energy is a full factor of
  T·A·E, so a 10 % smaller clock-tree power is ≈ −4 % T·A·E. The tree has 523 `clkbuf_8` (and 67 `clkbuf_16`), and
  CTS clusters 3,943 flops into 499 groups (about 8 flops per buffer): it looks oversized.
- **Area: 1.275 mm²** = macros 0.572 + logic 0.431 + **repair buffers 0.109 (8.5 %)** + flops 0.085 + taps 0.058 +
  the rest. The repair buffers are mainly 3,667 `clkdlybuf4s25_1` (K13) and 3,457 `dlygate4sd3_1` (hold: K1).
- **Time counts squared** (T·A·E ∝ eff² / P × area): whatever lowers eff, or lets P go lower, comes first.

| Order | Configs | Acts on | Expected T·A·E (estimate) |
|---|---|---|---|
| **1** | **K13** on P 14.5 and P 13 | SRAM path, floor path, repair-buffer area | −8 to −12 % |
| **2** | **Clock search again on K13**, by halving (first P 10 if p13_k13 shows the floor moved, then between) | eff² / P: the best P falls with the floor | −5 to −15 % if the floor moves; skipped if not |
| **3** | **Clock tree:** K5a (no `clkbuf_8`), K4 (bigger clusters, 30 / 60 µm), then both together or K5b (buffer every 100 µm) | 42 % of the power | −2 to −6 % |
| **4** | K1 (hold margins 0.05 / 0.05), K3 (timing-driven placement) | hold cells on the SRAM path and their area; SRAM wires | −1 to −4 % each |
| **5** | K8a (`SYNTH_STRATEGY` AREA 2), K8b (DELAY 1) | logic area (0.431 mm²) or path delay | ±2 % |
| **6** | K7 (density 45 %) | clock and SRAM wire length | −1 to −4 %, congestion risk |
| **7** | K9, K10, K6, K11 | small or indirect effects | about ±1 % |

**Result and change, 19 Dec 10:50.** `p14_5_k13`: T·A·E **−19.6 %** (p14_5: −20.1 %): area −2 %, eff 11.665, slew
warnings 4,709. The worst path (SRAM `u_bank1` → register) has five `clkbuf_2` repeaters (1.4 ns), two `buf_1`
(0.75 ns) and one hold cell (0.57 ns). **K1** targets the hold cell and **K3** the long wires, so they go next. The
timing repair works on all corners and is already stuck on the ungraded slow one (setup −2.7 ns at nom_ss, 841
endpoints, "unable to repair all"), so **K14** (`PL_/GRT_RESIZER_SETUP_SLACK_MARGIN` 4.5 instead of 0.05 / 0.025)
is only one late test; watch hold, since a large margin can block hold fixes.

**Result, 19 Dec 11:05.** `p13_k13`: T·A·E **−20.3 %**, eff 10.99. K13 moved the register → register limit from 10.89
to ≈ 9.3 ns, as intended; now the SRAM path (≈ P/2 + 4.5 ns) is the only limit down to P ≈ 9.5, and it ends in a hold
cell (0.57 ns). Model: P 10 with K13 gives ≈ −22 to −23 %, and with K1 removing that cell up to ≈ −31 %. Next
clock point: `p10_k13_k1`.

**Results, 19 Dec 12:40** (P 14.5, on K13): **K1 −26.0 %** (hold cells 3,457 → 1,873, area 1.232, eff 11.28, tt hold
+0.23 ns); K5a −21.4 % (from clock skew, no power saved); K3 −20.5 % (register limit 8.3 ns, slew warnings 4,709 → 67,
area +3.7 %); K4 −13.1 %, rejected (clock power +23 %), K5b dropped. Next: `p10_k13_k1` (running), `p10_k13_k1_k3`,
`p14_5_k13_k1b` (hold margins 0 / 0), then K5a on the best.

**Result, 19 Dec 13:09.** `p10_k13_k1` rejected: setup WS −0.22 ns at max_tt (nom_tt +0.09). Limits at P 10: output
`in_ready` 9.91 ns (≈ 0.2 P + 7.9), register 9.3, SRAM 8.92 (≈ P/2 + 4.0). The SRAM and output lines cross near **P 12**
(model ≈ −29 to −30 %). With K3 the output line is ≈ 1 ns lower, so P 11 may work but costs area. Next: `p12_k13_k1`,
`p11_k13_k1_k3`; K6 (no output-port buffers) now targets the limiting path.

**Results, 19 Dec 16:00.** `p12_k13_k1_k6` **−30.5 %, best so far** (K6 took `in_ready` from 10.28 to 9.56 ns; eff 9.94,
SRAM path). K1b (hold margins 0 / 0) at P 14.5: −27.8 %, GLS PASS, 237 hold cells, tt hold +0.16 ns, but 13 small hold misses
(≤ 0.013 ns) at the ungraded ff corner: try GRT margin 0.02 on the winner. K7 45 %: power −3.5 %, routing clean. Rejected: K8a
(−16.6 %), `p12_k13_k1` (antenna, −25.6 %), `p11_k13_k1_k3` (−25.8 %, K3 area +8 %). Next: `p12_k13_k1b_k6_k7a` and
`p11_k13_k1b_k6_k7a` (model: P 10.5-12 is flat with K6). Signoff (`opt/run_fin.sh <name> s3`) goes to the winner.

**Results, 19 Dec 18:45.** **`p12_k13_k1b_k6_k7c` −34.8 %, best** (K13 + K1b + K6 + density 65 % at P 12: T 0.1576 ms, A 1.2127 mm²,
P 40.25 mW, E 6.346 µJ). P 12 is the best clock (11 ns and 13 ns: −28.9 %). Same combination at 45 %: −29.4 %, so layouts scatter
by several %. Rejected: K5a at P 12 (−26.0 %), K8b (−24.1 %, area +13 %). Running or next: densities 75 and 85 % (`_k7d`, `_k7e`),
55 and 35 %, and **K13b** (also excludes `buf_1`, `clkbuf_1`, `clkbuf_2`: the SRAM path has about 2.6 ns in 8-10 weak repeaters).

**Results, 19 Dec 21:20, and the plan for 20 Dec.** Density at P 12: 65 % −34.8 % (signoff PASS, on the new `main`), **75 % (`_k7d`) −36.1 %, best**,
85 % −30.1 % (rejected). All other runs were stopped for the night at the user's request. On 20 Dec, in this order:
1. If `p12_k13_k1b_k6_k7d` passed GLS: signoff (`opt/run_fin.sh p12_k13_k1b_k6_k7d s3`), then it replaces the 65 % config on `main`
   (`config.json`, `final/`, numbers in `design.md`, `T01.zip`) after the same checks.
2. Beside it, through `opt/run_one.sh s2X <name>` (or resume the two stopped ones: k7f from step 35, k1c from step 37, `opt/resume.sh`, which is not gated): `p12_k13_k1b_k6_k7f` (70 %), `p12_k13_k1c_k6_k7d`
   (75 %, GRT hold margin 0.05, to clear the fast-corner hold misses), `p11_5_k13_k1b_k6_k7d` (11.5 ns).
3. Search ends about 16:00; the submission is due at 23:59.

**Final results, 20 Dec 15:10. The search is finished.** **`p11_5_k13_k1b_k6_k7d` −37.0 %: 11.5 ns, 75 % density, best** (T 0.1520 ms, A 1.2205 mm²,
P 41.58 mW, E 6.320 µJ; GLS 15/15, signoff PASS). At 12 ns: 75 % −36.1 % (signoff PASS), 75 % with GRT hold margin 0.05 −36.2 % (a tie; fast-corner
hold misses 10 → 1; GLS PASS), 70 % −34.1 %, 78 % −34.0 %, 72 % −32.3 %.

Each step builds on the best accepted config so far. Acceptance rule unchanged (T·A·E down by more than 1 %, every
gate check and GLS pass). If a knob passes step 2 but the clock-tree knobs change the skew, re-check P once at the
end. Not run: K2 (needs the team's agreement), K12 (macro moves).

**K13 definition**:
`EXTRA_EXCLUDED_CELLS = ["sky130_fd_sc_hd__clkdlybuf4s*", "sky130_fd_sc_hd__dlymetal6s*"]`
(LibreLane 3.0.14 variable, formerly `RSZ_DONT_USE_CELLS`: "cells to exclude from both synthesis and PnR";
added to the PDK's `drc_exclude.cells`, not replacing it). Checked in the 3.0.14 source on 18 Dec: wildcards work on
both sides (synthesis removes the cells from the liberty files through a wildcard `Filter`; every OpenROAD step
calls `set_dont_use` on the list). `make_config.py` accepts it (it is in `resolved.json`).
The hold repair keeps `dlygate4sd*`; CTS keeps its own `CTS_CLK_BUFFERS`
(`clkbuf_*`). It is not one of the FAQ's forbidden keys and does not relax any constraint. Checks to watch in
its first run: hold WS at tt (the hold repair may need more cells), the cell count and area, and that
`route__drc_errors` stays 0. If it fails, try the narrower variant `["sky130_fd_sc_hd__clkdlybuf4s25_*"]`.

**Expected effect (estimate, to be measured):** at P 14.5, removing the 0.56 + 0.45 ns delay cells from the SRAM
path would bring eff from 11.5 to ≈ 10.6–10.9 ns, i.e. T·A·E another ≈ −8 to −12 % at the same power (T·A·E
∝ eff²). The floor path could drop by 3–4 ns, which is what makes the clock re-check (batch C) worth a slot.

### 0.5 How it runs (user's decisions, 19 Dec)

**The plan runs until Sun 20 Dec, about 16:00** (the submission is due 20 Dec, 23:59); this replaces every earlier
"19 Dec, 22:00", "18:30" and "14:00" limit in this file. No timetable: a rolling queue, overnight too, all on
this machine, whatever the teammate runs.

**How many at once (user, 19 Dec): at most 2 flows in the RAM-heavy steps, at most 5 running.** Measured peaks per
flow: steps 1-44 ≈ 2-2.9 GB; **step 45 (detailed routing) ≈ 4 GB**; **step 56 (STA, 8 corners at once) about
9.6 GB** (1.2 GB per corner, measured 19 Dec); GLS ≈ 1 GB. Yesterday's 52 MB was two flows in step 45 plus one in step 56. `opt/screen.sh` now runs in
three parts (1-44, 45-54, 55-56) and asks `opt/gate.py` before it starts and before step 45: a flow that must wait
has left LibreLane and holds no RAM. Steps 55-56 use 3 threads (same result, smaller spike). The gate also keeps
the sum of the reserved peaks under 13.5 GB, so with 2 flows in the heavy steps about 2-3 others run beside them.
Start runs with `opt/run_one.sh <stage> <name>`; `opt/gate.py show` lists who runs and who waits. `finish.sh` does
not use the gate: start one only when the gate has ≈ 6 GB unreserved.

Order at the end: confirm the top 2 (finish, about 1 h) → settings into `config/config.json` → one full run
(about 2 h 20 min) → GLS (about 40 min). These take about 4 h, so knob runs stop when that is what is left before
16:00 on 20 Dec. Whenever a new best is clearly ahead, its finish run may be done early, so the fallback improves
along the way. Fallback now: **p14_5** (−20.1 %, signed off).

**More rules learned on 18 Dec:**
- A run with tt setup or hold violations at step 56 is rejected and stopped there (no GLS, no finish), as p8/p10.
- **Never kill a script that launched runs** (a sequencer or `runb`): its session closes and hangs up every child
  run (p13_k1 died at step 45 that way). Stop a run through its own process tree. A killed run resumes from the
  step it died in: move the partial step folder aside, then `--from <that step>` with the same `--run-tag` (done
  for p8 from step 37).

## 1. What is graded, and what the config can move

From the handout (Evaluation) and FAQ:

- **Time** = ref cycles × (CLOCK_PERIOD − setup worst slack at `nom_tt_025C_1v80`, the corner the handout names).
  Cycles are fixed by the RTL: 15,762.
- **Area** = stdcell area + macro area. Macro area is fixed (0.572 mm²); stdcell area is 0.695 mm².
- **Energy** = `power__total` × Time. `power__total` is the **max_ff corner** value (20.58 mW; tt is 18.14 mW).
- Each axis is marked against the best design in the class (1 within 1.25×, 0.75 within 2×, …). Because the
  class best is unknown, the plan minimizes the **product T × A × E** (equally weighted log objective,
  `J = ln T + ln A + ln E`) and reports each axis.

Baseline (issue #1 run, CLOCK_PERIOD 25 ns): T 0.267 ms, A 1.267 mm², E 5.50 µJ, T·A·E = 1.861.

Rules that do not move: FAQ timing keys stay untouched (no `PNR_SDC_FILE`/`SIGNOFF_SDC_FILE`, no change to
`IO_DELAY_CONSTRAINT`, `CLOCK_UNCERTAINTY_CONSTRAINT`, `CLOCK_TRANSITION_CONSTRAINT`,
`TIME_DERATING_CONSTRAINT`, `OUTPUT_CAP_LOAD`, `SYNTH_DRIVING_CELL`, `SYNTH_CLK_DRIVING_CELL`). Also left alone,
though not forbidden: `MAX_FANOUT_CONSTRAINT` and `MAX_TRANSITION_CONSTRAINT` (relaxing them would look like
gaming the slew/cap rules), `GRT_ALLOW_CONGESTION` (removed for issue #1). Both DRC checks stay on with no
waiver; DRC/LVS/XOR/antenna 0; 0 tt setup and hold violations; GLS must pass; paths stay relative; SRAM total
unchanged. A candidate that fails a check is dropped, never patched around.

**FAQ re-check (16 Dec).** The config rules above are unchanged. New since 13 Dec:

- Grading uses Icarus Verilog 12.0 (`/usr/bin/iverilog`); `scripts/sim.sh` now calls it by full path, so the GLS of
  every candidate uses it, also from inside a nix-shell.
- Results may leave the array from any edge, and the TA accepted the design by email. So the RTL is final for this
  plan: no row flip.
- The overlapped (bonus) version goes in the same branch as the submitted design, with its own
  `config/config_overlapped.json` and `final_overlapped/` from its own clean run. It is done **after** this plan;
  keep time for its run (about 70 min plus GLS) before 20 Dec, 23:59.

## 2. What the current run says (analysis of `config/runs/local`)

**Timing is set by a half-cycle SRAM path.** The worst tt paths start at the image SRAM macro on the
**falling** clock edge (its `.lib` launches `dout` there) and end at a flip-flop on the next rising edge.
Their delay after the falling edge is about 4.45 ns, so the effective period follows the clock period:

| Path kind (worst at tt) | Effective period vs CLOCK_PERIOD *P* | At P = 25 ns |
|---|---|---|
| SRAM falling edge → register (half cycle) | ≈ P/2 + 4.45 | **16.95** (sets Time today) |
| register → output port `in_ready` (output delay = 20 % of P) | ≈ 0.2·P + 10.9 | 15.90 |
| register → register (full cycle) | ≈ 14.1 (fixed delay) | 14.14 |
| register → SRAM | ≈ 12.9 | 12.95 |
| input port → register | small | 6.6 |

**Power is almost all clock-driven:** at max_ff, clock tree 41.7 %, flip-flops 35.4 %, SRAM macros 22.5 %,
combinational logic 0.4 %, leakage ≈ 0. All of it is computed at the SDC clock frequency, so
`power__total` ≈ K / P.

**Consequence for CLOCK_PERIOD.** With power ∝ 1/P, `Time × Energy ∝ eff(P)² / P`:

| P (ns) | eff (ns) | Time | Energy | T × E (vs P = 25) |
|---|---|---|---|---|
| 25 (now) | 16.95 | 0.267 ms | 5.50 µJ | 1.00 |
| 23 | 15.95 | −5.9 % | +2.3 % | 0.963 |
| **21.5** | **15.2** | **−10.3 %** | **+4.3 %** | **0.936** |
| 19 | 14.7 | −13.3 % | +14 % | 0.99 |
| 17 | 14.3 | −15.6 % | +24 % | 1.05 |

The model puts the best clock near **21–22 ns**. Below that, Time gains little (register-to-register paths
need ≈ 14.1 ns whatever the config) and Energy rises. The tools re-optimize under a tighter clock, so stage 1
measures it.

**Hold repair.** The resizer loads all nine STA corners, so hold is repaired at the fast corners too, and with
margins of 0.15 ns (placement) and 0.1 ns (after global routing). The run has 3,558 `dlygate4sd3` delay cells
(about 5 % of stdcell area). Only tt is graded (`HOLD_VIOLATION_CORNERS` and `TIMING_VIOLATION_CORNERS` are
already `*tt*`).

**Placement history (from config.json):** 1700 × 1300 µm failed routing on congestion; the image macros side by
side in the die centre did not finish detailed routing in 6 h. Macro and density moves are the risky knobs.

**The flow after step 56 does not change the design.** Checked on the issue #1 run:

- by step 56 (`OpenROAD.STAPostPNR`): detailed routing (45), its DRC checker (48), antenna check (47),
  disconnected pins (50), fill insertion (53), RCX (55) and the signoff STA (56);
- `final/nl/conv_accel.nl.v` (what GLS simulates; zero delay, no SDF) is byte-identical to the netlist of step
  53; netlist, odb/def and spef are the same in the state before step 56 and after step 76;
- steps 72–75 (setup/hold/slew/cap checkers) only read step 56's numbers.

So **PPA, timing and the GLS result are final at step 56.** What only the rest of the flow can show: XOR (62),
Magic and KLayout DRC (64–67), overlap (69), LVS (70–71). A full run takes 70 min; step 56 is reached at 25 min.

## 3. Knobs

All names checked in the run's `resolved.json` (LibreLane 3.0.14). Risk = chance of a late DRC/LVS/route
failure.

| # | Knob | Now | Try | Expected effect | Risk |
|---|---|---|---|---|---|
| P | `CLOCK_PERIOD` | 25 | 23, 21.5, 20, then ±0.75 | Time −10 %, Energy +4 % (section 2) | low |
| K1 | `PL_/GRT_RESIZER_HOLD_SLACK_MARGIN` | 0.15 / 0.1 | 0.05 / 0.05 | fewer hold delay cells: stdcell −2 to −4 % | low |
| K2 | `RSZ_CORNERS` | all 9 | the three tt corners | hold repaired only where graded: stdcell −3 to −6 %. **Team to confirm** this reading of "timing is judged at tt". | low (rule question) |
| K3 | `PL_TIMING_DRIVEN` | false | true | shorter SRAM → register and `in_ready` paths; lower eff | low |
| K4 | CTS: `CTS_SINK_CLUSTERING_SIZE` / `_MAX_DIAMETER` | default | 30 / 60 | fewer clock buffers: clock power (42 %) down | low |
| K5 | CTS buffers: `CTS_CLK_BUFFERS` / `CTS_DISTANCE_BETWEEN_BUFFERS` | clkbuf 8/4/2, 0 | without clkbuf_8; 100 µm | lower clock-tree power, maybe more skew | low |
| K6 | `DESIGN_REPAIR_BUFFER_INPUT_PORTS` / `_OUTPUT_PORTS` | true / true | false on outputs | `in_ready` path, fewer buffers | low |
| K7 | `PL_TARGET_DENSITY_PCT` | 35 | 45, 55 | shorter wires: clock power and delay down | **high** (congestion) |
| K8 | `SYNTH_STRATEGY` | AREA 0 | AREA 2, DELAY 1 | stdcell area vs path delay | low |
| K9 | Synthesis: `SYNTH_ABC_BUFFERING`, `SYNTH_SIZING` | false, false | true | path delay | low |
| K10 | Setup repair: `PL_/GRT_RESIZER_SETUP_SLACK_MARGIN`, `*_SETUP_MAX_BUFFER_PCT`, `RUN_POST_CTS_RESIZER_TIMING` | 0.05/0.025, 50, true | smaller / off | fewer setup buffers when slack is ample | low |
| K11 | `DESIGN_REPAIR_MAX_SLEW_PCT` / `_MAX_CAP_PCT` | 20 | 30 | fewer max slew/cap warnings (FAQ); small area cost | low |
| K12 | Macro locations (`MACROS.instances`) | corners | image macros moved 150–300 µm toward the logic | shorter SRAM paths: the biggest lever after P | **high** (6 h failed route before) |
| **K13** (18 Dec) | `EXTRA_EXCLUDED_CELLS` | none (PDK list only) | `["sky130_fd_sc_hd__clkdlybuf4s*", "sky130_fd_sc_hd__dlymetal6s*"]` | the design repair stops using slow delay cells as buffers: shorter SRAM and floor paths (section 0.2.3) | low (watch hold at tt) |

K12 is run last and only if time is left; never the centre placement that already failed. **Order for 19-20 Dec:
section 0.4.**

## 4. Predicted result

| Axis | Realistic | Best case | From |
|---|---|---|---|
| Time | −10 % (0.240 ms) | −13 to −14 % (≈ 0.229 ms) | P ≈ 21.5, then K3/K12 |
| Area | −2 to −3 % | −4 % | K1/K2 (macro area 0.572 mm² is fixed) |
| Energy | +2 to +4 % | ≈ 0 % | faster clock, partly paid back by K4/K5/K1 |
| **T·A·E** | **−8 to −10 %** | **−15 %** | |

Hard floor: register-to-register paths ≈ 14.1 ns → Time cannot go below ≈ 0.225 ms without RTL changes. Marks
are banded against the class best, so a 10 % gain changes a mark only if it crosses a band edge.

## 5. Method: staged coordinate search with a fast screening run

Each evaluation costs 25 min (screening) to 70 min (full), so the budget is about 15–30 evaluations. Few knobs
matter and their effects are mostly monotone or single-peaked, and the flow is deterministic. So: a
model-guided 1-D search on CLOCK_PERIOD, then greedy coordinate descent on the knobs, in parallel batches of
3. (Bayesian optimization would need 30+ evaluations to beat it.)

### Screening run (every candidate)

1. LibreLane `--run-tag opt-<name> --to OpenROAD.STAPostPNR`: post-route PPA in about 25 min.
2. **Gate checks at step 56** (from its `state_out.json`): tt setup and hold violations 0, tt setup WS ≥ 0.10 ns,
   `route__drc_errors` 0, `antenna__violating__nets` 0, `design__disconnected_pin__count` 0. A candidate that
   fails one is rejected.
3. **GLS on the step-56 netlist** (public + team + ref tests, kit testbench): about 10–15 min (public + ref took
   9.5 min on the baseline netlist), and the result is the final one (section 2). The ref test also re-measures
   the cycle count. A screening run is therefore about 40 min in all.
4. Collected into one table: P, eff, T, A, E, J, gate checks, GLS, slew/cap counts.

**Acceptance rule:** a change is kept if it lowers `J` by more than 1 % (the flow moves results by about ±1 %
chaotically) and passes every gate check. Ties are broken by fewer max slew/cap violations.

### Confirmation (resume, do not rerun)

A candidate is confirmed by **resuming its own screening run** from step 57 (`--run-tag opt-<name> --from
OpenROAD.IRDropReport`, no `--overwrite`: LibreLane starts from the run's latest `state_out.json`). The confirmed
run is then the very run that was screened, with the same netlist. Check on the first resume that the step-53
netlist md5 is unchanged; if resuming ever fails, rerun in full and compare the netlist md5.

### Stage 1 — CLOCK_PERIOD

- Batch 1: P = 23, 21.5, 20. Batch 2 around the best: ±0.75 ns.
- Check the model: `power__total` ≈ 25/P scaling; eff along the table. If eff drops more than predicted, extend
  lower (19, 18).
- **Bank it:** as soon as P is chosen, confirm the clock-only config (resume to the end + full checks) while
  stage 2 starts (at most one screening run beside it, see memory in section 6). This is the fallback (section 5,
  fallback).

### Stage 2 — knobs at the chosen P (greedy)

**Superseded on 18 Dec by section 0.4** (K13 first, batches of 2, P 14.5 as the base). Original order, kept for
reference: K1, K3, K4 → K5, K6, K8 → K9, K10, K11 → K2 (once the team agrees) → K7 (45, then 55) → K12 (only
with time left). Each batch starts from the best accepted config so far. After stage 2, re-check P once: the
knobs move the path delays.

### Stage 3 — confirm and adopt

1. Resume the **top 2–3** candidates to the end, at most **2 at a time** (memory, section 6), not only the winner. All checks: Magic and
   KLayout DRC 0, LVS, XOR, overlap, antenna 0, 0 tt violations; GLS already done at step 56; `final/` per the FAQ.
2. The best one that passes everything is adopted: its overrides go into `config/config.json` by hand, with a
   comment per change.
3. **One full run from the committed `config/config.json`**, start to end without a resume (about 70 min). Its netlist
   md5 must equal the candidate's; then GLS on `final/nl`. The submitted `final/` comes from this run, because the
   FAQ wants every file of `final/` to come from the submitted run. Shape it with `~/trim_final.sh`.
4. PPA table against the baseline; update `docs/design.md` (decisions with numbers, PPA, slew/cap list) and
   `docs/comparison.md`.
5. The team agrees; then the agreed `final/` goes onto `main` (not before).

### Fallback: if every confirmed candidate fails

- **The worst case is the current config**, which passes everything. Nothing is adopted before it passes.
- The banked clock-only config keeps most of the gain (P is about −10 % of Time).
- **Read the failure.** Each candidate is the banked config plus a known list of knobs, so the failure points at
  one:

| Fails in | Usual cause | Response |
|---|---|---|
| Magic/KLayout DRC near the macros | K12 macro moves, K7 density | put the macros back / density one step down |
| DRC in crowded areas, failed detailed route | K7 density | lower density, or default 35 |
| Antenna | longer wires after placement changes | back off that knob; diode settings only as a last resort |
| LVS / overlap | rare from config; fill or diodes | revert the last placement or antenna change |
| tt setup/hold | caught at step 56, never a late surprise | — |

- Rerun with the guilty knob reverted or softened, keeping the safe knobs (P, hold margins, CTS).
- **Stop rule:** after two rounds of backing off that still fail, adopt the last config that passed, keeping a
  day before the 19–20 Dec submission for the design document and the team's decision.

## 6. Running it on this PC (prepared in `~/opt-base-optimized/opt/`)

- Clone `~/opt-base-optimized` (branch `opt` at cacfbbf: the pushed head 6bedbb7 plus two unpushed
  commits that change only `docs/design.md` and `scripts/sim.sh`; pushing from it is blocked by a hook).
  Candidate configs are `config/opt-<name>.json` = the original plus overrides, next to the original so `dir::`
  paths resolve.
- Scripts (none started yet):
  - `make_config.py <name> [--from <config>] KEY=JSON ...` → `config/opt-<name>.json`
  - `screen.sh <name> [jobs]` → flow to step 56, then `gls.sh`; log in `~/flow-logs/opt/`
  - `batch.sh <name> <name> <name>` → up to 3 screens in parallel, 8 threads each, then `collect.py`
  - `gls.sh <name>` → GLS of the step-56 netlist in its own folder (parallel-safe)
  - `finish.sh <name>` → resume from step 57 to the end, netlist md5 check, full check summary
  - `collect.py` → `opt/results.csv` and `opt/results.md` (baseline row from the issue #1 run)
  - `prune.sh <name>` → keep the metrics, delete a losing run's folder (≈ 6.6 GB each)
  - `candidates.sh` → the stage-1 and stage-2 configs (stage 2 takes the chosen base config and P)
- **Memory** (peaks per step of the issue #1 run; WSL has 15 GB plus 4 GB swap): up to step 56 a run peaks at
  4 to 5 GB (detailed routing); steps 57–71 peak at 6 GB (step 60) and 5 GB (KLayout DRC, step 65). So:
  - ~~up to 3 screening runs at once~~ **at most 2, staggered** (18 Dec: 3 at once fell to 52 MB free);
  - at most **2 `finish.sh`** at once, and at most 1 screening run beside one `finish.sh`.
- **Threads:** LibreLane's `-j` does not limit the router, KLayout or STA. `screen.sh` and `finish.sh` now set
  `_OPENLANE_MAX_CORES` (8 each, 24 cores in all). Low CPU priority (`nice`), no RAM caps.

**Budget:** stage 1 ≈ 2 batches (1 h) + banking (45 min, in parallel), stage 2 ≈ 5–7 batches (2.5–3.5 h), P
re-check 1 batch, confirmation ≈ 1–2 h (2 at a time), final full run ≈ 1.5 h with GLS → about **8–10 hours** of machine time, mostly
unattended.

## 7. Risks

- **Model error:** the eff(P) lines come from one run; stage 1 measures them before anything is adopted.
- **K2 (tt-only hold repair)** changes hold at the fast corners, which are not graded; confirm with the team
  (and, if in doubt, with the course staff) before adopting it. K1 gets much of the same gain without that
  question.
- **Congestion** at higher density (K7) or with moved macros (K12): a failed detailed route costs a screening
  slot (or hours); both are run last and start with the smallest step.
- **Late check failures** (DRC/LVS after step 56): handled by the parallel confirmation of 2–3 candidates and
  the fallback above.
- **K13 (18 Dec):** excluding the delay cells may make the hold repair add more `dlygate` cells (area, power) or
  leave less hold margin at tt; if hold WS at tt drops below ≈ 0.1 ns, take the narrower variant (0.4). Run
  time at P ≤ 14.5 is ≈ 80 min per screen.
