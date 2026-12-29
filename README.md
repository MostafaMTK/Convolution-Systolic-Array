# Convolution Systolic Array

**Try it in your browser: [open the explorer](https://mostafamtk.github.io/Convolution-Systolic-Array/pages/explorer/) or [start with the lesson](https://mostafamtk.github.io/Convolution-Systolic-Array/pages/base-lesson/)**

A small chip that does image convolution. We wrote it in Verilog and took it all the way to a final layout (GDS) on sky130, for our VLSI course (CMPG307, Fall 2026, team T01).

You give it an N×N image (up to 64×64) and a K×K kernel (up to 16×16), and it sends back the filtered image. Inside there's an 8×8 grid of small multiply-and-add units (PEs), so it works on 64 output pixels at the same time.

## See it running

This is the actual design going cycle by cycle. Click it to open the explorer and play with it yourself, no install needed. You can switch between the 5 designs we tried, click any block to see what it's doing, and look at the Verilog behind it

[![the explorer, stepping through the 8x8 array](docs/images/explorer.gif)](https://mostafamtk.github.io/Convolution-Systolic-Array/pages/explorer/)

If you're new to this stuff start with the lesson instead. It starts from "what is a word?" and builds up to a full job, following every pixel from the input to the RAMs to the array and back out

[![the lesson, following a job through the RAMs and feeders](docs/images/base-lesson.gif)](https://mostafamtk.github.io/Convolution-Systolic-Array/pages/base-lesson/)

(GitHub can't run these inside the readme so the gifs are just previews, click them for the real thing)

## How it works

- each PE owns one output pixel and keeps adding to it until the whole kernel is done, then the results move up and out from the top. This is called output stationary
- weights come in from the top and move down, pixels come in from the right and move left
- since every PE just keeps accumulating, a 16×16 kernel works the same way as a 3×3 one, it only takes longer. No splitting needed
- each PE also keeps a copy of the pixel from the PE below it, so the next kernel row can start right away. This one small register cut around 30% of the cycles
- the image keeps loading while the array is computing, so we only store 24 rows at a time and the whole chip needs just 3 KB of SRAM

The full story, with what we tried and what didn't work, is in the [design doc](docs/design.md).

## Results

We have two versions. The base one is the main design, and the overlapped one is the bonus: it can take a new job while still working on the current one.

| | Base | Overlapped (bonus) |
|---|---|---|
| Clock we set | 11.5 ns | 25 ns |
| Fastest it could go | 9.64 ns | 17.37 ns |
| Cycles on the reference test | 15,762 | 22,347 |
| Area | 1.221 mm² | 1.655 mm² |
| Power | 41.58 mW | 26.58 mW |
| SRAM | 3 KB | 6 KB |

For the base that's 0.152 ms and 6.32 µJ for the whole reference test.

Both pass DRC, LVS, XOR and antenna checks with 0 errors, and both pass all the course tests on the final netlist too. Timing is clean at the typical corner, which is the one we were graded on. The slow corner doesn't meet it at this clock, details are in the design doc.

And yes the bonus is slower than the base. It's built on our first design, and the optimizations we did later ended up saving more than overlapping did.

## Running it

You need Icarus Verilog 12. From the repo root:

```bash
scripts/sim.sh rtl tests/public              # simulate the base
scripts/sim.sh gls tests/public              # same tests on the final netlist
scripts/sim.sh rtl tests/public overlapped   # add "overlapped" for the bonus version
```

To build the layout again (takes a few hours) you need LibreLane 3.0.14:

```bash
librelane config/config.json
librelane config/config_overlapped.json
```

## What's where

| Folder | What's in it |
|---|---|
| `rtl/` | the Verilog, bonus version is in `rtl/overlapped/` |
| `tb/`, `tests/` | testbench and tests |
| `config/` | LibreLane settings |
| `final/`, `final_overlapped/` | final layouts, netlists and reports |
| `model/`, `scripts/` | the gold model we check against, and helper scripts |
| `verification/` | extra tests we wrote on top of the course ones ([more here](verification/README.md)) |
| `docs/` | design doc, [all the interactive pages](docs/pages/), and [how we picked the flow settings](docs/optimization/) |

The other designs we built are on their own branches: `base`, `base-optimized`, `pipeline`, `weight-stationary` and `ws-optimized`. The `archive/` branches are older versions and their full runs.

What we submitted is the [`submission`](../../tree/submission) tag (a756808). `main` is the same design, just with more docs.

## Team

- Mostafa Mohammed: input side
- Abdulrahman Jalal: controller and compute core
- Moslem Ahmed: feeders and RAMs
- Mariam Sameh: output side
