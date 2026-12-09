# conv_accel explorer

An interactive page that teaches how this project's convolution accelerator works. It runs a
cycle-accurate TypeScript copy of the RTL in the browser: you can pick a job, step clock by
clock, watch data move through the 8 × 8 systolic array, hover wires to read their values,
and open the Verilog of any block.

It holds four versions of the accelerator, one per folder of `../designs/`. Pick one with the
design menu in the header, or with `?design=<id>` in the URL:

| id | Design | What changes |
|---|---|---|
| `base` | Base (the root `rtl/`) | output-stationary array; kernel, image, compute and output run one after the other |
| `pipeline` | Pipeline | the same datapath, but the next job loads while the current one computes and drains |
| `base-optimized` | Base optimized | the image streams into a row ring while the array computes; shadow pixels, drain through acc, a word out every cycle |
| `weight-stationary` | Weight stationary | each PE keeps a weight; psums walk a snake through the 64 PEs while pixels flow the other way |

```bash
cd explorer
npm install
npm run dev        # http://localhost:5173
npm run build      # static site in dist/ (open with any static server)
```

## Views

- **Block diagram**: every block of `rtl/conv_accel.v` and the wires between them. Hover a
  wire for its signals and live values. Click it to see the line where the wire is declared.
  Click the connector where a wire meets a block to see where that block connects it: the port
  lines of its instance in `conv_accel.v` (or the chip's port list, for the host ends).
  Click a block for an explanation; `</>` opens its source.
- **Systolic array**: the 64 PEs with their registers, the tokens moving down, the pixels
  moving left and the sums moving up. Also: the pixel feeders, the input image with the pixels
  being multiplied, the kernel weights in use, and a per-PE breakdown of the MAC.
- **Explainer** (left column, "Explain"): what happens in the current cycle, block by block,
  with job progress and PE utilisation. Hover anything (a block, a wire, a port pin, a PE, an
  image pixel, a kernel weight, a waveform signal, a line of code) for a detailed explanation.
  Underlined terms open the glossary. "Start the guided tour" walks through a whole job in 10
  steps; "Check yourself" asks you to predict the next clock edge.
- **Follow in code** (`F`): the code panel follows the simulation like a debugger. ▶ marks a
  line that runs on the coming clock edge, ● a line that is true now, with the values it uses.
  Probes are in `src/explain/probes.ts`; for the 64 PEs it follows the selected PE.
- **Wires**: every signal of `conv_accel.v` is its own wire, running side by side with the
  others between the same two blocks. A data word is a hollow pipe (thicker for more bits, light
  flowing when data moves); an address, bank, mask or count is a slim lane; each control bit is
  a thin line, bright when 1. Wires going back point back; ⇄ marks a handshake. Zoomed in, each
  wire shows its name (and its value further in). Hover a wire to explain it, click it to see
  its declaration, drag it to move its group (double-click puts it back). Hover a connector for
  the instance's port names.
- **Transport and waveform**: play, step (← →), jump between events (Shift + ← →), scrub
  along a timeline coloured by phase, and read the main wires as a logic analyser shows them.

## How the simulation stays faithful to the RTL

Each design's `src/designs/<id>/model.ts` mirrors its RTL modules, register by register.
`tests/model.test.ts` compares every design with an iverilog run of its own RTL
(`../designs/<id>/rtl`), on every cycle of p1..p6, for the top-level ports, the internal buses,
the controller state and the registers of all 64 PEs (the list is `src/designs/<id>/checks.ts`):

```bash
for d in base pipeline base-optimized weight-stationary; do npm run traces -- $d; done
npm test           # models vs traces, engine outputs vs the gold model, diagram ports, code probes
```

**If you change a design's RTL, update its `model.ts` and run its traces and the tests again.**

The testbench port (`src/sim/driver.ts`) uses its own random numbers for stalls, so a test with
stalls (p5) stalls on different cycles than in iverilog. The protocol and the outputs are the
same. The model-vs-trace test drives the model with the trace's own inputs, so it is exact.

## Layout

| Path | Content |
|---|---|
| `src/designs/<id>/` | one design: model and state, trace checks, block diagram (`blocks.ts`), code probes, tour, narration, array view |
| `src/designs/active.ts` | the list of designs and the one selected |
| `src/sim/` | testbench driver, engine (history, events), jobs, SRAM model |
| `src/graph/overview.ts` | how a block diagram is drawn |
| `src/views/` | block diagram, systolic array, code panel, waveform |
| `src/ui/` | transport bar, job picker |
| `tests/` | model vs iverilog traces, engine vs gold model |
| `tools/trace.sh` | writes the reference traces of one design to `traces/<id>/` |
