# Design comparison: base, pipeline, weight-stationary, base-optimized

All four designs use the same flow config: sky130A, LibreLane 3.0.14, CLOCK_PERIOD 25 ns, die 2300 × 1700 µm,
the same densities and the same GRT, hold and DRC settings. Only `VERILOG_FILES` and the `MACROS` block differ,
following each design's memories. Every number comes from each branch's `final/metrics.json` and from
gate-level simulation of the final netlist on GitHub Actions.

Reference workload (`tests/ref`): N=64 K=3, then N=64 K=16, back to back. This is the test the handout
uses for Time.

## Grading metrics (project.pdf §12)

- Time = ref cycles × (CLOCK_PERIOD − tt setup worst slack), the "effective period".
- Area = stdcell area + macro area.
- Energy = power__total × Time.

| | base | pipeline | weight-stationary | base-optimized |
|---|---|---|---|---|
| Flow run | conv-accel 46452158099 | 47983741337 | 48029821997 | 48106498827, then a local rerun with the antenna fix ⁴ |
| Cycles K=3 / K=16 | 3543 / 19956 | 3543 / 21316 ¹ | 3441 / 12400 | **2063** / 13699 |
| Ref cycles (sum) | 23,499 | 24,859 ¹ | 15,841 | **15,762** |
| Batch cycles (first accept → last done) | 23,500 | 22,347 | not logged | 15,763 |
| tt setup WS @ 25 ns | +8.27 | +8.93 | +8.21 | +8.05 |
| Effective period (ns) | 16.73 | **16.07** | 16.79 | 16.95 |
| **Time (ms)** | 0.393 | 0.400 ¹ | **0.266** | 0.267 |
| Stdcell area (mm²) | 0.693 | 0.705 | **0.657** | 0.695 |
| Macro area (mm²) | 0.951 | 0.951 | 0.951 | **0.572** |
| **Area (mm²)** | 1.643 | 1.656 | 1.608 | **1.267** |
| Power (mW) | 26.58 | 27.44 | 31.31 | **20.58** |
| **Energy (µJ)** | 10.45 | 10.96 | 8.33 | **5.50** |
| Flip-flops | 4,725 | 4,915 | 6,531 | **3,943** |
| SRAM (≤ 8 KB) | 6 KB (2×2 + 2×1) | 6 KB | 6 KB | **3 KB (3×1)** |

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

| Check | base | pipeline | weight-stationary | base-optimized |
|---|---|---|---|---|
| LVS errors | 0 | 0 | 0 | 0 |
| Antenna violating nets | 0 | 0 | 0 | 0 ⁴ |
| Route DRC | 0 | 0 | 0 | 0 |
| DRC outside the SRAM macros | 0 | 0 | 0 | 0 |
| tt setup / hold violations | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| GLS: public + team + ref | not rerun ³ | PASS | PASS | PASS |

The Magic DRC count is in the millions on every branch. It comes from inside the PDK SRAM macros, which is why
`scripts/drc_outside_macros.py` checks outside them.

³ The base numbers come from the earlier run on the conv-accel repo, before the team tests and the reference test existed.

## PPA marks (relative to the best of these four)

Each axis scores 1 within 1.25× of the best, 0.75 within 2×, 0.5 within 4×, and 0.25 beyond that.
PPA = 1 + the sum of the three axes.

| | Time ×best | Area ×best | Energy ×best | Marks T / A / E | **PPA** |
|---|---|---|---|---|---|
| base | 1.48 | 1.30 | 1.91 | 0.75 / 0.75 / 0.75 | 3.25 |
| pipeline | 1.50 | 1.31 | 2.00 | 0.75 / 0.75 / 0.75 ² | 3.25 (+ bonus) |
| weight-stationary | **1.00** | 1.27 | 1.52 | 1 / 0.75 / 0.75 | 3.50 |
| base-optimized | 1.005 | **1.00** | **1.00** | 1 / 1 / 1 | **4.00** |

² The pipeline's energy sits exactly at the 2× edge.

The real grade compares against the best design in the class, not against these four. The ratios still show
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
- The biggest single win is memory. The image is held as a 32-row ring and the kernel sits in the image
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

## Recommendation

- **Submit base-optimized** as the main design: best on area and energy, within 0.5% of the best time, and
  3 KB of SRAM, well under 8 KB. Its flow is clean after the antenna fix.
- For the **bonus**, the pipeline branch already shows overlapped jobs with a clean flow. Porting its job
  overlap (second kernel slot, per-job config copies, output job queue) onto base-optimized would combine both.
  The base-optimized image ring and its overlapped loading make the porting simpler than it was for base.
- **Possible gain:** CLOCK_PERIOD was kept at 25 ns on every branch so the comparison stays fair. All designs
  have about 8 ns of positive slack, and the grade already credits it through the effective period. Lowering
  CLOCK_PERIOD towards 17 ns would make the tools work harder on the critical path, which may shave a few
  percent off the time of the final design.
