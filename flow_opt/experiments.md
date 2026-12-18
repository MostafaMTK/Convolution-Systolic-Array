### Calibration on run #0 (exp0)

- Stop step: `56-openroad-stapostpnr`. In its `state_out.json`, tt setup WS, tt hold WS, power__total, stdcell
  area and macro area equal `final/metrics.json` exactly. Setup/hold WS and power__total first take their
  final values at step 56 (step 55 and earlier differ); the stdcell area is final from detailed routing (45).
- Durations of run #0: steps 1-56 = 30.2 min; steps 57-76 (IR drop, stream-outs, XOR, Magic DRC 34.8 min,
  KLayout DRC 28.1 min, SPICE extraction, LVS 4.8 min) = 78.9 min; GLS (18 tests) = 47 min. Full run with GLS
  = 156 min. Screening run ≈ 30-35 min; a confirmation resumed after a screen ≈ 79 + 47 ≈ 126 min.

## Runs

| # | tier | stop step | change | CLOCK_PERIOD | tt setup WS | tt hold WS | eff. period | T ms | A mm² | P mW | E µJ | T×A×E | pass/fail | keep? | min |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| ref | — | — | 4d5d6b2 recorded (not verified) | 25 | +9.904 | +0.350 | 15.096 | 0.2117 | 1.2076 | 40.60 | 8.594 | 2.197 | — | — | 136 |
| 00 | full | end | baseline, config unchanged | 25 | +9.904 | +0.350 | 15.096 | 0.2117 | 1.2076 | 40.60 | 8.594 | 2.197 | PASS: DRC M/K 0, LVS 0, antenna 0, XOR 0, GLS 18/18, ref 2507/11514 | baseline | 109 + 47 GLS |
| 01 | screen | STAPostPNR (56) | CLOCK_PERIOD 25 → 20 | 20 | +7.405 | +0.355 | 12.595 | 0.1766 | 1.2074 | 50.71 | 8.954 | 1.909 | PASS (route DRC 0, antenna 0, tt vio 0/0) | keep (−13 % TAE) | 30 |
| 02 | screen | STAPostPNR (56) | CLOCK_PERIOD 20 → 15 | 15 | +4.926 | +0.331 | 10.074 | 0.1412 | 1.2054 | 67.86 | 9.585 | 1.632 | PASS (route DRC 0, antenna 0, tt vio 0/0) | keep (−26 % TAE vs #00) | 43 |
| 03 | screen | STAPostPNR (56) | CLOCK_PERIOD 15 → 10 | 10 | +1.176 | +0.249 | 8.824 | 0.1237 | 1.2166 | 102.16 | 12.639 | 1.902 | PASS (route DRC 0, antenna 0, tt vio 0/0) | revert (+17 % TAE vs #02) | 77 |
| 04 | screen | STAPostPNR (56) | CLOCK_PERIOD 10 → 12.5 (from #02's 15) | 12.5 | +3.618 | +0.277 | 8.882 | 0.1245 | 1.2184 | 82.28 | 10.247 | 1.555 | PASS (route DRC 0, antenna 0, tt vio 0/0) | keep (−5 % TAE vs #02, best) | 78 |
| 05 | screen | STAPostPNR (56) | + RSZ_CORNERS = 3 tt corners (CP 12.5) | 12.5 | −0.871 | +0.056 | 13.371 | 0.1875 | 1.1676 | 78.68 | 14.750 | 3.229 | **FAIL: tt setup vio 9** | revert | 22 |
| 06 | screen | STAPostPNR (56) | RSZ_CORNERS tt + PL/GRT_RESIZER_SETUP_SLACK_MARGIN 1.0/1.5 (CP 12.5) | 12.5 | +0.344 | +0.054 | 12.156 | 0.1705 | 1.1675 | 78.67 | 13.410 | 2.669 | PASS (route DRC 0, antenna 0, tt vio 0/0) | revert (+72 % TAE vs #04) | 24 |
| 07 | screen | STAPostPNR (56) | #04 + RSZ_CORNERS = tt + ss (no ff) | 12.5 | +3.659 | +0.107 | 8.841 | 0.1240 | 1.1798 | 80.49 | 9.978 | 1.459 | PASS (route DRC 0, antenna 0, tt vio 0/0) | keep (−6 % TAE vs #04, best) | 58 |
| 08 | screen | STAPostPNR (56) | #07 + PL_TARGET_DENSITY_PCT 35 → 50 | 12.5 | +3.702 | +0.030 | 8.798 | 0.1234 | 1.1792 | 80.01 | 9.870 | 1.436 | PASS (route DRC 0, antenna 0, tt vio 0/0) | revert (−1.6 % TAE, within 2 %; tt hold margin 0.107 → 0.030) | 60 |
| 09 | screen | STAPostPNR (56) | #07 + SYNTH_STRATEGY AREA 0 → AREA 2 | 12.5 | +3.721 | +0.117 | 8.779 | 0.1231 | 1.1749 | 90.80 | 11.177 | 1.617 | PASS (route DRC 0, antenna 0, tt vio 0/0) | revert (+11 % TAE vs #07) | 58 |
| 10 | screen | STAPostPNR (56) | #07 + CTS_SINK_CLUSTERING_SIZE 40, MAX_DIAMETER 100 | 12.5 | +3.634 | +0.053 | 8.866 | 0.1243 | 1.1759 | 77.95 | 9.690 | 1.416 | PASS (route DRC 0, antenna 0, tt vio 0/0) | keep (−2.9 % TAE vs #07, best; hold margin thinner) | 57 |
| 11 | screen | STAPostPNR (56) | #10 + GRT_RESIZER_HOLD_SLACK_MARGIN 0.1 → 0.2 | 12.5 | +3.624 | +0.150 | 8.876 | 0.1244 | 1.1950 | 79.12 | 9.846 | 1.464 | PASS (route DRC 0, antenna 0, tt vio 0/0) | revert (+3.4 % TAE vs #10); safe-margin alternative | 59 |
| 12 | screen | STAPostPNR (56) | #10 + PL_TARGET_DENSITY_PCT 50 + GRT_RESIZER_HOLD_SLACK_MARGIN 0.15 | 12.5 | +3.716 | +0.118 | 8.784 | 0.1232 | 1.1792 | 78.01 | 9.608 | 1.395 | PASS (route DRC 0, antenna 0, tt vio 0/0) | keep (−1.5 % TAE vs #10 and hold margin 0.053 → 0.118: better on both, best) | 68 |
| 13 | screen | STAPostPNR (56) | #12 + CTS_SINK_CLUSTERING_SIZE 60, MAX_DIAMETER 150 | 12.5 | +3.721 | +0.102 | 8.779 | 0.1231 | 1.1768 | 76.34 | 9.397 | 1.361 | PASS (route DRC 0, antenna 0, tt vio 0/0) | keep (−2.5 % TAE vs #12, best) | 61 |
| 14 | screen | STAPostPNR (56) | #13 + CTS_SINK_CLUSTERING_SIZE 80, MAX_DIAMETER 200 | 12.5 | +3.592 | +0.093 | 8.908 | 0.1249 | 1.1739 | 75.97 | 9.489 | 1.391 | PASS (route DRC 0, antenna 0, tt vio 0/0) | revert (+2.2 % TAE vs #13) | 57 |
| 15 | screen | STAPostPNR (56) | #13 + PL_TARGET_DENSITY_PCT 50 → 60 | 12.5 | +3.591 | +0.126 | 8.909 | 0.1249 | 1.1775 | 76.19 | 9.518 | 1.400 | PASS (route DRC 0, antenna 0, tt vio 0/0) | revert (+2.9 % TAE vs #13) | 61 |
| 13 | confirm | end (76) | resumed #13 from IRDropReport | 12.5 | +3.721 | +0.102 | 8.779 | 0.1231 | 1.1768 | 76.34 | 9.397 | 1.361 | **PASS: DRC M/K 0/0, LVS 0, antenna 0, XOR 0, GLS 18/18, ref 2507/11514, SDC IO 2.5 ns = 20 %, uncertainty 0.25** | **winner → best_config.json** | 73 + 37 GLS |
| 16 | full | end (76) | #13's config again, complete flow from scratch | 12.5 | +3.721 | +0.102 | 8.779 | 0.1231 | 1.1768 | 76.34 | 9.397 | 1.361 | **PASS: DRC M/K 0/0, LVS 0, antenna 0, XOR 0, GLS 18/18, ref 2507/11514, SDC ok** | reproduces #13 exactly | 131 + 41 GLS |

## Notes per run


- **#00 (14 Dec 13:29-16:06):** identical to the recorded 4d5d6b2 run to the last digit (WS, power, areas,
  slew 758 / cap 84 at tt, 4,826 dlygate cells, 6,046 flops). ss setup WS −2.27 ns (not graded). Verified
  baseline; `best_config.json` = this config.
- **#01 (16:08-16:39):** tt critical path at 25 and 20 ns: SRAM `u_img.u_bank1` output, launched on the
  **falling** edge (macro clk-to-q at negedge) → register. Half-period path, so eff. period ≈ 0.5·CP + 2.6 ns
  (25 → 15.10, 20 → 12.60). Power scales as 1/CP (40.60 × 25/20 = 50.75, measured 50.71). Hence
  T×A×E ∝ (0.5·CP + 2.6)²/CP keeps falling as CP drops, until another path takes over. Time −17 %, energy
  +4 %, area same. tt hold +0.355; ff hold −0.39 (not graded, tt-only check). Slew tt 675, cap 81.
- **#02 (16:49-17:32):** same falling-edge SRAM path; eff. period 10.07 ns as predicted (0.5·15 + 2.6).
  Power 67.86 mW (∝ 1/CP). 4,622 dlygate cells, slew tt 584, cap 85. Screen took 43 min (post-CTS resizer
  8.9 min, post-GRT resizer 6.2, detailed routing 12.7: more repair work at the tighter clock).
- **#03 (17:37-18:55):** critical path changed: register `u_in.col[1]` (rising) → SRAM `u_img.u_bank1` input
  (**falling** edge), again a half-period path but with ≈ 3.8 ns of logic + fanout buffers (some fanout
  buffers are delay cells) after 2.7 ns of register clock insertion delay. Eff. period 8.82 ns (not 7.6 as the
  #01 model predicted). Power 102.2 mW (∝ 1/CP holds), stdcell area +0.6 %. T×A×E 1.902, worse than 15 ns.
  ss setup WS −6.39, all-corner hold −0.93 (not graded). 4,659 dlygate cells, slew tt 446, cap 86. Screen
  took 77 min. Optimum lies between 10 and 15 ns → next screen 12.5 ns.
- **#04 (19:02-20:21):** critical path now register → output port `in_ready` (output delay 2.5 ns = 20 % of
  CP; register clock insertion ≈ 2.7 ns). Eff. period 8.88 ns, about the same as at 10 ns, but power is 82.3 mW
  instead of 102. Model: the falling-edge SRAM path gives eff ≈ 0.5·CP + 2.6, the IO path eff ≈ 0.2·CP + 6.4;
  they cross near CP ≈ 12.6. Since T×A×E ∝ eff²/CP, it rises on either side of that crossing (below it,
  the IO path barely shrinks while power rises; above it, the SRAM path grows). **CLOCK_PERIOD sweep done:
  keep 12.5.** ss setup −3.00, all-corner hold −0.88 (not graded). 4,805 dlygate cells, slew tt 382, cap 86.
- **#05 (20:28-20:50, FAILED):** tt-only resizer corners cut dlygate cells 4,805 → 923, stdcell area
  0.623 → 0.595 mm² and power 82.3 → 78.7 mW, and the screen ran in 22 min. But tt setup closes only at the
  post-GRT resizer (step 44: +0.22 ns) and detailed routing then costs 1.1 ns → WS −0.87 ns, 9 violating
  reg → reg paths (slow `clkdlybuf4s25_1` fanout buffers, slew 973). Before, repairing at ss gave tt a large
  setup margin as a side effect. Discarded. Next: keep RSZ_CORNERS tt and raise the resizer setup slack
  margins (a repair target, not a constraint) so tt keeps margin after routing.
- **#06 (20:51-21:16):** setup margins closed tt timing (WS +0.34, hold +0.05), but the worst path is now
  reg → reg (full period) at 12.16 ns, so time is +37 % vs #04 and T×A×E 2.669. Area −4 % and power −4 % do not
  make up for it. Without the ss repair, the resizer leaves the reg → reg logic close to the full period,
  and the full-period reg → reg path, not the half-period SRAM / IO paths, sets the effective period. Conclusion:
  RSZ_CORNERS tt is not worth it at this clock; the ss-corner repair is what gave #04 its short effective
  period. Discarded. config.json restored to #04 (`configs/exp_04.json`). 
- **#07 (21:33-22:32):** resizer repairs at tt + ss only (a subset of the default 9 corners, more than the
  approved tt-only). Keeps the ss setup repair that gave #04 its short eff. period (8.84 ns, falling-edge
  SRAM → reg path again) but drops the ff hold repair: dlygate cells 4,805 → 1,034, stdcell area −2.5 %,
  power −2.2 %, slew tt 382 → 200, cap 86 → 65. tt hold +0.107 (less margin than #04's +0.277). ss setup
  −2.20, all-corner hold −0.92 at ff (not graded). New best T×A×E 1.459.
- **#08 (22:35-23:35):** density 50 % cut wirelength 1.78 → 1.61 m (−10 %), power −0.6 %, slew tt 160, but
  T×A×E only −1.6 %, within the 2 % band, and tt hold slack fell to +0.030 ns (vs +0.107), too thin for
  run-to-run noise. Rule "within ~2 %, prefer margin" → not kept; #07 stays the base. Candidate to revisit
  together with a larger hold margin if nothing else gains.
- **#09 (23:36-00:35):** AREA 2 saved 0.8 % stdcell area but power rose 80.5 → 90.8 mW (+13 %; slew tt
  275, cap 75: smaller, weaker cells switching harder). T×A×E +11 %. Reverted. Power split at tt in #07
  (power.rpt): sequential 34 %, combinational 27 %, clock 26 %, SRAM macros 13 %. Next: the clock tree.
- **#10:** #07 + CTS_SINK_CLUSTERING_SIZE 40 and CTS_SINK_CLUSTERING_MAX_DIAMETER 100 µm (OpenROAD defaults
  20 / 50 µm when unset): fewer leaf clock buffers → less clock power, maybe more skew.
  **Result (00:35-01:33):** clock power 18.2 → 16.0 mW (−12 %), total power −3.2 %, stdcell area −0.6 %,
  eff. period +0.3 %. T×A×E 1.416 (−2.9 %, outside the 2 % band) → kept. But tt hold slack +0.053
  (vs +0.107): larger clusters → more skew. Next: restore hold margin with GRT_RESIZER_HOLD_SLACK_MARGIN
  0.1 → 0.2 (the last hold repair before routing; costs some dlygate cells).
