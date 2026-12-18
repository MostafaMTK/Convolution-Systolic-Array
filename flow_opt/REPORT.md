# config.json optimization: final report (ws-optimized, 16 Dec 2026)

Full log of every run: `flow_opt/experiments.md`. Final config: `flow_opt/best_config.json`
(= `config/config.json`). Winner run folders: `config/runs/exp_13` (confirmed) and `config/runs/exp_16`
(the same config, a complete run from scratch); `final/` holds their outputs.

## 1. Final config.json changes (vs `flow_opt/config.orig.json`)

Only seven values changed. Everything else (paths, MACROS with the fixed .lib copies, die area, macro
placement, PDN, DRC switches, SDC-related variables) is unchanged.

```diff
-    "CLOCK_PERIOD": 25,
+    "CLOCK_PERIOD": 12.5,
-    "PL_TARGET_DENSITY_PCT": 35,
+    "PL_TARGET_DENSITY_PCT": 50,
+    "CTS_SINK_CLUSTERING_SIZE": 60,
+    "CTS_SINK_CLUSTERING_MAX_DIAMETER": 150,
-    "GRT_RESIZER_HOLD_SLACK_MARGIN": 0.1,
+    "GRT_RESIZER_HOLD_SLACK_MARGIN": 0.15,
+    "RSZ_CORNERS": ["nom_tt_025C_1v80", "min_tt_025C_1v80", "max_tt_025C_1v80",
+                    "nom_ss_100C_1v60", "min_ss_100C_1v60", "max_ss_100C_1v60"],
```

## 2. Changelog

