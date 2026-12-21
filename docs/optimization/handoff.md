# Handoff: config optimization of base-optimized

## Update: Sat 19 Dec, morning (overrides the times and order below)

The plan now runs until Sun 20 Dec ≈ 16:00, as a rolling queue of 2 flows, with the knobs re-ranked by expected
gain: plan sections 0.4 and 0.5. Running: `p14_5_k13`, then `p13_k13`.

## Update: state on Fri 18 Dec 2026, 23:55 (day 1 done; read this first)

- **Stage 1 (clock) is finished.** 17 screening runs. Best: **p14_5** (P 14.5 ns, T·A·E −20.1 %, **signoff PASS**,
  the fallback) and p13 (P 13, −19.9 %, signoff PASS). Earlier fallback p19_25 (−10.6 %, signoff PASS). Full
  table, diagnosis and the plan for 19 Dec: **section 0 of `config_optimization_plan.md`**.
- **Key finding:** below P ≈ 13.3 the effective period stops at ≈ 10.9 ns because step 32 (post-placement
  fanout/slew repair) uses the slow delay cell `clkdlybuf4s25_1` as its buffer (≈ 6.4 ns on the critical path).
  New knob **K13** (`EXTRA_EXCLUDED_CELLS`) removes those cells; it is the first batch on 19 Dec. Its configs are
  ready: `config/opt-p14_5_k13.json`, `config/opt-p13_k13.json` (nothing run).
- **Nothing is running.** No commit, no push. `config/config.json` is unchanged (still P 25).
- **19 Dec order** (plan 0.4/0.5): 08:00 batch A (K13 at 14.5 and 13) → B (K1 + K3) → C (clock re-check if eff
  moved) → D (if time) → stop stage 2 ≈ 15:30, confirm the top 2 → final full run from `config/config.json`,
  started **by 18:30 at the latest** → GLS → `final/`. Deadline for a confirmed final run: **22:00**.
- How to run: `opt/README.md` (section "Added on 18 Dec": run_batch.sh, run_finish.sh, resume.sh, watch/status
  scripts, plan.py). Dashboard: `vlsi-dash-opt/run-attached.sh`, http://localhost:8766.
- Rules learned on day 1: at most 2 screening flows at a time; never stop a screen on intermediate slack; stop a run
  with tt violations at step 56; never kill a script that launched runs (it hangs up the runs). The user decided:
  K2 and K12 stay out; the user may ask for extra clock points.
- Run folders kept (74 GB, 857 GB free): all of stage 1. `opt-p13_k1` stopped at step 45 (P 13 + K1; resumable,
  but the plan builds stage 2 on P 14.5). The partial folders `opt-p14`, `opt-p15`, `opt-p11` were deleted on the
  user's request (their logs stay in `~/flow-logs/opt/`).

---

State on Wed 16 Dec 2026. No optimization run has been started yet.

Read next, in this order:
1. `plan.md` (this folder): the full plan (knobs, acceptance rule, fallback)
2. `~/opt-base-optimized/opt/README.md` (WSL): the scripts and their order

## 1. Project

- Course project CMPG307: a K×K convolution accelerator (N up to 64, K 2–16) on an 8×8 systolic array, sky130A,
  LibreLane 3.0.14.
- Due **Sunday 20 Dec 2026, 23:59**, as a zip named `<team ID>.zip` on Google Classroom. Discussion on 21 Dec.
- Graded on Time, Area and Energy, relative to the best design in the class:
  - Time = ref cycles × (CLOCK_PERIOD − setup worst slack at `nom_tt_025C_1v80`)
  - Area = stdcell + macro area
  - Energy = `power__total` × Time
- Course files: the course kit (Google Drive, folder Project) (handout `project.pdf`, FAQ of 16 Dec, kit).

## 2. Designs (numbers from the issue #1 runs, P = 25 ns)

Team repo: `MostafaMTK/Convolution-Systolic-Array`, one branch per design, docs on `reports`.

| | base (`main`) | pipeline | weight-stationary | **base-optimized** | ws-optimized |
|---|---|---|---|---|---|
| Ref cycles | 23,499 | 24,859 | 15,841 | **15,762** | 14,021 |
| Time (ms) | 0.393 | 0.400 | 0.266 | **0.267** | 0.212 |
| Area (mm²) | 1.643 | 1.656 | 1.608 | **1.267** | 1.208 |
| Energy (µJ) | 10.45 | 10.96 | 8.33 | **5.50** | 8.59 |

**base-optimized** is the design being optimized: output-stationary, 24-row image ring, 3 × 1 KB SRAM, 3,943
flip-flops. Weights enter at the top row, pixels at the right column, and results leave from the top row.

## 3. Decided

- The TA accepted all our array designs by email, and the FAQ (16 Dec) allows results to leave from any edge.
  **The RTL is final: no row flip, no RTL change.** Only `config/config.json` changes in this work.
- The pipeline / overlapped bonus version is **postponed until after the config optimization**. `pipeline` stays in its
  own branch for now. Later it must go into the submitted design's branch as `rtl/files_overlapped.f`,
  `config/config_overlapped.json` and `final_overlapped/`, with its own clean run.

## 4. Baseline to beat

P = 25 ns; `nom_tt` setup slack +8.049 ns; effective period 16.951 ns; Time 0.2672 ms; Area 1.2674 mm²; power
20.575 mW; Energy 5.497 µJ; hold slack at tt +0.377 ns; 3,224 max-slew and 112 max-cap warnings at tt; DRC, LVS, XOR
and antenna all 0; GLS passes public 6/6, team 8/8, ref 1/1.