- **#11 (01:56-02:55):** hold margin restored (+0.053 → +0.150 ns), but dlygate cells 1,033 → 2,936,
  stdcell area +3.2 %, power +1.5 % → T×A×E 1.464 (+3.4 % vs #10, about equal to #07). Not the base; kept
  as the safe-margin alternative for confirmation. config.json restored to #10
- **#12:** #10 + PL_TARGET_DENSITY_PCT 35 → 50 (shorter wires, #08) + GRT_RESIZER_HOLD_SLACK_MARGIN 0.1 → 0.15
  (to win back the hold margin density and larger clusters cost).
  **Result (07:28-08:36):** wirelength 1.78 → 1.62 m, eff. period 8.78 ns, power 78.0 mW, only 52 more
  dlygate cells than #10, tt hold +0.118 (more than #07). T×A×E 1.395: best score and good margin → new base.
- **#13:** #12 + CTS_SINK_CLUSTERING_SIZE 40 → 60, MAX_DIAMETER 100 → 150 (clock power was 23.8 % in #10).
  **Result (08:38-09:39):** clock power 16.4 → 14.9 mW (−9 %), total power −2.1 %, stdcell area −0.4 %,
  eff. period unchanged, tt hold +0.102 (from +0.118). T×A×E 1.361 → new base.
- **#14:** #13 + CTS_SINK_CLUSTERING_SIZE 60 → 80, MAX_DIAMETER 150 → 200 (does the clock trend continue?).
  **#14 result (09:47-10:44):** clock power flat (14.92 → 14.84 mW): the clustering gain has saturated.
  Eff. period +0.13 ns (setup WS 3.72 → 3.59, skew) and hold +0.093 → T×A×E 1.391, worse than #13.
  Reverted; #13 stays the base.
- **#15 (last screen):** #13 + PL_TARGET_DENSITY_PCT 50 → 60 (35 → 50 gave −10 % wirelength in #08/#12).
  **#15 result (10:51-11:52):** wirelength −3.7 % more, but setup WS 3.72 → 3.59 (eff. period +0.13 ns),
  power −0.2 %, slew tt 235 / cap 80 up. T×A×E 1.400, worse than #13. Reverted.

## Screening finished (15 / 15, 16 Dec 11:53)

Ranking of passing screens: #13 1.361 (hold +0.102) < #14 1.391 (+0.093) ≈ #12 1.395 (+0.118) ≈ #15 1.400
(+0.126) < #08 1.436 < #07 1.459 ≈ #11 1.464 (+0.150). #14 / #12 / #15 are within 0.7 % of each other;
#12 has more setup margin than #14 and #15 (3.72 vs 3.59 ns) and more hold margin than #14 → #12.
**Finalists:** #13 (best score), #12 (runner-up, distinct: CTS 40 / 100). Confirm runs resume each screen
from `OpenROAD.IRDropReport` with an identical config, so step-56 timing carries over unchanged; the
remaining risk is signoff (Magic / KLayout DRC, LVS, XOR) and GLS. The third run is decided after these two:
if both pass, #15 (another distinct placement); if a signoff check fails, a variant that avoids it.

## Confirmation

- **#13 confirm (12:00-):** resumed from `OpenROAD.IRDropReport`. Flow done 13:13 (73 min): Magic DRC 0,
  KLayout DRC 0, LVS 0, antenna nets/pins 0/0, XOR 0, route DRC 0. final/metrics.json equals the screen
  (setup WS 3.7210, hold WS 0.1021, power 76.338 mW, stdcell 604,696, macros 572,138). GLS 18/18 (public 6/6, team 11/11, ref 1/1, cycles 2507 / 11514). SDC: create_clock 12.5, all IO
  delays 2.5000 (20 %), set_clock_uncertainty 0.2500. **Clean → winner; `best_config.json` = #13 (14:05).**
- **#16 (14:58-17:50):** complete from-scratch flow of #13's config: every graded and signoff number is
  identical to #13 (setup WS, hold WS, power, areas, wirelength, 1,122 dlygate cells, ss WS), final netlist
  byte-identical, GDS same size and differs only in 1,944 bytes of GDS date stamps (XOR 0 in both).
  GLS 18/18. `final/` now holds this run's outputs (= #13). Experiments finished.
