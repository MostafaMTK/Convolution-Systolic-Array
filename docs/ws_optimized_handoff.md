# Handoff: weight-stationary optimized (`ws-optimized`)

Goal: take the clean `weight-stationary` design and apply two kinds of optimization: the ones that worked on
`base-optimized`, and ones specific to weight-stationary. Then **measure it against base-optimized** on the
three graded axes (Time, Area, Energy) and **choose one of the two designs** to submit. This file covers how
the design works, what to try, in which order, and how to measure.

**The point is the comparison, not winning.** Finish the whole plan and take ws-optimized through a clean
full flow, even if the projections say it will only tie or lose. A measured ws-optimized result is what the
choice needs. A step that cannot work is recorded with its reason and skipped; the rest still get built.

Repo: `MostafaMTK/Convolution-Systolic-Array`.

**Work on a separate branch.** Create a new branch `ws-optimized` from `origin/weight-stationary`
(`git switch -c ws-optimized origin/weight-stationary`) and do all commits and pushes there
(`git push -u origin ws-optimized`).
- Do **not** commit to `weight-stationary`: it is the clean reference design, and the comparison report uses
  its numbers.
- Do not commit to `base-optimized`, `pipeline`, `reports` or `main` either. Never push to `main`.

---

## 1. Where we stand

Reference workload `tests/ref`: N=64 K=3, then N=64 K=16. Same flow config for both designs.

| | weight-stationary (now) | base-optimized (target to beat) |
|---|---|---|
| Ref cycles K=3 / K=16 / total | 3441 / 12400 / 15841 | 2063 / 13699 / 15762 |
| Effective period | 16.79 ns | 16.95 ns |
| Time | 0.266 ms | 0.267 ms |
| Area (stdcell + macro) | 0.657 + 0.951 = 1.608 mm² | 0.695 + 0.572 = 1.267 mm² |
| Power | 31.3 mW | 20.6 mW |
| Energy | 8.33 µJ | 5.50 µJ |
| Flops | 6,531 | 3,943 |
| SRAM | 6 KB (2×2 KB image + 2×1 KB out) | 3 KB (3×1 KB) |

Grading (project.pdf §12):
- Time = ref cycles × (CLOCK_PERIOD − tt setup WS).
- Area = stdcell + macro area.
- Energy = power__total × Time.
- Each axis scores 1 / 0.75 / 0.5 / 0.25 for within 1.25× / 2× / 4× / beyond the best design.

So weight-stationary loses on two things only:
- **Macros:** 6 KB against 3 KB, about 0.38 mm².
- **Flops:** 6,531 against 3,943.

The power analysis is vectorless: power__total follows the flop count, with about 3.4 µW per flop including
the clock tree, plus about 1.9 mW per SRAM macro. Combinational power is about 0.1 mW. Fix those two things
and weight-stationary's speed advantage on K=16 becomes a real win.

---

## 2. How the weight-stationary design works

Design doc on the branch: `docs/weight_stationary.md`. In short:

**What stays and what moves.** Each PE holds one kernel weight. Pixels and partial sums (psums) move.

**The snake.**
- Psums travel through all 64 PEs in a snake: row 0 right to left, down, row 1 left to right, and so on.
- Snake position s = 8i + p holds weight W[u0+i][v0+p].
- Array row i gets image row r+u0+i from its own edge feeder (`pixel_feeder.v`).
- Pixels move along the row in the **opposite** direction to the psums, both one PE per cycle. This is Kung's
  "W1" scheme.
- So a psum meets a new pixel at every hop. After 64 PEs it holds output (r, m) summed over the whole 8×8 chunk.

**Two streams.** W1 keeps each PE busy only every other cycle. Two output rows (r and r+1, streams A and B)
are therefore interleaved cycle by cycle, giving **1 output per cycle**.

**Split mode (K ≤ 4).** Only 4 kernel rows exist, so the snake is cut into two 32-PE halves. Each half computes
its own pair of rows: **2 outputs per cycle**.

**K > 8: four 8×8 chunks.**
- The chunks are (0,0), (0,8), (8,0) and (8,8).
- Chunks 0–2 park their psums in out_ram (addresses 160..215, ≤ 56 × 24 b per stream).
- The next chunk feeds those psums back into the snake start (`psum_feeder.v`), so every addition stays in the
  array.
- Chunk 3 goes to rescale and the output ring.

