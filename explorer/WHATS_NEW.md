# What was added to the explorer, and how to bring it to the three new designs

This file is for whoever ports the explorer's new features to the three new versions of the
accelerator: **`pipeline`**, **`base-optimized`** and **`weight-stationary`**. Those branches hold
the designs' RTL; `multi-design-explorer` turns the explorer into a shell with one plug-in per
design (`explorer/src/designs/<id>/`, described by `DesignDef` in `src/designs/types.ts`).

- **Before:** `main` at `54a7ae8`. That is the explorer that `multi-design-explorer` started from.
- **After:** `main` at `0c99336`, "explorer: modes, detailed wiring, RTL-drawn logic views,
  memory view". It changes 43 files: +5111 lines, −257.

Everything below was built and tested against the **original (base) design** in `rtl/`. For each
step the guide says what is **shared** (shell code that works for any design) and what is
**per design** (code or data that knows one design's RTL and must be redone for each new one).

---

## What the explorer had before

The explorer at `54a7ae8` had these views:

- **Block diagram** (React Flow). Every signal of `conv_accel.v` was its own free-floating wire:
  93 wires, with names staggered along them. Clicking a connector showed the port lines.
- **Systolic array view**, with the PE card, the image and kernel maps, and the term-by-term
  breakdown of an output pixel.
- **Explainer column** (now, hover, tour, quiz, glossary), **Follow in code** (debugger probes)
  and the **waveform**.
- **Transport**: step, play, jump to events, timeline.

It had no simple/full modes, no chip-style wiring, no logic views of the blocks' insides, and no
view of what is inside the memories.

## What was added, in the order it was built

| # | Feature | Where to look |
|---|---------|---------------|
| 1 | Simple / Full modes | `store.ts`, `App.tsx`, `ui/Transport.tsx`, `views/ArrayView.tsx` |
| 2 | Calmer cables: one cable per connection, with a strip of signal dots | `views/Overview.tsx`, `views/CableTip.tsx`, `graph/overview.ts` |
| 3 | Detailed wiring: blocks as chip symbols, every signal a named pin and a wire, movable blocks | `graph/wiring.ts`, `views/Wiring.tsx` |
| 4 | Zoom and pan for SVG views | `ui/ZoomSvg.tsx` |
| 5 | Logic views drawn from the RTL, statement by statement, with named function groups | `logic/`, `tools/schematics.ts`, `views/LogicView.tsx` |
| 6 | Memory view: how 5 units move data through the RAMs, the memory word by word, every case | `memory/`, `views/MemoryView.tsx` |
| 7 | Fixes found on the way | listed in step 7 |

New tests: `coverage`, `wiring`, `rtlparse`, `schematic`, `logic` and `memory`. After this work
the suite has 184 passing and 1 skipped.

---

## Step 1: Simple and Full modes

**What it does.** A "Simple | Full" switch in the top bar. Simple is the default and is
remembered in `localStorage`. It shows only the essentials:
- the diagram and the array;
- the job picker;
- stepping and playing cycles.

Full brings back everything else: the explainer column, Follow in code, the waveform, the tour,
the quiz, the transport's "Jump to" filter, and the extra panels of the array view.

**How.**
- `store.ts` gains `mode` and `setMode`.
  - Switching to Simple closes the panels and remembers them; switching back to Full restores
    them.
  - `tourGo` switches to Full first.
- `App.tsx`, `Transport.tsx` and `ArrayView.tsx` hide their Full-only parts behind `mode === 'full'`.

**To port.** All of it is shared. On `multi-design-explorer`, re-apply the same `mode` gating to
that branch's `App.tsx`, `Transport.tsx`, `Waveform.tsx` and design `ArrayView`s.

## Step 2: Cables with a signal strip

**What it does.** The 93 free wires are replaced by **one cable per connection** (20 for the base
design).

- **The cable:**
  - coloured by the block that drives it;
  - thicker for more bits (2–6 px);
  - with an arrowhead at the receiver, and light flowing along it while data moves;
  - dashed when it carries only control signals.
- **The strip:** a small pill in the middle of each cable holds **one dot per signal**, lit when
  the signal is 1 or non-zero. Signals going back sit after a divider; ⇄ marks a handshake.
- **Hover:**
  - a dot shows a one-line tip;
  - the cable shows a compact card of up to 8 rows.
- **Clicks and drags:**
  - click a dot to open the signal's declaration;
  - click a connector to open the port lines, as before;
  - drag a cable to re-route it; double-click resets it.

**How.**
- `graph/overview.ts` gains `cableWidth(link)` and `stripOrder(link)`.
- `views/Overview.tsx`:
  - `Cable` and `SignalStrip` replace the per-signal edges;
  - `PortConnector` is drawn inside the block node, so it sits above the cables.
- `views/CableTip.tsx` holds `CableTip` (the small tooltip) and
  `showPorts(link, end, only?)`, which opens the port lines.

**To port.** All of it is shared, and it only reads `LINKS`, which every `DesignDef` already gives.

## Step 3: Detailed wiring: every signal a named pin and a wire

This is the biggest change to the block diagram. The old version showed wires but no ports on
the blocks, so you could not see which signal enters where.

**What it does.** A **"Detailed wiring"** checkbox in the diagram's legend; the setting is
remembered. When it is ticked, the diagram is redrawn:

- **Blocks as chip symbols.**
  - Every signal is a pin on the block's edge, with its name inside the block (buses as
    `name[n:0]`).
  - Control from the controller enters from the top, data runs sideways, and memory ports face
    their RAM.
