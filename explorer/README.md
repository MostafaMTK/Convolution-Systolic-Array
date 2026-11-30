# conv_accel explorer

An interactive page that teaches how this project's convolution accelerator works. It runs a
cycle-accurate TypeScript copy of `../rtl/` in the browser: you can pick a job, step clock by
clock, watch data move through the 8 × 8 systolic array, hover wires to read their values,
and open the Verilog of any block.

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

`src/sim/model.ts` mirrors each RTL module, register by register. `tests/model.test.ts`
compares it with an iverilog run of the real RTL, on every cycle, for the top-level ports,
the internal buses, the controller state and every register of all 64 PEs:

```bash
npm run traces     # iverilog + the sky130 SRAM models -> traces/*.vcd (p1..p2 by default)
bash tools/trace.sh public/p1 public/p2 public/p3 public/p4 public/p5
npm test           # model vs traces, and engine outputs vs the gold model for p1..p6
```

**If you change the RTL, update `src/sim/model.ts` and run the traces and the tests again.**

The testbench port (`src/sim/driver.ts`) uses its own random numbers for stalls, so a test with
stalls (p5) stalls on different cycles than in iverilog. The protocol and the outputs are the
same. The model-vs-trace test drives the model with the trace's own inputs, so it is exact.

## Layout

| Path | Content |
|---|---|
| `src/sim/` | the RTL model (`model.ts`, `state.ts`), testbench driver, engine (history, events), jobs |
| `src/graph/overview.ts` | blocks, wires and plain-language descriptions of the block diagram |
| `src/views/` | block diagram, systolic array, code panel, waveform |
| `src/ui/` | transport bar, job picker |
| `tests/` | model vs iverilog traces, engine vs gold model |
| `tools/trace.sh` | writes the reference traces |
