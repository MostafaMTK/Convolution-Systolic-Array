# Design comparison: base, pipeline, weight-stationary, base-optimized, ws-optimized

All five designs use the same flow config: sky130A, LibreLane 3.0.14, CLOCK_PERIOD 25 ns, die 2300 × 1700 µm,
the same densities and the same GRT, hold and DRC settings. Only `VERILOG_FILES` and the `MACROS` block differ,
following each design's memories. Every number comes from each branch's issue #1 run
(updated 13 Dec): the same flow with both DRC checks on, run locally with LibreLane 3.0.14 and the CI PDK
hash in the Ubuntu-VLSI WSL distro, and from gate-level simulation of that run's netlist. These runs give the
same PPA, to the last digit, as the earlier runs in footnote ⁶: turning the DRC checks on does not change the
layout.

Reference workload (`tests/ref`): N=64 K=3, then N=64 K=16, back to back. This is the test the handout
uses for Time.

## Grading metrics (project.pdf §12)

- Time = ref cycles × (CLOCK_PERIOD − tt setup worst slack), the "effective period".
- Area = stdcell area + macro area.
- Energy = power__total × Time.

| | base | pipeline | weight-stationary | base-optimized | ws-optimized |
|---|---|---|---|---|---|
| Flow run (issue #1, local) ⁶ | main fe72c4c | pipeline c9f304b | weight-stationary e748ea5 | base-optimized f9157d8 ⁴ | ws-optimized 4d5d6b2 ⁵ |
| Cycles K=3 / K=16 | 3543 / 19956 | 3543 / 21316 ¹ | 3441 / 12400 | **2063** / 13699 | 2507 / **11514** |
| Ref cycles (sum) | 23,499 | 24,859 ¹ | 15,841 | 15,762 | **14,021** |
| Batch cycles (first accept → last done) | 23,500 | 22,347 | 15,842 | 15,763 | 14,022 |
| tt setup WS @ 25 ns | +8.27 | +8.93 | +8.21 | +8.05 | **+9.90** |
| Effective period (ns) | 16.73 | 16.07 | 16.79 | 16.95 | **15.10** |
| **Time (ms)** | 0.393 | 0.400 ¹ | 0.266 | 0.267 | **0.212** |
| Stdcell area (mm²) | 0.693 | 0.705 | 0.657 | 0.695 | **0.635** |
| Macro area (mm²) | 0.951 | 0.951 | 0.951 | **0.572** | **0.572** |
| **Area (mm²)** | 1.643 | 1.656 | 1.608 | 1.267 | **1.208** |
| Power (mW) | 26.58 | 27.44 | 31.31 | **20.58** | 40.60 |
| **Energy (µJ)** | 10.45 | 10.96 | 8.33 | **5.50** | 8.59 |
| Flip-flops | 4,725 | 4,915 | 6,531 | **3,943** | 6,046 |
| SRAM (≤ 8 KB) | 6 KB (2×2 + 2×1) | 6 KB | 6 KB | **3 KB (3×1)** | **3 KB (3×1)** |

⁵ ws-optimized ran locally with LibreLane 3.0.14 and the same PDK hash, the flow.yml arguments without
`--dockerized`, 71 min. GLS of its netlist passes public 6/6, team 11/11 (8 existing + 3 new risk tests) and
ref 1/1. Its 40.6 mW mostly comes from 4,826 hold delay cells on the snake's register-to-register shifts
(`docs/ws_optimized.md` on `ws-optimized`, section 2).

⁴ The GitHub run 48106498827 left 1 antenna violation (net7841, met2, ratio 1.05). The fix only raises the
antenna repair settings in config.json: margins 10 → 20 %, router repair iterations 3 → 10. The RTL is
unchanged. It was rerun locally with the same LibreLane 3.0.14 and PDK hash: antenna 0, LVS 0, route DRC 0,
KLayout DRC 0, tt setup/hold violations 0, hold WS +0.38 ns. Area and flops are identical; setup WS moved
from +8.10 to +8.05 ns. Gate-level simulation of the rerun's netlist passes public 6/6, team 8/8 and ref 1/1. The fix is commit 530f50f on base-optimized.

¹ In the pipeline design the K=16 job is accepted while the K=3 job is still running. Its per-job count,
measured from accept to done, therefore includes the overlap. Per job, the pipeline is the base design. Its gain
shows in batch cycles: 22,347 against 23,500 (−4.9%), and on t05 with stalls 7,714 against 10,404 (−26%).
Batch time is 22,347 × 16.07 ns = 0.359 ms.

### Flow cleanliness and GLS

| Check | base | pipeline | weight-stationary | base-optimized | ws-optimized |
|---|---|---|---|---|---|
| LVS errors | 0 | 0 | 0 | 0 | 0 |
| Antenna violating nets | 0 | 0 | 0 | 0 ⁴ | 0 |
| Route DRC | 0 | 0 | 0 | 0 | 0 |
| DRC outside the SRAM macros | 0 | 0 | 0 | 0 | 0 |
| tt setup / hold violations | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| Magic DRC (macros through their abstract views) | 0 | 0 | 0 | 0 | 0 |
| KLayout DRC | 0 | 0 | 0 | 0 | 0 |
| Max slew / max cap violations at tt ⁸ | 967 / 91 | 945 / 121 | 1,353 / 120 | 3,224 / 112 | 758 / 84 |
| GLS: public + team + ref ⁷ | PASS (15/15) | PASS (15/15) | PASS (15/15) | PASS (15/15) | PASS (18/18) |

Since issue #1 both DRC checks stop the flow on any violation (no waiver). Magic checks the SRAM macros through
the PDK abstract views (`MAGIC_DRC_MAGLEFS`: pins and obstructions), so every cell and wire of ours is checked
and only the vendor layout inside the macros is not; KLayout checks the full GDS. Before issue #1, Magic
reported millions of errors on every branch, all inside the SRAM macros' GDS.

⁶ Earlier runs, DRC checks off, same numbers: base conv-accel 46452158099, pipeline 47983741337,
weight-stationary 48029821997, base-optimized 48106498827 plus the local antenna rerun ⁴, ws-optimized local
ecddbd2. The base design (main) had only the conv-accel run, made before the team and reference tests existed;
its issue #1 run on 13 Dec is the first on the main branch, and its GLS passes public, team and ref.

⁷ Gate-level simulation of each issue #1 netlist (no delays, PDK macro models), re-run on 13 Dec with the
kit's 1 Dec testbench (a test stops after 1,000 interface errors). ws-optimized has 3 extra team tests.

⁸ At the tt corner, from `final/metrics.json`. The FAQ asks to list them and reduce them where possible. They
are not part of the grade (timing is judged on tt setup slack). Reducing them needs new flow runs and is still
open. All corners: base (main) 16,217 / 143, pipeline 16,057 / 177, weight-stationary 17,033 / 159, base-optimized 20,254 / 244, ws-optimized 16,171 / 117.

## PPA marks (relative to the best of these five)

Each axis scores 1 within 1.25× of the best, 0.75 within 2×, 0.5 within 4×, and 0.25 beyond that.
PPA = 1 + the sum of the three axes.

| | Time ×best | Area ×best | Energy ×best | Marks T / A / E | **PPA** |
|---|---|---|---|---|---|
| base | 1.86 | 1.36 | 1.90 | 0.75 / 0.75 / 0.75 | 3.25 |
| pipeline | 1.89 | 1.37 | 1.99 | 0.75 / 0.75 / 0.75 ² | 3.25 (+ bonus) |
| weight-stationary | 1.26 | 1.33 | 1.52 | 0.75 / 0.75 / 0.75 | 3.25 |
| base-optimized | 1.26 | 1.05 | **1.00** | 0.75 / 1 / 1 | **3.75** |
| ws-optimized | **1.00** | **1.00** | 1.56 | 1 / 1 / 0.75 | **3.75** |

With ws-optimized in the set it sets the best time and area. That moves weight-stationary (1.256×) and
base-optimized (1.261×) just past the 1.25× time edge. Against these five, base-optimized and ws-optimized tie
at 3.75. Time × area × energy: base-optimized 1.861, ws-optimized 2.197 ms·mm²·µJ (+18 %).

² The pipeline's energy sits exactly at the 2× edge.

The real grade compares against the best design in the class, not against these five. The ratios still show
the order: base-optimized leads on area and energy and is within 0.5% of weight-stationary on time.

## Trade-offs

**Pipeline (bonus).**
- Adds a second kernel slot, per-stage config copies and a 2-entry output job queue. Cost: about +1.7% stdcell
  area, +190 flops and +3% power.
- Gives one bonus mark plus the batch-cycle comparison, with a clean flow for the third mark.
- Per-job throughput is unchanged. Overlap saves only the load and drain time between jobs: about 5% on the
  reference batch, and much more when the stream stalls (−26% on t05).

**Weight-stationary.**
- Fastest on K=16 (12,400 cycles against 19,956): the snake keeps every PE busy on large kernels.
- K=3 gains little (3,441 against 3,543), because 2 outputs per cycle is the ceiling for small kernels.
- Costs about 1,800 more flops (shadow weights, psum pipeline) and the highest power: 31.3 mW, +18% against base.
  Energy still drops 20% because the run is 32% shorter.
- Area is about equal to base: the stdcell area is a little lower, and it keeps the same 6 KB of macros.

**Base-optimized (output-stationary).**
- The biggest single win is memory. The image is held as a 24-row ring and the kernel sits in the image
  macros, so 6 KB of SRAM in 4 macros becomes 3 KB in 3 macros. Macro area drops 40% (0.951 → 0.572 mm²).
  The ring also lets image loading overlap compute.
- Time comes from:
  - the shadow pixel register (a kernel row takes roundup4(K) cycles instead of roundup4(K+7));
  - the load/compute overlap;
  - a full-speed output side (1 word per cycle).
  Together they bring K=3 from 3,543 to 2,063 cycles (−42%) and K=16 from 19,956 to 13,699 (−31%).
- Power and flops: dropping the separate result chain (sums drain up through the accumulators) and the smaller
  memories take flops from 4,725 to 3,943 and power from 26.6 to 20.6 mW. Combined with the shorter run, that
  is −48% energy.
- Tried and reverted: a one-stage rescale, which became the critical path at 15.15 ns before place-and-route.
  Macros placed side by side in the die centre also had to be undone: detailed routing congested and the run
  hit the 6 h limit, so the macros went back to the corners as in base.
- The effective period is a little longer than base (16.95 against 16.73 ns). The time saved in cycles far
  outweighs it.

**Base-optimized experiments.** Ref cycles are for the reference workload (K=3 / K=16 / total).

| # | Idea | SRAM | Cycles | Evidence | Kept? |
|---|---|---|---|---|---|
| E1 | Full-speed output side (skid register) | 6 KB | 3451 / 19944 / 23395 | −0.4% cycles, few flops | kept |
| E2 | Registered job constants | 6 KB | same | removes the n×n → in_ready worst path | kept |
| E3 | Shadow pixel register + bottom feeder (vertical reuse) | 6 KB | 2428 / 14068 / 16496 | −30% cycles | kept |
| E4 | 32-row image ring in 2 × 1 KB, image loads during compute | 4 KB | 1852 / 13292 / 15144 | macros 0.951 → 0.763 mm², −8% cycles | kept |
| E6a | No result chain (drain through acc) | 4 KB | 2060 / 13676 / 15736 | +3.9% cycles, about −1,550 flops | kept |
| E6b | One-stage rescale | 4 KB | 2059 / 13676 / 15735 | became the critical path (15.15 ns pre-PnR) | dropped |
| E5 | 3 × 1 KB: kernel in the image macros, one row-aligned output macro, 24-row ring | 3 KB | 2063 / 13699 / 15762 | macros 0.763 → 0.572 mm², about −1.5 mW | kept |
| – | Edge-tile shortening | – | – | made moot by E3 | dropped |
| – | Operand isolation | – | – | about 0.1% of power (power__total is vectorless) | dropped |
| – | ICG clock gating in RTL | – | – | the tech cell breaks RTL simulation | dropped |
| – | Diagonal feeding | – | – | violates edge-only feeding | dropped |
| – | Booth multiplier | – | – | area gain only, not tried | – |
| – | Macros in the die centre | 3 KB | – | run 48020461497 did not finish detailed routing within 6 h | dropped |

The memory sweep went downwards: 6 KB → 4 KB → 3 KB. Each step cut macro area and power, and cycles still
fell. A **larger output buffer** (up to 8 KB) was not run. After E1 and the image-loading overlap, the output side
drains at 1 word per cycle, so on the reference workload a bigger ring could save few cycles. It would cost
0.19 mm² and about 1.5 mW for each extra 1 KB macro (+15% area). That would drop base-optimized's area mark
unless it saved more than 15% of the time.

**ws-optimized (weight-stationary, optimized).**
- Built: A1, A2, A3, A4, B2, B3 and B4 of the handoff. B1 (zero-bubble segments) cannot work, because the
  pixel input of each row is busy every cycle. Steps and numbers are in `docs/ws_optimized.md` on the `ws-optimized` branch.
- Cycles drop to 14,021 (−11 % against base-optimized): K=16 runs at 112-cycle segments with all 64 PEs used.
  K=3 stays at 2,507 because split mode tops out at 2 outputs per cycle.
- It has the same 3 KB of SRAM in 3 macros as base-optimized, and slightly less stdcell area.
- It keeps 6,046 flops (59 per PE) and needs 4,826 hold delay cells, so power is 40.6 mW, twice
  base-optimized's. Energy is 1.56× base-optimized's.

## Recommendation

- **Submit base-optimized** as the main design.
  - It ties ws-optimized on PPA marks (3.75), with an 18 % lower time × area × energy and half the power.
  - Its lost time mark misses the 1.25× edge by 0.9 %; ws-optimized's lost energy mark misses it by 25 %.
  - 3 KB of SRAM, well under 8 KB, and its flow is clean after the antenna fix.
  - Side-by-side decision and risk notes: `docs/ws_optimized.md` section 5 (`ws-optimized` branch).
- **Possible gain for both:** hold is repaired at every corner, though only tt is graded. A run with hold repair
  limited to tt, on both designs, would show how much of ws-optimized's power gap is hold buffering.
- For the **bonus**, the pipeline branch already shows overlapped jobs with a clean flow. Porting its job
  overlap (second kernel slot, per-job config copies, output job queue) onto base-optimized would combine both.
  The base-optimized image ring and its overlapped loading make the porting simpler than it was for base.
  - **Layout rule (FAQ, 15 Dec):** the overlapped version goes in the same branch as the submitted design
    (`rtl/files_overlapped.f`, `config/config_overlapped.json`, `final_overlapped/`), not in its own branch.
  - Beside base-optimized, the pipeline's batch cycles are worse (22,347 against 15,763), so as it stands it only
    shows a gain beside the old base.
- **Possible gain:** CLOCK_PERIOD was kept at 25 ns on every branch so the comparison stays fair. All designs
  have about 8 ns of positive slack, and the grade already credits it through the effective period. Lowering
  CLOCK_PERIOD towards 17 ns would make the tools work harder on the critical path, which may shave a few
  percent off the time of the final design.
