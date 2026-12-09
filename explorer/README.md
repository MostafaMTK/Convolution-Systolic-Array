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

Two modes, switched in the top bar (the choice is remembered):

- **Simple** (the default): the block diagram and the systolic array, choosing and running a
  job, stepping through cycles. Nothing else.
- **Full**: everything below as well: the explainer column, Follow in code, the waveform, the
  guided tour, the quiz, and the extra panels of the array view.

- **Block diagram**: every block of the design's `conv_accel.v`. Each connection is one cable, coloured by
  the block that drives it and thicker for more bits, with light flowing along it while data
  moves. The strip of dots in its middle has one dot per signal (lit when the signal is 1 or
  non-zero; signals going back after the divider); ⇄ marks a handshake. Hover a dot for that
  signal, the cable for a short list; click a dot for its declaration; drag a cable to move it.
  Each block has `</>` (its code) and **Logic**.
- **Detailed wiring** (checkbox on the block diagram): every signal of every connection drawn
  out. Each block is a chip symbol: one pin per signal on its edge, named inside the block (buses
  as `name[n:0]`). The controller's commands leave its bottom edge and enter the blocks from the
  top; data runs sideways; memory ports face their RAM. The wires of one connection run side by
  side as a ribbon with its name on a tag. A thin line is a 1-bit signal, a thick line with a
  slash is a bus, the arrowhead marks the receiving pin, and bright means active this cycle.
  Hover a wire or pin to light it end to end (with a one-line tip); click a pin for its port
  line in `conv_accel.v`, a wire for its declaration. Drag a block to move it: its pins and
  ribbons follow, the place is remembered, and Reset layout puts every block back. Scroll to
  zoom, drag the background to pan, `0` to fit.
  The ribbon geometry is in `src/graph/wiring.ts`, each design's block placement in
  `src/designs/<id>/wiring.ts`; `tests/wiring.test.ts`
  checks that pins and labels never overlap, ribbons go around blocks, and the number of
  crossings stays at the tuned value.
- **Logic view** (Logic on a block): the block's RTL drawn as a schematic, statement by
  statement, so the drawing and the code read the same. Every port is a flag, every register
  assigned in a clocked block is a D flip-flop (D, EN, clock triangle, reset value), every
  `if`/`?:` a 2:1 mux and every `case` a case mux, every operator an arithmetic unit,
  comparator or gate (IEEE-91 shapes), `{a, b}` a concatenation. `if (c) q <= d` gives the
  register an EN pin; a mux input that keeps the register's value says "keep q". A named
  signal read in 3 or more places is drawn with net labels (small named flags) instead of a
  wire across the page; wires that branch have junction dots. Values are live: registers show
  their value now and after the next clock edge, muxes light the selected input. Hover
  anything for what it is, its exact line of code and its values; click it to open the code.
  Elements that do one job sit in a dashed, named frame (for the PE: token pipeline, pixel
  register, multiply-accumulate, result path); the groups are listed in
  `src/designs/<id>/functions.ts` by the signals they build, named after the code's own section
  comments where it has them. Hover a frame's name for what the group does; click it for its
  lines of code.
  Loops (`for b` in the RAMs, `for j` in the writer) are drawn once in a frame, with the index
  picked above; PEs, feeders and rescalers have an instance picker.
  How it works: `src/logic/rtl/parse.ts` reads the Verilog, `schematic.ts` turns each
  statement into elements, `evaluate.ts` computes every value from the drawn elements (the
  leaves come from the simulation, `src/logic/bind.ts`), and `tools/schematics.ts` lays each
  module out with ELK (`npm run schematics -- <id>`, writes `src/logic/gen/<id>/*.json`; run it
  after changing that design's `rtl/`). Each design lists its logic views, function groups and
  simulation bindings in `src/designs/<id>/logic.ts` and `functions.ts`. `tests/schematic.test.ts` checks that every register's next value
  computed from the drawing equals the simulation one cycle later, for every module;
  `tests/logic.test.ts` that every port, register and assign is drawn, every element has its
  line of code, symbols don't overlap, wires are orthogonal and go around symbols, and the
  layouts are up to date with the RTL.
- **Memory** (designs that have one): how data moves through the two RAMs, one unit at a time (input side, pixel
  feeders, weight feeder, output writer, output side). Each scene reads left to right in
  three parts: where the data comes from (the stream the host sends, the image, the kernel,
  the output image), the unit with its input and output signals and its key registers drawn
  large (the input side's hold buffer and pending word, the feeders' and weight feeder's
  word_q and lane, the writer's pending word, the output register), and the memory word by
  word with its addresses (bank 0 and bank 1 bytes, and what each word holds), or the same
  the other way round for the units that read. The memory is also drawn as it is laid out:
  the Image RAM as the image (row R in bank R mod 2, 16 words per row, word boundaries every
  4 pixels), the kernel area of the output RAM as the K x K kernel (4 weights per word), and
  the circular output buffer as its 256 slots, beside the output image as the buffer holds it.
  Each cycle's reads and writes are lit on the words they touch (written bytes per the byte
  mask), with the port and who made them; a card shows the unit's registers (the input side's
  realigner and the writer's placement of a tile row across 3 words are drawn byte by byte).
  The right column lists every case the unit handles, lit when it happens, with "Show me" to
  jump to the next cycle it happens in. Hover any cell for its value, its bank/address/byte
  and who wrote it when. Code: `src/memory/` (address maps, traffic, cases, write history);
  `tests/memory.test.ts` checks that every pixel, weight and output word sits where the maps
  say, that each write changes exactly its masked bytes, and that every case happens in some
  job.
- **Systolic array**: the 64 PEs with their registers, the tokens moving down, the pixels
  moving left and the sums moving up, the pixel feeders, and a PE card.
- **Explainer, Follow in code, waveform, tour, quiz** (Full mode): see the sections of the
  code panel and the left column; `F` toggles Follow in code.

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
| `src/graph/wiring.ts` | the detailed-wiring geometry: pins, ribbons, name tags, layout checks |
| `src/logic/` | the logic views: RTL reader, code-to-schematic translator, evaluator, symbols, generated layouts (`gen/<id>/`) |
| `src/memory/` | the memory view (base design): address maps, per-cycle traffic, cases, write history |
| `tools/schematics.ts` | lays out a design's logic views (`npm run schematics -- <id>`) |
| `src/views/` | block diagram, systolic array, code panel, waveform |
| `src/ui/` | transport bar, job picker |
| `tests/` | model vs iverilog traces, engine vs gold model |
| `tools/trace.sh` | writes the reference traces of one design to `traces/<id>/` |
