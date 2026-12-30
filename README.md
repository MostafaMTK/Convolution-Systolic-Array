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

## How we tested it

Every expected output comes from the course's gold model (`model/gold.py`), and a test passes only if every output word of every job matches. Both versions pass all of these:

- **Course tests** (`tests/`): 6 public, 1 reference and 8 of our own (Wout = 1, K = 2 with N = 64, odd N, scale edges, stalls, back-to-back jobs), in RTL and on the final netlist.
- **Verification tests** (`verification/`): hard, random and aimed collision tests, about 25,500 jobs in RTL, plus short versions of the hardest cases on the final netlist. What each one targets and how to run them is in [`verification/`](verification/README.md).
- **Stress tests**: 54 more corner-case tests covering arithmetic limits, exact halves, probe kernels, geometry, handshake stalls, long job sequences and random jobs. They also had to finish with 0 SRAM warnings and 0 interface errors. Results: 54 / 54 in RTL, and 69 / 69 on the netlist together with the course tests.

## Resources

### Tools

| To do this | You need |
|---|---|
| Operating system | **Ubuntu 24.04 LTS**, natively or under WSL2 on Windows. On WSL, keep the repo in the Linux home folder (`~/`), not under `/mnt/c/`, or the tools run much slower |
| Run the simulations | Icarus Verilog **12.0**, the grading version (`sudo apt-get install -y iverilog` gives 12.0 on Ubuntu 24.04), Python 3 (standard library only), and the sky130A PDK for the cell and SRAM models (it comes with LibreLane, or see [simulation only](#simulation-only-no-librelane)) |
| Build the layout again | LibreLane **3.0.14**, installed with Nix (steps below). The first flow run also downloads the sky130A PDK (open_pdks `8afc834`) into `~/.ciel`, where the simulations find it |
| Run the extra tests in `verification/` | Verilator 5.044, `g++` and `make` (Verilator is about 500× faster than Icarus here) |
| Open the interactive pages | any browser ([details](docs/pages/README.md)) |

### Installing LibreLane

1. Install Nix with the FOSSi Foundation's binary cache, so the tools are downloaded instead of built from source. Copy the first six lines together, they are one command:

   ```bash
   curl --proto '=https' --tlsv1.2 -fsSL https://artifacts.nixos.org/nix-installer \
     | sh -s -- install --no-confirm --extra-conf "
   extra-substituters = https://nix-cache.fossi-foundation.org
   extra-trusted-public-keys = nix-cache.fossi-foundation.org:3+K59iFwXqKsL7BNu6Guy0v+uTlwsxYQxjspXzqLYQs=
   extra-experimental-features = nix-command flakes
   "
   echo 'export NIX_BUILD_SHELL=bash' >> ~/.bashrc
   ```

   Then close every terminal and open a new one. Don't install Nix with `apt`, because that version is outdated.

2. Download LibreLane 3.0.14:

   ```bash
   cd ~
   git clone --branch 3.0.14 https://github.com/librelane/librelane
   ```

### Simulation only (no LibreLane)

If you only want to run the simulations, get the PDK with `ciel`, the tool LibreLane uses for it:

```bash
sudo apt-get install -y pipx && pipx ensurepath     # then open a new terminal
pipx install ciel
ciel enable --pdk-family sky130 8afc8346a57fe1ab7934ba5a6056ea8b43078e71
```

This puts the same PDK version in `~/.ciel`, where `scripts/sim.sh` looks for it.

### Machine

The simulations run on any laptop. Only the layout flow needs a strong machine:

- **CPU:** LibreLane uses every core it can get; fewer cores just make it slower.
- **Run time:** a full LibreLane run takes about 2.5–5 hours.
- **Memory:** a run peaks at about **10 GB of RAM** in the final timing step (8 corners at once, about 1.2 GB each), and about 4 GB in detailed routing. Gate-level simulation needs about 1 GB. With 16 GB, run only one flow at a time.
- **Disk:** Ubuntu, Nix and LibreLane take about 10 GB. The clone is about 1.2 GB, because the final layouts are in the repo, and each full LibreLane run folder adds about 4.5–6 GB.

## Running it

From the repo root:

```bash
scripts/sim.sh rtl tests/public              # simulate the base
scripts/sim.sh gls tests/public              # same tests on the final netlist
scripts/sim.sh rtl tests/public overlapped   # add "overlapped" for the bonus version
```

Use `tests/team` or `tests/ref` instead of `tests/public` for the other course tests. The script prints PASS or FAIL for each test, with the cycle count of each job. It looks for the PDK in `~/.ciel`; if yours is somewhere else, set `PDK=/path/to/sky130A` first.

To build the layout again, enter LibreLane's environment first, then run the flow from the repo root. The first `nix-shell` takes about 10 minutes because it downloads all the tools; later starts take seconds:

```bash
cd ~/librelane && nix-shell                     # enter the LibreLane environment
cd <path to this repo>
librelane config/config.json                    # base
librelane config/config_overlapped.json         # overlapped (bonus)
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