- **Ribbons.** The wires of one connection run side by side as a **ribbon**: one centre path,
  each wire shifted by a fixed pitch (14 px), with mitred corners. The wires of a ribbon stay
  parallel and never cross each other, and the pins come from the same offsets, so pins and
  wires always line up.
- **Wire styles.**
  - A thin line is a 1-bit signal: blue-grey at 0, amber at 1.
  - A thick line with a slash is a bus.
  - The arrowhead marks the receiving pin.
- **Ribbon tags.** Each ribbon has a name tag, placed by `labelSpot` where it covers no other
  wire and no block.
- **Hover and click.**
  - Hovering a wire or a pin draws that wire bright on top of the others, without dimming the
    rest, and shows a one-line tip.
  - Clicking a pin opens its port line in `conv_accel.v`.
- **Movable blocks.**
  - Drag a block to move it: its pins and every attached ribbon re-route, snapping to a 10 px
    grid.
  - The positions are remembered, and **Reset layout** puts every block back.
  - Panning still works on the background.

**Missing connections found and added.** A new test compares the drawing with every port
connection in `conv_accel.v`. It found 5 signals that were never drawn; they are now in `LINKS`:
- `job_accept` → output writer;
- `job_accept` → output side;
- `total_words` → output side;
- `wt_rd_en` and `wt_rd_bank` → output side. The output side uses them to yield the shared read
  port.