**The PE (`rtl/pe.v`).**
- Computes `p_q <= p_in + w_act·x_q` and `x_q <= x_in`.
- The shadow weight `w_sh` is loaded by tokens {wt[8], tag[6], wv} travelling the snake. A PE takes the token
  whose tag is 0 and passes the others with tag − 1.
- A `swap` bit travels one slot ahead of a new chunk's psums and copies `w_sh` into `w_act` as the wave passes.
- `pv`/`pf` (valid/final) travel with each psum.
- That makes **66 flops per PE, 4,224 in the array.**

**Scheduling.**
- A *segment* is one row pair × one chunk, lasting L = 2(Wout+7) rounded up to a multiple of 8, with a minimum
  of 24, or 88 when K > 8.
- The controller decides each segment 20 cycles ahead.

**Memories.**
- Image RAM is 2 × 2 KB, holding the full image.
- The 8 pixel feeders each own 2 of the 8 read phases on a port: feeders 0–3 on port 0, feeders 4–7 on port 1.
  **Both read ports are 100% busy during compute.**
- The image RAM outputs are registered next to the macros. This was the antenna fix, run 48029821997.

**Where the cycles go.**
- **K=3:** the 1,024-word image load does not overlap compute. The output side is the base one, 1 word per
  2 cycles, which equals the split mode's 2 outputs per cycle.
- **K=16:** each segment pays 14 cycles of pixel fill and drain (the "+7"): 112 cycles against an ideal 98.
  Wout=49 gives 25 row pairs × 4 chunks × 112 = 11,200 cycles, plus load and fill. The total measured is 12,400.

---

## 3. Lower bounds (to judge how close each step gets)

- **K=3 is limited by I/O.** Loading the image is 4,096 B = 1,024 input words. The output is 62² = 3,844 px =
  961 output words. With load and compute overlapped and a 1 word/cycle output side, the floor is about
  **2,000 cycles**. Base-optimized is at 2,063.
- **K=16 is limited by compute.** 49² outputs × 256 MACs ÷ 64 PEs = 9,604 cycles at full use. With zero-bubble
  segments (98 cycles each): 25 × 4 × 98 = 9,800, plus fill. That gives about **10,000 cycles**.
- **Ref target:** about **12,000–12,500 cycles**, against 15,762 for base-optimized (−20 to −24%).

---

## 4. Experiments, in order

Each step is measured, kept only if it improves time × area × energy and every test passes, and recorded in
the experiment table (section 6). Memory budget for every step: **≤ 8 KB placed SRAM.**

### A. Ported from base-optimized (proven there)

| # | Change | How on weight-stationary | Expected |
|---|---|---|---|
| A1 | **Full-speed output side** (1 word/cycle, 2-slot skid), base-optimized E1, `rtl/output_side.v` | Drop-in: weight-stationary still has the base output side (9 changed lines). Split mode makes 2 px/cycle = 0.5 word/cycle, exactly at the old limit, so any stall stretches the job | a few % on K=3 |
| A2 | **Registered job constants** (E2) | Same as base-optimized: n×n, kernel words and image end are registered at accept. This removes the worst setup path (n*n → in_ready output port) | effective period −0.5 to −1 ns |
| A3 | **Image row ring + load/compute overlap** (E4) | Row pair (r, r+1) needs image rows r..r+K (K=16: 17 rows; with the next pair's prefetch, 19). A 24- or 32-row ring fits in 2 × 1 KB. A segment starts when its rows are written (the controller compares against the realigner's row count, as base-optimized does) | K=3: 3,441 → ~2,100; macros 0.951 → 0.763 mm² |
| A4 | **Kernel in the image macros + one output macro, 3 × 1 KB** (E5) | See the port-budget problem below (B3 is the fix). The output macro holds the output ring + psum park area (2 × 56 = 112 words) + ring ≥ 144 words (≥ 2 row pairs of 2 × 62 px) | macros 0.763 → 0.572 mm², about −1.9 mW |

**The port-budget problem.** Base-optimized could put the kernel in the image macros because its feeders leave
port slots free. Weight-stationary's 8 feeders use **both image read ports 100%**. So there is no slot for
image writes during compute (which A3 needs) or for kernel reads (which A4 needs). B3 frees half the reads.

