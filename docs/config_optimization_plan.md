# Config optimization plan: base-optimized

Plan written 14 Dec, to be executed later. Goal: better graded PPA for base-optimized **by changing
`config/config.json` only** (no RTL change), with the flow staying clean and every rule kept.

## 1. What is graded, and what the config can move

From the handout (Evaluation) and FAQ:

- **Time** = ref cycles × (CLOCK_PERIOD − worst tt setup slack). Cycles are fixed by the RTL: 15,762.
- **Area** = stdcell area + macro area. Macro area is fixed (0.572 mm²); stdcell area is 0.695 mm².
- **Energy** = `power__total` × Time. `power__total` is the **max_ff corner** value (20.58 mW; tt is 18.14 mW).
- Each axis is marked against the best design in the class (1 within 1.25×, 0.75 within 2×, …). Because the
  class best is unknown, the plan minimizes the **product T × A × E** (equally weighted log objective,
  `J = ln T + ln A + ln E`) and reports each axis.

Baseline (issue #1 run, CLOCK_PERIOD 25 ns): T 0.267 ms, A 1.267 mm², E 5.50 µJ, T·A·E = 1.861.

Rules that do not move: FAQ timing keys stay untouched (no `PNR_SDC_FILE`/`SIGNOFF_SDC_FILE`, no change to
`IO_DELAY_CONSTRAINT`, `CLOCK_UNCERTAINTY_CONSTRAINT`, `CLOCK_TRANSITION_CONSTRAINT`,
`TIME_DERATING_CONSTRAINT`, `OUTPUT_CAP_LOAD`, `SYNTH_DRIVING_CELL`, `SYNTH_CLK_DRIVING_CELL`); both DRC checks
stay on; DRC/LVS/XOR/antenna 0; 0 tt setup and hold violations; GLS must pass (the netlist changes with the
config); paths stay relative; SRAM total unchanged.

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

**Consequence for CLOCK_PERIOD.** With power ∝ 1/P, `Time × Energy ∝ eff(P)² / P`. Using the table:

| P (ns) | eff (ns) | Time | Energy | T × E (vs P = 25) |
|---|---|---|---|---|
| 25 (now) | 16.95 | 0.267 ms | 5.50 µJ | 1.00 |
| 23 | 15.95 | −5.9 % | +2.3 % | 0.963 |
| **21.5** | **15.2** | **−10.3 %** | **+4.3 %** | **0.936** |
| 19 | 14.7 | −13.3 % | +14 % | 0.99 |
| 17 | 14.3 | −15.6 % | +24 % | 1.05 |

So the model predicts the best clock near **21–22 ns** (about −6 % on T·A·E, −10 % on Time), where the
half-cycle path meets the `in_ready` output path. Going lower buys little time (the full-cycle paths take over
near 14 ns) and costs energy. The model ignores that the tools re-optimize under a tighter clock, so it must
be checked by runs (stage 1).

**Hold repair runs at every corner.** The resizer steps load all nine STA corners (ss, tt, ff), so hold is
also repaired at the fast corners, where the SRAM uses the tt-only `.lib` anyway. Only tt is graded
(`HOLD_VIOLATION_CORNERS` and `TIMING_VIOLATION_CORNERS` are already `*tt*`). The run has 3,558
`dlygate4sd3` delay cells: limiting repair to tt corners should remove most of them (stdcell area and some
flip-flop-side power).

**Flow time.** A full run takes 70 min, but the graded numbers come from post-route STA (step 56,
`OpenROAD.STAPostPNR`), reached after 25 min. Magic DRC (20 min) and KLayout DRC (18 min) cannot change PPA.

## 3. Method: staged coordinate search with a fast proxy run

Why this method: each evaluation costs 25 min (screening) to 95 min (full), so the budget is about 15–30
evaluations; there are few knobs that matter, their effects are mostly monotone or single-peaked, and the
flow is deterministic (same config → same result, checked on the issue #1 reruns). That suits a **model-guided
1-D search on CLOCK_PERIOD followed by greedy coordinate descent** on the other knobs, run in parallel
batches of 3. Bayesian optimization (for example Optuna TPE) would need 30+ evaluations to beat it and is
harder to explain in the design document; keep it as an optional last stage if time is left.

**Screening run** = LibreLane `--to OpenROAD.STAPostPNR` with its own `--run-tag`: post-route PPA in about
25 min. **Confirmation run** = full flow + GLS + checks + `final/` rules, only for the winner of each stage.

**Acceptance rule:** a change is kept if it lowers `J` by more than 1 % (small changes can move results by
±1 % chaotically), with 0 tt setup/hold violations and slack ≥ 0.10 ns margin. Ties are broken by fewer max
slew/cap violations (the FAQ asks to reduce them).

### Stage 1 — CLOCK_PERIOD (biggest lever)

- Batch 1 (parallel): P = 23, 21.5, 20. Batch 2 around the best: ±0.75 ns (golden-section style).
- Check the model: `power__total` should scale ≈ 25/P; eff should follow the table. If eff drops more than
  predicted (tools fix the `in_ready` path when constrained), extend the search lower (19, 18).
- Expected: P ≈ 21–22 ns, T·A·E −5 to −7 %.

### Stage 2 — knobs at the chosen P (one batch of 3 per knob, greedy)

Ordered by expected gain:

| # | Knob | Values | Expected effect |
|---|---|---|---|
| K1 | `RSZ_CORNERS` = tt corners only (hold repaired where it is graded) | default / `["nom_tt_025C_1v80","min_tt_025C_1v80","max_tt_025C_1v80"]` | fewer hold delay cells: stdcell area −3 to −6 %; must keep tt hold 0. **Team to confirm** this reading of "timing is judged at tt". |
| K2 | `PL_TIMING_DRIVEN` | false (now) / true | shorter wires on the SRAM → register and `in_ready` paths → lower eff, lets P drop further |
| K3 | `PL_TARGET_DENSITY_PCT` | 35 (now) / 45 / 55 | denser placement → shorter clock and data wires → less clock switching power (42 % of power); watch routing congestion |
| K4 | CTS: `CTS_SINK_CLUSTERING_SIZE` / `CTS_SINK_CLUSTERING_MAX_DIAMETER` | defaults / larger clusters (e.g. 30 / 60 µm) | fewer clock buffers → lower clock power |
| K5 | `SYNTH_STRATEGY` | AREA 0 (now) / AREA 2 / DELAY 1 | stdcell area vs path delay trade |
| K6 | Resizer setup margins `PL_/GRT_RESIZER_SETUP_SLACK_MARGIN`, `*_SETUP_MAX_BUFFER_PCT` | defaults / smaller | fewer setup buffers when slack is ample |
| K7 | `DESIGN_REPAIR_MAX_SLEW_PCT` / `_MAX_CAP_PCT` | 20 (now) / 30 | fewer max slew/cap warnings (FAQ); small area cost |

After stage 2, **re-run stage 1 once** (±1 ns around P): K1–K3 move the path delays, so the best P moves.

### Stage 3 — confirm and adopt

1. Full flow of the best config; all checks (DRC 0/0, LVS, XOR, antenna, 0 tt violations), GLS public + team
   + ref with the kit testbench, `final/` per the FAQ (13 Dec).
2. PPA table against the baseline; update `docs/design.md` (decisions with their numbers, PPA, slew/cap list)
   and `docs/comparison.md`.
3. The team agrees; then the agreed `final/` goes onto `main` (not before).

## 4. Running it on this PC

- One clone `~/opt-base-optimized` (branch base-optimized). Each candidate is a config file next to the original
  (`config/opt-<name>.json` = the original plus the overrides, so `dir::` paths still resolve), run with
  `--run-tag opt-<name> --to OpenROAD.STAPostPNR`.
- Up to **3 runs in parallel** (24 cores, WSL at its default 15 GB): check peak RAM on the first batch and drop to
  2 if free RAM goes under 2 GB. Low CPU priority (`nice`), no RAM caps, WSL memory left at its default.
- A small script collects per run: CLOCK_PERIOD, tt setup/hold WS and violations, eff, stdcell area,
  `power__total`, T, A, E, J, slew/cap counts, runtime → one CSV and a dashboard table.
- Delete screening run folders after their metrics are collected (about 2–3 GB each).

**Budget:** stage 1 ≈ 2 batches (1 h), stage 2 ≈ 7 batches (3 h), stage-1 re-check 1 batch, confirmation
≈ 1.5 h → about **6–7 hours** of machine time, mostly unattended. Leave a day before the 19–20 Dec
submission for the design document and the team's decision.

## 5. Risks

- **Model error:** the eff(P) lines come from one run; the tools re-optimize under a new clock. Stage 1 measures
  it before anything is adopted.
- **K1 (tt-only hold repair)** changes hold at the fast corners, which are not graded; confirm with the team
  (and, if in doubt, with the course staff) before adopting it.
- **Congestion** at higher density (K3): a failed detailed route costs a full screening slot; start at 45 %.
- **GLS** must be rerun on every adopted netlist: a config change can never break function, but the check is
  required for the submitted run.