**How.**
- `graph/wiring.ts` (pure functions):
  - the layout: `DBLOCKS` (a rectangle and a title position per block) and `DLINKS` (each
    link's two ends as `[block, side, coordinate]`, plus an optional `via` for the middle run);
  - the geometry: `centrePath` (Z or L shapes), `offsetPath`, `ribbon`, `WIRES`, `pinsOf`,
    `labelRect`, `labelSpot`, `bounds`;
  - moved blocks: `Offsets`, `rectOf`, `routeOf` and `wiresFor` re-route everything around
    dragged blocks;
  - checks: `problems()` and `totalCrossings()`.
- `views/Wiring.tsx` is a plain SVG, not React Flow. Wires and pins are memoized by their own
  lit and hover state; a cycle renders in under 1 ms in production.
- `store.ts` gains `wiring`, `setWiring`, `wiringPos`, `moveBlock` and `resetWiringPos`.

**Tests.**
- `tests/wiring.test.ts` checks:
  - no layout problems: pins a pitch apart and inside their side, labels clear of each other and
    of titles, ribbons around blocks, no folded middle runs;
  - every signal has a wire and two pins;
  - ribbons stay parallel;
  - name tags stay outside blocks;
  - the crossings stay at or below the tuned count (130);
  - a dragged block keeps its pins on its edge.
- `tests/coverage.test.ts` reads every instance in `conv_accel.v` and fails if a connected
  signal is not drawn at that block. It skips `clk` and `rst_n` (and the feeder chain
  `chain_*`) by name, and allows the controller's unused `k` output.

**To port: per design.**
- **The layout is hand-made per design.** Each design needs its own `DBLOCKS` and `DLINKS`. Move
  them into the plug-in, for example `designs/<id>/wiring.ts`, and have `graph/wiring.ts` take
  them as input.
  - `base-optimized` adds **`bottom_feeder.v`** and `weight-stationary` adds **`psum_feeder.v`**,
    so each needs a new block, its pins and its ribbons.
- **Workflow:**
  1. Write the layout.
  2. Run the wiring tests; `problems()` prints exactly what overlaps or folds.
  3. Fix the coordinates until the list is empty.
  4. Look at the drawing.
  5. Set the crossings threshold.
- **Coverage.** Point `coverage.test.ts` at each design's `conv_accel.v` and fix `LINKS` until no
  connection is missing. It is fast and catches missing wires right away.

## Step 4: Zoom and pan

`ui/ZoomSvg.tsx` is the SVG canvas shared by the detailed wiring, the logic views and the Memory
view:
- the wheel zooms toward the pointer (50% to the `maxIn` limit);
- dragging pans;
- the − / % / + buttons and the `+ − 0` keys zoom, and `0` fits;
- double-clicking the background fits.

In development, `window.__setView(box)` sets the view, which is handy for screenshots.

**To port.** Shared, as is.

## Step 5: Logic views drawn from the RTL

**What it does.** Each block's **Logic** button opens its RTL drawn as a schematic, **statement
by statement**, so the drawing and the code read the same.

| In the code | In the drawing |
|---|---|
| `input` / `output` | port flag |
| a `reg` assigned in a clocked `always` | D flip-flop: D, EN, clock triangle, reset value |
| `if (c) q <= d` | the register gets an EN pin |
| an `if` without `else` in a clocked block | that mux input reads "keep q" |
| `if` / `?:` | 2:1 mux (select from below) |
| `case` | one case mux, an input per label (`S_IDLE`, …) |
| `+ − × << >>` | arithmetic unit |
| `== != < ≤ > ≥` | comparator |
| `&& ‖ & \| ^ ! ~` | IEEE-91 AND, OR and XOR gates, inverter |
| `{a, b}` | concatenation bar |
| `x[3:0]` with a constant index | the bit range written on the wire |
| `x[8*i +: 8]` with a variable index | part-select box |
| an SRAM macro instance | a box with all its pins |

The view follows standard schematic practice:
- signals flow left to right;
- orthogonal wires, laid out by ELK (the `elkjs` layered algorithm), never pass through a symbol;
- a junction dot marks every branch;
- `clk` and `rst_n` are not drawn as wires;
- constants are written at the pins that use them.

It also has:
- **Net labels.** A named signal read in 3 or more places gets a small named flag at each reader
  instead of a long wire. This took the controller from 1,093 crossings to 15.
- **Loops.** The outer loop of an `always` block (`for b` in the RAMs, `for j` in the writer) is
  drawn once, in a frame, with an index picker; a nested loop is unrolled.
- **Function groups.** Elements are grouped in dashed, named frames, one per job the code does:
  for the PE, the token pipeline, the pixel register, multiply-accumulate and the result path.
- **Live values.** Registers show their value now and "→ next" after the clock edge, and muxes
  light the input they select.
- **Hover and click.** Hovering any element shows what it is, the exact code it came from, its
  line and its pin values; clicking opens the code.
- **Copies.** The PE, pixel feeder and rescaler views have an instance picker.

**How: four layers.**
1. **`logic/rtl/parse.ts`** reads the Verilog subset the RTL uses:
   - ANSI ports and a parameter;
   - `reg`, `wire`, `localparam` and `integer`;
   - `assign`, and `always` with `if`, `case` and `for`;
   - blocking and nonblocking assignments, and module instances.

   It keeps source positions so elements can quote their code. It does **not** read `generate`,
   so `conv_accel.v` and `pe_array.v` are not drawn: the array block opens the PE.
2. **`logic/rtl/schematic.ts`** turns a module into elements by symbolic execution of each
   `always` block.
   - Each register's next value becomes a mux tree; EN is extracted where it fits.
   - Every element records its `owner`, the signal of the code it helps build.
3. **`logic/rtl/evaluate.ts`** computes every element's value from the drawing itself, given
   its leaves: inputs, registers and SRAM outputs.
4. **`logic/bind.ts`** says which module each block opens (`LOGIC`) and where the leaves come
   from in the simulation:
   - `REGS` maps registers to the model's state;
   - `inputOverride` covers ports whose top-level net has another name, or that belong to one
     copy (a PE, a feeder, a column).

**Layout and data.**
- `tools/schematics.ts` (`npm run schematics`) lays each module out with ELK and writes
  `logic/gen/<module>.json`, which is committed.
  - It tries 6 strategies and keeps the one with the fewest crossings, bends and length, and
    straightens ELK's sub-pixel steps.
  - Run it after any change in `rtl/`.
- `logic/functions.ts` lists the function groups per file, as signal lists.
- `logic/Symbols.tsx` draws the symbols; `views/LogicView.tsx` is the view.

**Tests.**
- `tests/schematic.test.ts` is the important one. For every module, on two full jobs and several
  PE, feeder and rescaler copies:
  - each register's **next value computed from the drawing** must equal the simulation **one
    cycle later**;
  - each output port must carry the simulation's value.

  So the drawn logic is checked to be the logic that runs.
- `tests/logic.test.ts` checks that:
  - every port, register and assign is drawn;
  - every element has its code line and an explanation;
  - every element sits in a function group, and every listed signal exists;
  - no symbols overlap, wires are orthogonal and avoid symbols;
  - the committed layouts are up to date with the RTL.
- `tests/rtlparse.test.ts` checks that the reader handles every module.

**To port: per design.**
- **The reader, translator, evaluator, symbols, view and generator are shared.**
  - Make the generator take the design's RTL folder and write to `logic/gen/<design>/`.
  - Make `LogicView` load the active design's JSON.
- **Per design, you write two small files.**
  - **`bind.ts`:** which file each block opens, the `REGS` map to that design's model `State`,
    and its `inputOverride` cases. The schematic test tells you exactly which register or port
    is wrong.
  - **`functions.ts`:** that design's function groups. The logic test lists any element left
    outside a group.
- **Per design, check that the reader understands the RTL**, and extend it if a construct is
  new:
  - `pipeline` has the base module set but a different controller and RAM use;
  - `base-optimized` adds `bottom_feeder.v`;
  - `weight-stationary` adds `psum_feeder.v` and changes the PE.
- **Then:**
  1. Run `npm run schematics`.
  2. Run the tests.
  3. Look at each view. A busy module may need its net-label threshold or its groups adjusted.

## Step 6: The Memory view

**What it does.** A new top tab, **Memory**, walks through the five units that use the two RAMs:
1. input side → Image RAM and the kernel area;
2. pixel feeders ← Image RAM;
3. weight feeder ← kernel area;
4. output writer → output buffer;
5. output side ← output buffer → `out_data`.

Each scene reads **left to right in three parts**:
- **Where the data comes from or goes:**
  - the input side: the stream of words the host sends (kernel, then image, row-major, with
    word starts marked, so you see a word spanning two rows);
  - the feeders: the image with each feeder's pixel circled;
  - the weight feeder: the kernel;
  - the writer and the output side: the output image, with the current tile and this cycle's
    pixels.
- **The unit:** its input and output signals, and its key registers drawn large:
  - the input side's hold buffer, realigner and pending word;
  - each feeder's S0 → S1 → S2 stages and `word_q`;
  - the weight feeder's `word_q` and lane;
  - the writer's placement of a tile row across 3 words, and its pending word;
  - the output register and the port handshake.
- **The memory, word by word, with addresses:**
  - each row is one address with the bytes of bank 0 and bank 1, and what each word holds
    ("row 7, px 12–15", "wi 4–7", "word 23");
  - the window follows the unit;
  - this cycle's reads and writes are outlined, with written bytes filled in and tagged with the
    port and who made them.

The right column lists **every case** the unit handles, 35 in all. Each case:
- lights up when it is happening;
- shows how often it happens in the job;
- has an explanation and a link to its code;
- has **Show me**, which jumps to the next cycle it happens in.

When the current job has no instance of a case, a hint names a job that has one (for example:
host stalls are in job p5).

**How.**
- `memory/layout.ts` holds the address maps and the traffic:
  - `pixelLoc` and `pixelAt` for the image;
  - `weightLoc` for the kernel;
  - `outWordLoc` and `bufferSlot` for the output buffer;
  - `traffic(snapshot)`: every RAM access of the cycle, with the ports arbitrated as the chip
    arbitrates them.
- `memory/cases.ts` holds the 35 cases, each with an `active(snapshot)` read off the model's
  signals and a code anchor. `findCases(engine)` finds every cycle each case happens in.
- `memory/history.ts` makes one pass over the job: every access, who wrote each byte and when,
  and the activity per unit per cycle.
- `views/MemoryView.tsx` is the view; `store.ts` gains `memUnit` and `memFeeder`.

**Tests.** `tests/memory.test.ts` checks that:
- every image pixel and kernel weight sits where the maps say;
- every output word read from the buffer is the expected result;
- each write changes exactly its masked bytes on the next edge;
- every case points at a real line of the RTL;
- every case happens in at least one job.

The jobs used are p1–p6, an N = 17 stalling job and an N = 40 job.

**To port: mostly per design.**
- **Shared:** the scene layout, `ZoomSvg`, the memory-dump and image panels, the cases list and
  `history.ts`.
- **Per design:**
  - **`layout.ts`**: the address maps, and `traffic()` built from that design's signals.
    - `pipeline` has two kernel slots and an output ring with absolute word numbers.
    - `weight-stationary` loads weights differently.
    - Check each design's `image_ram.v` and `out_ram.v` comments, which describe the layout.
  - **`cases.ts`**: the cases each unit of that design handles. Overlapped jobs in `pipeline`
    add cases, for example loading the next job while one computes.
  - **The unit blocks** in `MemoryView.tsx` (`InputUnit`, `FeederUnit`, …), which read that
    design's registers. New units (`bottom_feeder`, `psum_feeder`) need their own scene, or a
    place in an existing one.
- **Workflow:**
  1. Port `layout.ts`, then make the memory tests pass (the layout and traffic tests first).
  2. Write the cases. "Every case happens in some job" tells you which need a special job.

## Step 7: Fixes found on the way

- **The "Logic view" button.** The block card's button never appeared, because it read a flag
  that no block set. It now uses `hasLogic`.
- **Key handlers** (`App.tsx`, `Transport.tsx`, `ZoomSvg.tsx`) no longer throw when a key event
  has no element target. They use `target.closest?.(…)`.
- **The logic view** forgets the hovered element when another block's logic opens. Before, it
  crashed.
- **Removed:**
  - the hand-drawn schematics (`logic/schematics.ts`, `logic/types.ts`);
  - the Yosys experiment. Only `elkjs` remains, as a dev dependency, used by
    `npm run schematics` and not loaded by the site.

---

## Porting checklist, per design

Order matters: each step's tests guide the next.

| | `pipeline` | `base-optimized` | `weight-stationary` |
|---|---|---|---|
| 1, 2, 4: modes, cables, zoom | shared: re-apply to the shell | same | same |
| 3: `coverage.test` against its `conv_accel.v`; fix `LINKS` | ☐ | ☐ (+ `bottom_feeder`) | ☐ (+ `psum_feeder`) |
| 3: detailed-wiring layout (`DBLOCKS`, `DLINKS`) and wiring tests | ☐ | ☐ | ☐ |
| 5: reader handles every module (`rtlparse.test`) | ☐ | ☐ | ☐ |
| 5: `bind.ts` + `functions.ts`; `npm run schematics`; schematic and logic tests | ☐ | ☐ | ☐ |
| 6: memory `layout.ts` + `traffic()`; memory layout and traffic tests | ☐ | ☐ | ☐ |
| 6: `cases.ts` and the unit blocks; "every case happens" | ☐ | ☐ | ☐ |
| Look at every view in the browser, at the fitted view and zoomed in | ☐ | ☐ | ☐ |

## Commands

```bash
npm --prefix explorer install
npm --prefix explorer test            # all tests
npm --prefix explorer run schematics  # re-lay the logic views after changing rtl/
npm --prefix explorer run dev         # http://localhost:5179 with the repo's launch config
```