Target: minimize T × A × E. Predicted −8 to −10 %, best case −15 %, mostly from CLOCK_PERIOD ≈ 21–22 ns.

## 5. Prepared setup

- WSL distro **Ubuntu-VLSI**, 24 cores, 15 GB RAM + 4 GB swap, about 930 GB free inside the distro and 393 GB on C:.
- Clone `~/opt-base-optimized`, branch `opt` at 1ad61d0. A hook blocks pushing. No runs in it yet.
- Stage-1 configs are ready: `config/opt-p23.json`, `opt-p21_5.json`, `opt-p20.json`. Each differs from
  `config.json` only in CLOCK_PERIOD.
- Baseline run: `~/csa/config/runs/local`. **Do not delete it**: the collector and `make_config.py` read it.
- Logs go to `~/flow-logs/opt/`.

Fixed on 16 Dec, so don't redo:
- `screen.sh` and `finish.sh` set `_OPENLANE_MAX_CORES`. LibreLane's `-j` alone does not limit the router or KLayout.
- `finish.sh` now fails if any signoff metric is missing, and also checks illegal overlaps.
- The results table shows both `ws_nom_tt` (graded) and `ws_worst_tt` (lowest of the three tt corners).

Checked without a flow: script syntax, collector on the baseline, thread limit inside the nix-shell, LibreLane 3.0.14
starts. The scripts themselves have **not been through a real run**, so watch the first batch. The message
"file 'nixpkgs' was not found" from nix-shell is harmless.

## 6. Order of work

1. **Stage 1, clock:** `opt/batch.sh p23 p21_5 p20`. Then `opt/candidates.sh around <best P>` and a second batch.
2. **Bank** the best clock-only config with `opt/finish.sh <best>`. This is the fallback.
3. **Stage 2, knobs:** `opt/candidates.sh stage2 <best> A`, batch, keep the best, then B, C, D, E. Keep a change only
   if T × A × E improves by more than 1 % and every check passes. Re-check the clock at the end.
4. **Stage 3:** `opt/finish.sh` on the top 2–3. The best one with `signoff=PASS` goes into `config/config.json` by hand,
   with a comment per change.
5. **One full run** from the committed `config/config.json` without a resume. Netlist md5 must match the candidate's,
   then GLS. The submitted `final/` comes from this run.
6. PPA table against the baseline; update `docs/design.md` and `docs/comparison.md`.

Time: screening to step 56 took 25 min for one run alone, plus about 15 min of GLS. Three at once may be slower.
The whole plan is about 8–10 hours of machine time.

Memory limits: up to 3 screening runs at once (drop to 2 if free RAM went under 2 GB); at most 2 `finish.sh` at once;
at most 1 screening run beside a `finish.sh`.

## 7. Standing rules

- Never change the FAQ's timing keys (`PNR_SDC_FILE`, `SIGNOFF_SDC_FILE`, `IO_DELAY_CONSTRAINT`,
  `CLOCK_UNCERTAINTY_CONSTRAINT`, `CLOCK_TRANSITION_CONSTRAINT`, `TIME_DERATING_CONSTRAINT`, `OUTPUT_CAP_LOAD`,
  `SYNTH_DRIVING_CELL`, `SYNTH_CLK_DRIVING_CELL`). No DRC waivers. Paths stay relative.
- Simulate with Icarus 12.0 (`/usr/bin/iverilog`); `scripts/sim.sh` already does.
- Push nothing without the user's yes. `final/` is not pushed until the user confirms; only the agreed design's `final/`
  goes onto `main`. The pre-push hooks stay.
- Flows run locally only: no GitHub Actions, no `[flow]` in commit messages.
- The `conv-accel` repo is only for the explorer and the team: no flows, commits need `[skip ci]`, and its
  `explorer-views` branch is a teammate's.
- Keep WSL at its default memory (no `.wslconfig`). Use `nice` for CPU. No free-RAM guards. Don't compact the vhdx until
  the user says so.
- K2 (hold repair at the tt corners only) needs the team's agreement before it is tried or adopted.

## 8. Unpushed local commits (docs and sim.sh only, no `final/`)

| Worktree | Branch → target | Commits |
|---|---|---|
| `~/wt-bo` | `faq-bo` → `base-optimized` | 8554df4, 1ad61d0 |
| `~/wt-rep` | `faq-rep` → `reports` | bd5301a, 1fa687e |

`~/csa` also has a local-only `final/` commit, 2a6fab9 (the issue #1 run), on top of 8554df4. It must not be pushed. The
optimized run will replace that `final/`.

## 9. Open

- K2: the team's agreement.
- Which overlapped (bonus) version to build, after this work. `pipeline` overlaps the old base and needs 22,347 batch
  cycles against base-optimized's 15,763 without overlap.
- `docs/design.md` still has TODO (team) sections: bonus, who did what, review of the decisions.
- Re-check the FAQ on Drive before submitting.

## 10. Practical notes for Claude

- Run WSL commands by writing a script file and calling
  `MSYS_NO_PATHCONV=1 wsl.exe -d Ubuntu-VLSI -- bash /mnt/c/.../script.sh` from Git Bash. Inline `$`, pipes and quotes
  get mangled.
- Start long batches as a background task that keeps the `wsl.exe` call open, so WSL does not shut down under them. The
  PC must stay awake and plugged in.
- Never prune a run that may still be confirmed: `finish.sh` resumes it.
