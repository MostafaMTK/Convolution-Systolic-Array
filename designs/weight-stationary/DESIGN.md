# Weight-stationary variant

Same top-level ports, protocol, memories (6 KB: 2 × 2 KB image RAM, 2 × 1 KB
output RAM) and flow configuration as the base design. Only the dataflow
changes: **each PE keeps a weight; pixels and partial sums move.**

## Mapping

* The kernel is cut into 8 × 8 chunks: one for K ≤ 8 (zero-padded), four for
  K = 9..16 with (u0, v0) ∈ {(0,0), (0,8), (8,0), (8,8)}.
* The partial sums follow a **snake** through all 64 PEs: row 0 right-to-left,
  down, row 1 left-to-right, … Snake position s = 8i + p holds W[u0+i][v0+p].
* Array row i gets the pixels of image row r + u0 + i from its own edge
  feeder; they move along the row **opposite** to the psums, both one PE per
  cycle (Kung's W1 scheme). A psum meets a new pixel at every hop, so after
  the 8 PEs of row i it has added W[u0+i][v0..v0+7] · I[r+u0+i][m+v0..m+v0+7].
  After 64 PEs it holds output (r, m) summed over the whole chunk.
* W1 uses each PE on every other cycle only, so two output rows (r and r+1,
  streams A and B) are interleaved cycle by cycle: **one output per cycle**.
* K ≤ 4 (**split mode**): only 4 kernel rows exist, so the snake is cut into
  two halves of 32 PEs (PE(4,7) takes a fresh psum from the right edge,
  PE(3,7) delivers one). Each half computes its own pair of rows: **two
  outputs per cycle**.
* K > 8: the four chunks of a row pair run back to back. Chunks 0..2 leave
  their psums (≤ 56 × 24 b per stream) in the output RAM; the next chunk feeds
  them back into the snake start, so every addition across chunks is done in
  the array. Chunk 3 goes to rescale and the output buffer.

## PE

`p_q <= p_in + w_act · x_q`, `x_q <= x_in`. A shadow weight `w_sh` is loaded by
weight tokens {w, tag} that travel the snake (a PE takes the token with tag 0
and passes the others with tag − 1), so the next chunk loads while the current
one computes. A `swap` bit travels with the psums one slot ahead of a new
chunk and copies `w_sh` into `w_act` exactly when the wave passes. Valid and
final bits travel with each psum. 66 flip-flops per PE.

## Feeders and memories

* The image RAM outputs are registered next to the macros (short macro-pin nets, antenna and timing).
* **Pixel feeders** (one per row): each has a local clock restarted by a
  start pulse that is passed from feeder to feeder 8 cycles later (the time a
  psum needs to cross a row). Two words per stream (current / next) let each
  feeder read the image RAM at its **own fixed phase**: feeders 0..3 use port
  0, 4..7 port 1, and each owns 2 of the 8 phases, so reads never collide.
* **Weight feeder**: reads the kernel (stored row-aligned by the input
  realigner: chunk row = exactly 2 words) and emits one token per cycle.
* **Psum feeder**: 0 for chunk 0, else the stored psum (port 1, priority).
* **Output writer**: psums of chunks 0..2 → psum area; final psums → rescale
  (one per half) → packed into words per stream → byte-masked writes into the
  circular output buffer (one write channel per bank).
* Output RAM layout: 0..127 output ring (1024 pixels), 128..159 kernel,
  160..215 psums (stream A in bank 0, stream B in bank 1).

## Scheduling

A *segment* = one row pair (four rows in split mode) × one chunk, lasting
L = 2(Wout + 7) cycles rounded up to a multiple of 8 (min 24; min 88 for
K > 8 so the next chunk's weights load and psums return in time). Segments
run back to back; the controller decides each one 20 cycles ahead (feeder
start), and waits only for the output-buffer room check or the weight load.
