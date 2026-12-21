# Convolution accelerator stress review

**Base** — No wrong output, interface violation, hang or SRAM warning observed.

**Overlapped** — All checked outputs matched. One legal two-job sequence caused the supplied SRAM model to warn about a simultaneous read and write to the same address. Both RTL and the synthesized netlist reproduced it. The affected read feeds a discarded row, so this is an internal memory hazard with no demonstrated output corruption.

## Smallest collision found

Replay with Icarus 12.0 from the repository root.

```bash
python3 tests/codex/run.py icarus g_alias --out /tmp/alias-rtl
python3 tests/codex/run.py gate g_alias --out /tmp/alias-gates
```

[g_alias.in](g_alias.in) uses seeds 9943 and 17862, start delay 3000 and no stream stalls. Job 0 uses N=58, K=2, M=1, s=0 and the bottom-right tap. Job 1 uses N=16, K=2, M=1, s=0 and the top-left tap. Two jobs are necessary for this cross-job alias. A final partial 8-row tile can reach at most row N+6, making 58 the smallest N that can reach row 64. The second image and both kernels have minimum dimensions.

* At cycle 2,384 (23,835 ns), feeder 7 reads logical row 56+1+7=64, column 8. The 9-bit address in [overlapped/pixel_feeder.v, lines 68–77](../../rtl/overlapped/pixel_feeder.v#L68) truncates 32×16+2 to 2 in bank 0. The read enable checks the lane and shift only.
* [overlapped/input_side.v, lines 113–119 and 150–155](../../rtl/overlapped/input_side.v#L113) legitimately writes job 1 row 0, columns 8–11, to the same location through port 0. The busy check covers port 0. Feeder 7 uses port 1. Expected no alias, observed one [macro warning](../../sram/2kbyte_1rw1r_32x512_8.v#L74). [Replay evidence](evidence/alias.txt)
* The first job has 57 valid output rows. Row 63 is masked by [overlapped/output_writer.v, lines 81–90](../../rtl/overlapped/output_writer.v#L81). All 813 + 57 words matched [gold](g_alias.exp). Job 1 word 2 was `6b23db93` as expected. The base serialized the jobs without a warning.

**Suggested change** in the overlapped pixel feeder at line 75. Suppress requests outside the maximum physical image extent.

```verilog
assign rd_en = cmd_shift && (lane == 2'd0) && !image_row[6] && !cmd_col[6];
```

In a temporary copy, this removed the warning on the reproducer. The output file was byte-identical, including the 2,686 and 445 job cycle counts. Batch time remained 2,800 cycles. The guard was tested only on this RTL reproducer. No design files were edited.

## Tests and evidence

[generate.py](generate.py) writes every expected word through the course's `gold.write_test`. There are 33 main tests with 1,175 jobs and 128 [scale/shift tests](cross/) with 8,160 jobs. Each file stays within both bench limits. Independent loops cover all 735 legal N,K pairs and all 8,160 M,s pairs. They do not form a four-parameter Cartesian product.

| Run on each version | Coverage | Evidence |
|---|---:|---|
| Verilator 5.044, randomized initialization 7 | 161/161 tests, 9,335 jobs, 350,806 output words | [Per-test counters](evidence/verilator_7.csv) |
| Verilator 5.044, initialization 196613 | 33/33 main tests | [Repeat](evidence/verilator_196613.csv) |
| Icarus 12.0 with internal checks | 9/9 tests, 176 jobs | [Memory and interface](evidence/icarus.csv), [arithmetic and scan](evidence/icarus_math.csv) |
| Icarus 12.0 functional netlists | 4/4 tests, 7 jobs | [Gates](evidence/gates.csv), [matching plain RTL](evidence/plain.csv) |

All four gate cases had byte-identical course output files to plain Icarus RTL for their respective design. `g_carry` stresses the 33rd bit, `g_edges` changes configuration under stalls, `g_ring` crosses the 24-row boundary with K=5, and `g_alias` targets the collision. The simulator-specific random stall schedules differ. Reproduce the alias with Icarus.

### What actually happened

Counts below use Verilator seed 7 unless identified otherwise. [review.sv](review.sv) wraps the course bench, checks port demand before arbitration, follows accepted jobs, checks the packed kernel stream and compares every live PE pixel against the corresponding input byte before quantization. Both versions checked 95,191,897 live MAC inputs and 3,890,668 weight tokens without assertion failures.

| Risk and implementation | Tests | Measured evidence |
|---|---|---|
| 24-bit accumulation, unsigned product, half-up rounding and saturation in `rescale.v` | `halves_01`, `halves_17`, `clamp`, `cross/*`, `g_carry` | All 31 positive shifts tested one accumulator step below, on and above a tie. Across all files, 6,165 ties and 120 carries into bit 32 on valid column-zero samples. Peak sum 16,646,400 × 255 gives 4,244,832,000 before rounding. |
| Orientation, shadow capture, bottom feeder split at K=4/5 and drain timing | `scan`, `corners`, `grid_00` through `grid_14` | Central impulse exposes every K=16 coefficient. In `corners` the small and large bottom paths fired 1,024 and 10,068 times. Base first MAC overlapped final emit 8,484 times overall. |
| 24 image slots, late row release and partial input words in base `controller.v` and `input_side.v` | `mixed`, `starve`, `g_ring` | 725 row-24 and 359 row-48 starts. Slot sum reached 31 on 366 starts. Pending tails blocked 6,289 cycles. In `starve`, 13,134 cycles waited for rows partway through a kernel. |
| Base image port sharing and two-word circular weight queue | `corners`, `mixed`, `grid_*` | 12,691 denied fetches, 7,329 grants on port 0, 930,904 MACs with one weight word left and 9,630 reads of word 63. No underflow or oversubscribed port. |
| Two output bands, packing, final flush and skid register | `choke`, `small_widths`, `full_256` | In `choke` both input-ring and band credit blocked for 144,253 cycles, with 4,387 skid promotions and 420 stalled final-word cycles. All four hold counts and all eight width residues reached. |
| Overlapped kernel slots, job settings, queue turnover and SRAM conflicts | `mixed`, `overwrite`, `three_jobs`, `push_done` | 863 kernel write stalls, 12,701 output reads delayed by weight reads, 87,212 third-word writes. Three jobs outstanding for 342,888 cycles in `three_jobs`. One simultaneous queue push and done in `push_done`. |
| Overlapped 256-word ring and 16-bit absolute counts | `full_256`, `max_chain` | Exactly 256 completed words outstanding for 337 cycles. The 64-job chain sends 63,552 words, wraps the physical ring 248 times and crosses 32,767. A 16-bit wrap is unreachable within 64 jobs of at most 993 words. |
| Ready during work, held output stability, padding and completion | `g_edges`, `choke`, `small_widths`, `mixed` | Both versions encountered all four acceptance phases. In `choke` both streams were stalled together for 146,697 base and 275,000 overlapped cycles. The bench checks each word, unused output bytes and done ordering. |

### Sensitivity and limits

[mutate.py](mutate.py) changed one source at a time in temporary copies. **10/10 faults detected** by observable output differences under Icarus 12.0. Six base trials covered carry loss, truncation, shadow selection, early wrap, skid and stale weights. Four overlapped trials covered wrong kernel slot, padding, third word and scale leakage. [First actual and expected words, tests and RTL lines](evidence/mutations.csv)

This is simulation evidence. It cannot prove all pixel combinations or arbitrary stalls. The course applies reset once. An indefinitely blocked consumer cannot complete. No SDF timing, physical signoff, or silicon behavior during a same-address macro collision was tested.

## Reproduce

Run from the root with Python 3 and the simulator on PATH. Use a new directory for each `--out`. Omitting that option uses a temporary directory. The runner reports the known Icarus warning separately and fails on unexpected warnings, checker failures or failed assertions. For the SystemVerilog wrapper only, a temporary bench copy creates a falling reset edge at 1 ns, before the first clock. Plain RTL and gate runs use the original bench.

```bash
python3 tests/codex/generate.py
python3 tests/codex/generate.py --cross
python3 tests/codex/run.py fast --cross --out /tmp/conv-fast
python3 tests/codex/run.py fast --seed 196613
python3 tests/codex/run.py plain --cross --out /tmp/conv-plain
python3 tests/codex/run.py icarus g_alias g_edges g_ring g_carry small_widths halves_01 halves_17 clamp scan
python3 tests/codex/run.py gate
python3 tests/codex/mutate.py
```
