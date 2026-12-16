# Config optimization plan: base-optimized

Plan written 14 Dec, revised 16 Dec (FAQ of 16 Dec, memory and thread limits, final run). To be executed when
the team says so. Goal: better graded PPA for base-optimized **by changing `config/config.json` only** (no RTL
change), with the flow staying clean and every rule kept.

Files for running it are prepared in `~/opt-base-optimized/opt/` (section 6), with the stage-1 configs
(`config/opt-p23.json`, `opt-p21_5.json`, `opt-p20.json`). No flow has been run. The scripts were dry-checked:
GLS and the collector on the issue #1 netlist reproduce its PASS, 15,762 cycles and T/A/E.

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

K12 is run last and only if time is left; never the centre placement that already failed.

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

Low-risk knobs first, in batches of 3: K1, K3, K4 → K5, K6, K8 → K9, K10, K11 → K2 (once the team agrees) →
K7 (45, then 55) → K12 (only with time left). Each batch starts from the best accepted config so far. After
stage 2, re-check P once (±1 ns): the knobs move the path delays.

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

- Clone `~/opt-base-optimized` (branch `opt` at 1ad61d0: the pushed head 44724f4 plus two unpushed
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
  - up to **3 screening runs** at once; read the lowest free RAM that `batch.sh` prints after the first batch and
    drop to 2 if it went under 2 GB;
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