**Output macro read port (A4).** One 1rw1r macro has a single read port, shared by:
- psum reads: 1 per cycle during chunks 1–3, K > 8 only;
- the output side: K=16 sends only about 601 words over about 10,000 cycles.

Give psums priority and let the output side wait (skid register). That costs almost nothing. With K ≤ 8 there
are no psums.

### B. Specific to weight-stationary

| # | Change | How | Expected |
|---|---|---|---|
| B1 | **Zero-bubble segments** (the biggest time win) | Start the next segment's pixel fill while the current segment's tail is still in the array. The swap bit already lets a chunk change mid-stream, and each feeder has its own clock started by the passed start pulse. Allow segment n+1's start pulse to follow segment n's after 2·Wout cycles instead of L = 2(Wout+7) rounded up. Check that feeder words don't collide (two words per stream already exist) and that the psum park area isn't read before it is written: chunk c+1 of a row pair reads psums that chunk c wrote ≥ 2·Wout cycles earlier | K=16: 12,400 → ~10,000 |
| B2 | **Smaller weight-load path** | Today every PE has a 15-flop token path (wt 8 + tag 6 + valid 1), 960 flops in total. Replace it with `w_sh` itself as a 64-stage shift chain along the snake plus a 1-bit "load" marker that travels behind the swap wave (each `w_sh` shifts only while the marker says "not yet loaded"). Timing rule: a chunk's weights need 64 cycles to enter, so check against the K > 8 segment length (currently ≥ 88, about 98 after B1). Otherwise keep a 2-entry tag | about −800 flops ≈ −2.7 mW, smaller stdcell area |
| B3 | **Vertical pixel reuse between streams** | Stream B of array row i reads image row r+1+u0+i, which is stream A of row i+1. Feeder i+1 hands its stream-A word down to feeder i (a register between neighbouring feeders, outside the array, so the edge-only rule holds). Image reads halve: one port becomes free for image writes (A3) and kernel reads (A4). The same idea as base-optimized's E3 "bottom feeder" | needed for A3/A4; also lower power |
| B4 | **Drop per-psum valid/final bits** | `pv`/`pf` travel in every PE (128 flops). The controller knows the schedule: the output writer can tell a real/final psum from a cycle counter per segment. Keep `swap`, since it times the weight change in each PE | −128 flops |
| B5 | **Narrower psums early in the snake** (optional, small) | Chunk 0 (and K ≤ 8) after s products needs 16 + ⌈log2(s+1)⌉ bits, not 24, about −190 flops. **But** chunks 1–3 enter with a full psum, so it only works if the first PEs keep full width when K > 8. Probably not worth it; measure only if B1–B4 are done | ~−0.6 mW |
| B6 | **Split mode for K ≤ 2: 4 snakes of 16 PEs** (optional) | 4 outputs/cycle for K ≤ 2. Does not affect the ref (K=3), which is I/O-limited anyway. Skip unless hidden tests worry you | none on ref |

Not worth trying (already measured on base-optimized):
- operand isolation (vectorless power, about 0.1%);
- ICG cells in RTL (the tech cell breaks RTL sim);
- a one-stage rescale (became the critical path);
- macros in the die centre (detailed routing did not finish in 6 h);
- edge-tile shortening (no tiles in weight-stationary).

### C. Expected result if A1–A4 + B1–B4 all work (estimate, not measured)

| | estimate | base-optimized |
|---|---|---|
| Ref cycles | ~12,000–12,500 | 15,762 |
| Flops | ~4,800–5,000 | 3,943 |
| Area | ~0.63 + 0.572 ≈ 1.20 mm² | 1.267 |
| Power | ~22–24 mW | 20.6 |
| Time (@ ~16.5 ns) | ~0.20 ms | 0.267 |
| Energy | ~4.5–5.0 µJ | 5.50 |

These first estimates were too optimistic. Status on `ws-optimized` (see `docs/ws_optimized.md` there):
- **Done:** A1, A2, B2 + B4. All tests pass; ref 15,797 cycles; 6,316 flops (Yosys proxy).
- **B1 cannot work:** the segment gap comes from the pixel input bandwidth, not from the schedule.
- **B2 saves less than planned** (−436 flops with B4, not −800): a forward shift chain would need a
  broadcast enable, which breaks the neighbours-only rule.
- **Updated projection after B3 + A3 + A4:** about 13,950 cycles, about 6,000 flops, about 26 mW. Against
  base-optimized: time about −14%, area about −5%, energy about +10%.