| Parameter | Old | New | Effect (screen that showed it) | Reasoning |
|---|---|---|---|---|
| CLOCK_PERIOD | 25 | 12.5 | Eff. period 15.10 → 8.88 ns, power 40.6 → 82.3 mW, T×A×E 2.197 → 1.555 (#01-#04) | The tt critical path is half-period (SRAM clocked on the falling edge), so eff. period ≈ 0.5·CP + 2.6 ns. Below 12.5 an IO path (`in_ready`, output delay 20 % of CP) dominates and only power rises (10 ns: 1.902). 12.5 is where the two paths cross. |
| RSZ_CORNERS | all 9 corners | tt + ss (no ff) | Hold buffers 4,805 → 1,034, area −3 %, power −2 %, eff. period unchanged; T×A×E −6 % (#07) | ff hold repair is not graded (handout: tt only) and caused most dlygate cells. tt-only (#05/#06) lost the ss setup repair, which keeps reg → reg paths short: the effective period rose to 12.2 ns. |
| CTS_SINK_CLUSTERING_SIZE / MAX_DIAMETER | unset (20 / 50 µm) | 60 / 150 µm | Clock-tree power 18.2 → 14.9 mW; T×A×E −2.9 % (#10, 40/100) and −2.5 % more (#13) | Fewer leaf clock buffers. 80/200 (#14) saturates (clock power flat) and adds skew. |
| PL_TARGET_DENSITY_PCT | 35 | 50 | Wirelength −10 %, slew better, T×A×E −1.5 % (#12) | Shorter wires, less switching power. 60 (#15) costs setup slack. |
| GRT_RESIZER_HOLD_SLACK_MARGIN | 0.1 | 0.15 | tt hold +0.053 → +0.118 ns for 52 extra cells (#12) | Larger clusters and density cut hold margin; 0.2 (#11) restores it but costs 1,900 cells. |

Tried and rejected: `SYNTH_STRATEGY` AREA 2 (power +13 %, #09); `RSZ_CORNERS` tt only, with and without
setup margins (#05 failed tt setup, #06 slower); clock 10 ns (#03).

## 3. Baseline vs final (both complete, signoff-clean runs)

| | Baseline #00 (CP 25) | Final #13 / #16 (CP 12.5) | Change |
|---|---|---|---|
| tt setup WS | +9.904 ns | +3.721 ns | |
| tt hold WS | +0.350 ns | +0.102 ns | |
| Effective period (CP − WS) | 15.096 ns | 8.779 ns | −42 % |
| Time (14,021 cycles) | 0.2117 ms | 0.1231 ms | −42 % |
| Area (stdcell + macros) | 1.2076 mm² | 1.1768 mm² | −2.6 % |
| power__total | 40.60 mW | 76.34 mW | +88 % |
| Energy | 8.594 µJ | 9.397 µJ | +9.3 % |
| T×A×E | 2.197 | 1.361 | −38 % |
| Hold delay cells | 4,826 | 1,122 | |

## 4. Rules: evidence

| Rule | Evidence |
|---|---|
| Only config.json changed | `git status`: of the tracked files, only `config/config.json` is modified (plus the user's own `.gitignore` line). `flow_opt/` is untracked tooling. |
| Paths relative, fixed .lib in MACROS | Diff above: no path or MACROS line changed (`dir::lib/..._TT_1p8V_25C.lib`, `pdk_dir::...`). |
| ERROR_ON_MAGIC_DRC / KLAYOUT_DRC true | Unchanged in `best_config.json` (lines 50-51). |
| LibreLane 3.0.14 | Same nix shell (`~/librelane`, tag 3.0.14) for every run; PDK open_pdks 8afc834. |
| No PNR/SIGNOFF_SDC_FILE; IO delay, uncertainty, transition, derating, cap load, driving cells untouched | Not in the diff. `config/runs/exp_13/final/sdc/conv_accel.sdc`: `create_clock -period 12.5000`, all 97 input/output delays `2.5000` (20 %), none other, `set_clock_uncertainty 0.2500`. |
| DRC / LVS / antenna / XOR clean | `config/runs/exp_13/final/metrics.json` and `exp_16`: magic__drc_error__count 0, klayout__drc_error__count 0, design__lvs_error__count 0, antenna__violating__nets 0 / pins 0, design__xor_difference__count 0, route__drc_errors 0. |
| Timing closed at tt | Setup WS +3.721, hold WS +0.102, 0 violations at nom/min/max tt. |
| All tests pass | `flow_opt/logs/exp_13.confirm.gls.log` and `exp_16.full.gls.log`: public 6/6, team 11/11, ref 1/1; ref cycles 2507 / 11514 as before. |
| No gaming | CLOCK_PERIOD only lowered (≤ 25 ns); no check disabled; all changes are resizer, CTS and placement settings. |

## 5. Caveats

- **Energy got worse (+9 %).** Time and area improved; power rose faster than time fell. T×A×E is the
  agreed ranking, but the grade marks each axis against the class best separately. If the class's
  best energy is close to ours, the energy band could drop while the time band rises.
- **RSZ_CORNERS = tt + ss.** You approved "tt"; tt alone failed (#05) or was slower (#06). tt + ss is
  between your approval and the default (it repairs more corners than tt-only). Please confirm you are fine
  with it.
- **Other corners are worse than before** (reported, not graded; the handout judges timing at tt):
  ss setup WS −2.25 ns (baseline −2.27), ff hold WS −0.93 ns because ff hold is no longer repaired.
- **Hold margin at tt is +0.102 ns.** It reproduced exactly on a from-scratch rerun (#16: netlist
  byte-identical, all metrics equal), so the flow is deterministic on this machine. A different machine or
  thread count (e.g. CI) could shift it slightly; 0.1 ns is a modest margin.
- **The optimum depends on this design.** The 12.5 ns choice comes from the two critical paths
  (falling-edge SRAM and `in_ready` output). If the RTL changes, re-sweep the clock.
- **Further gains need changes outside config.json** (not done, needs your approval): register `in_ready`
  and the SRAM read path on the rising edge so the period is not bound by a half-period or IO path; reduce
  flip-flop count (34 % of power is sequential); docs recommend the base-optimized variant for power.

Runs used: baseline full (#00), 15 screens (#01-#15), 1 confirmation (#13), 1 full rerun (#16; one earlier
attempt lost to a machine restart and redone from scratch).