**No stop rule.** The earlier stop rule (≤ 13,000 cycles, ≤ 5,500 flops) is withdrawn. Build B3, A3 and A4,
then run the full flow, whatever the projection. Drop a single step only if it breaks a spec rule or cannot
pass the tests, and write down why.

---

## 5. How to test and measure

**Constraints (project.pdf):**
- ≤ 8 KB SRAM (capacity of placed macros), no flip-flop bulk buffers. Psums of K > 8 stay in SRAM.
- Exactly 8×8 identical PEs, neighbours only, registered hops, one PE per cycle, only edge PEs fed from outside.
- Every MAC in the array. Ports unchanged; ready only while idle.
- Verilog-2005, relative paths.

**RTL tests:** all of `tests/public`, `tests/team` and `tests/ref` must pass (`scripts/sim.sh rtl <dir>`,
`scripts/check.py <dir>`).
- Local runs: single small tests only, e.g. `tests/public` one file, or one `tests/team/tNN`.
- Full suites run on Actions (`rtl-sim`, every push). On weight-stationary this job takes about 50 min, because
  every register toggles every cycle.
- Add tests for the new risks:
  - B1: back-to-back segments at the K=9..16 boundary, odd Wout, Wout < 8;
  - A3: input stalls while computing (`in_valid` gaps), so rows arrive late;
  - A4: `out_ready` stalls during K=16 psum traffic.

**Cheap area/power proxy:** Actions → flow → Run workflow with `to_step = OpenROAD.STAPrePNR`. It gives flop
count, stdcell area and pre-CTS power in about 30 min. Use it after B2, A4 and B4 before spending a full flow.

**Full flow:** only for the final combination. Push a commit with `[flow]` in the message, or Run workflow
with empty inputs. It takes 3–4 h on Actions or about 2 h locally (only if the user allows the local run
again).
- Then `final/metrics.json`, GLS on all three test folders, and `scripts/ppa.py final/metrics.json
  ref_cycles.log ws-optimized`.
- Must be clean: LVS 0, antenna 0, route DRC 0, DRC outside macros 0 (`scripts/drc_outside_macros.py`),
  tt setup and hold violations 0.

**Config:** copy `config/config.json` from `origin/base-optimized`, so the comparison stays fair:
- CLOCK_PERIOD 25, die 2300×1700, densities unchanged;
- antenna margins GRT/DRT 20 % and DRT_ANTENNA_REPAIR_ITERS 10;
- 3 × 1 KB macros in the corners (u_img.u_bank0 (60,1220) N, u_img.u_bank1 (1760,1220) FN,
  u_out_ram.u_bank0 (60,60) N).

Only `VERILOG_FILES` (add `psum_feeder.v`) and macro instance names may differ. Also take base-optimized's
`.github/workflows/flow.yml`, which caches the run on cancel too, so a slow run can resume with `from_step`.

**Gotchas:**
- Commit fa61abe's message contains the text `[flow]`. Check `git log -1 --format=%B | grep '\[flow\]'`
  before pushing a branch head, or you start a 4 h run by accident.
- Do not put `[flow]` in a commit message unless a full run is intended. Flows use the team's Actions minutes.
- Register SRAM outputs next to the macros (long macro-pin nets caused weight-stationary's antenna violation).
- If antenna is still 1 after routing, the margins above usually clear it. Routing is deterministic, so
  re-running the same netlist gives the same result.

---

## 6. What to deliver

1. Branch `ws-optimized`, pushed, `rtl-sim` green.
2. Experiment table in `docs/weight_stationary.md` (or a new `docs/ws_optimized.md`). One row per step:
   - #, change, SRAM KB;
   - ref cycles K=3 / K=16 / total;
   - flops / stdcell area / power (proxy or full);
   - kept or dropped, and why.
3. One clean full flow of the final combination: `ppa.md`, GLS log, metrics.
4. A new column in `docs/comparison.md` (base / pipeline / weight-stationary / base-optimized /
   ws-optimized). PPA marks are recomputed against the best of the five.
5. **A side-by-side decision: ws-optimized against base-optimized.**
   - Measured time, area, energy and power, and their ratios.
   - Time × area × energy as one combined number.
   - The PPA marks of each.
   - Risk notes: flow cleanliness, timing margin, test coverage.
   - A recommendation of which of the two to submit, and why.
