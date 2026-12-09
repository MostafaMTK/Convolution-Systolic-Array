# `controller.v`: explained

A self-contained briefing on `rtl/controller.v` in this repository, a 2-D
convolution accelerator in Verilog-2005 targeting sky130. It gives you
enough context to explain, review or modify the controller without reading
the rest of the design first. The full source is reproduced in the appendix.

---

## 1. Context: what the chip does

**Job:** convolve an N×N 8-bit image with a K×K 8-bit kernel ("valid"
convolution, no padding), then rescale each sum:

```
acc[r][c]  = Σ(u=0..K-1) Σ(v=0..K-1)  I[r+u][c+v] · W[u][v]
out[r][c]  = min( round(acc · M / 2^s), 255 )      (exact halves round up)
Wout       = N − K + 1                              (output is Wout × Wout)
```

Limits: N ≤ 64, K ≤ 16, M is 8 bits, s is 5 bits.

**I/O:** two 32-bit valid/ready streams, 4 pixels per word with the first
pixel in bits 7:0. The input stream carries ceil(K²/4) kernel words, then
ceil(N²/4) image words. The output stream carries ceil(Wout²/4) words, and
the unused bytes of the last word are 0.

**Block diagram (top = `rtl/conv_accel.v`, which contains only wiring):**

```
in_data ─► input_side ──kernel──► out_ram (kernel area, addr 128+)
               └──image (row-realigned)──► image_ram (2 banks: even/odd rows)

controller ──command──► weight_feeder ──token──► pe_array (8×8 PEs)
           └─command──► pixel_feeder 0 ─► 1 ─► … ─► 7 (each 1 cycle later)
                              │ pixels into the right edge of each row
pe_array ──results (top edge)──► rescale ×8 ──► output_writer ──► out_ram (ring buffer)
out_ram ──► output_side ──► out_data
```

**Dataflow in the array (output-stationary):** the array computes one 8×8
output tile at a time. PE(i,j) accumulates `out[r0+i][c0+j]`, where `(r0, c0)`
is the tile's top-left corner.

- A **token** `{weight, shift, mac, first, last}` enters all 8 PEs of row 0
  together and moves **down** one row per cycle.
- **Pixels** enter at column 7 of each row (one pixel feeder per row) and move
  **left** one PE per `shift`.
- Results move **up** a separate chain and leave from the top row, one tile
  row every 2 cycles.
- Row i runs exactly i cycles behind row 0. The token takes i cycles to reach
  row i, and pixel feeder i sees each command i cycles late through a
  register chain.

**What the controller is:** it is the single source of all compute activity.
During COMPUTE it emits **one command per cycle**. The weight feeder turns
each command into a token (after a 2-cycle SRAM fetch of the weight), and the
pixel feeders turn it into a pixel per row (also a 2-cycle fetch, plus the
i-cycle skew).

---

## 2. The two layers

| Layer | What it does |
|---|---|
| **1. Job state machine** | Phases of one job: IDLE → LOAD_KERNEL → LOAD_IMAGE → COMPUTE → FINISH → DONE → IDLE. Handles start/ready/done, samples the config, computes job constants. |
| **2. Command sequencer** | Active in COMPUTE. Four nested loops (band → tile → kernel row → position) that issue one command per cycle, with flow control against the output ring buffer and alignment to a 4-cycle rhythm. |

---

## 3. Ports

| Port | Dir | Width | Meaning |
|---|---|---|---|
| `clk`, `rst_n` | in | 1 | clock (rising edge); asynchronous active-low reset |
| `cfg_image_size` | in | 7 | N |
| `cfg_kernel_size` | in | 5 | K |
| `cfg_scale` | in | 8 | M |
| `cfg_shift` | in | 5 | s |
| `start` | in | 1 | job request; held high until accepted |
| `ready` | out reg | 1 | 1 exactly while in IDLE; 0 during reset |
| `done` | out | 1 | 1 for one cycle (state DONE) |
| `job_accept` | out | 1 | `IDLE && ready && start`, the accepting edge. Other blocks clear their per-job state on it. |
| `n`, `k`, `scale`, `shift` | out reg | 7/5/8/5 | config latched at `job_accept`, constant for the job |
| `wout` | out | 7 | N − K + 1 |
| `kernel_words` | out | 7 | ceil(K²/4) |
| `image_words` | out | 11 | ceil(N²/4) |
| `total_words` | out | 10 | ceil(Wout²/4), number of output words |
| `last_word_bytes` | out | 2 | Wout² mod 4 (0 means the last word is full) |
| `load_kernel` / `load_image` | out | 1 | state flags for `input_side` |
| `out_active` | out | 1 | COMPUTE or FINISH (`output_side` may send) |
| `kernel_done`, `image_done` | in | 1 | from `input_side` |
| `words_sent` | in | 10 | output words already transferred (from `output_side`) |
| `all_sent` | in | 1 | `words_sent == total_words` |
| `cmd_shift/mac/first/last` | out reg | 1 | the command's control bits (registered: 1-cycle latency after `issue`) |
| `cmd_wi` | out reg | 8 | weight index `u*K + v` |
| `cmd_row` | out reg | 7 | `r0 + u` (pixel feeder i adds i) |
| `cmd_col` | out reg | 7 | `c0 + idx` |
| `tile_r0`, `tile_c0` | out reg | 7 | the tile whose results come out next (to `output_writer`) |
| `tile_last_in_band`, `tile_last_band` | out reg | 1 | flags for that tile |

---

## 4. Layer 1: the job state machine

```
IDLE ──job_accept──► LOAD_KERNEL ──kernel_done──► LOAD_IMAGE ──image_done──►
COMPUTE ──seq_done──► FINISH ──all_sent──► DONE ──(1 cycle)──► IDLE
```

- States are 3-bit `localparam`s 0..5. `default` returns to IDLE.
- `next_state` is combinational (`always @*`, default "stay").
- `state` and `ready` are registered with the async reset:
  - On reset: `state = IDLE`, `ready = 0`. The handshake outputs must be 0
    during reset, so `ready` rises one cycle after reset is released.
  - Otherwise: `ready <= (next_state == S_IDLE)`. This makes `ready` a clean
    register output that equals "state is IDLE".
- `job_accept = (state == IDLE) && ready && start` is a valid/ready
  handshake on the job.
- **Config latch:** N, K, M, s are copied into `n`, `k`, `scale`, `shift`
  only on `job_accept` (no reset needed). The pins may change afterwards.
- **FINISH exists** because the commands end before the results do. The
  pipeline (feeders → array → rescale → writer) and the output stream still
  have work after the last command is issued.
- Flags: `load_kernel`, `load_image`, `out_active = COMPUTE || FINISH`,
  `done = (state == DONE)`.

---

## 5. Derived constants (combinational, from the latched config)

| Signal | Formula | Notes |
|---|---|---|
| `k_sq` (9 b) | K·K | ≤ 256 |
| `n_sq` (13 b) | N·N | ≤ 4096 |
| `wout` (7 b) | `n − {2'b00,k} + 1` | K zero-extended to 7 bits |
| `out_pixels` (12 b) | Wout² | ≤ 3969 |
| `kernel_words` | `(k_sq + 3) >> 2` | ceil(x/4) trick |
| `image_words` | `(n_sq + 3) >> 2` | |
| `total_words` | `(out_pixels + 3) >> 2` | |
| `last_word_bytes` | `out_pixels[1:0]` | x mod 4 |
| `stream_len` (6 b) | K + 7 | shifts per kernel row: 7 fill + K MAC |
| `period` P (6 b) | `(stream_len + 3) & 6'b111100` | round **up** to a multiple of 4 |

Bit tricks: `>> 2` is ÷4 (floor), so adding 3 first makes it a ceiling.
`& ...111100` clears the low 2 bits (round down to a multiple of 4), so adding
3 first makes it round up.

Examples: K=3 → stream_len 10, P 12. K=16 → stream_len 23, P 24. Per tile
there are K·P cycles (K=3: 36, K=16: 384).

---

## 6. Layer 2: the command sequencer

### 6.1 Loop state

```
for r0  = 0, 8, 16, …   while r0 < Wout      (band = 8 output rows)
  for c0 = 0, 8, 16, …  while c0 < Wout      (tile = 8 output columns)
    for u = 0 .. K-1                          (kernel row)
      for idx = 0 .. P-1                      (position in the row's stream)
        issue one command
```

Registers: `r0`, `c0` (7 b, multiples of 8), `u` (5 b), `idx` (6 b), `wi`
(8 b, running weight index), `phase` (2 b, free-running cycle count mod 4),
`seq_done`.

### 6.2 What command each position produces

| idx range | shift | mac | weight used | pixel column sent |
|---|---|---|---|---|
| 0 … 6 | 1 | 0 | – | c0 + idx (fills the 8 PEs of the row) |
| 7 … K+6 | 1 | 1 | W[u][idx−7] | c0 + idx |
| K+7 … P−1 | 0 | 0 | – | – (padding: keeps the 4-cycle rhythm) |

```verilog
is_shift = idx < stream_len;
is_mac   = idx >= 7 && is_shift;
is_first = is_mac && u == 0     && idx == 7;               // first MAC of the tile -> PEs start from 0
is_last  = is_mac && u == K-1   && idx == stream_len-1;    // last MAC of the tile  -> PEs output their sum
```

**Why 7 fill shifts work:** pixels move left one PE per shift. After shift
number `idx`, PE(i,j) holds column `c0 + j + (idx − 7)`. At `idx = 7 + v` it
holds `c0 + j + v`, which is exactly the pixel to multiply by `W[u][v]`. Pixel
feeder i streams image row `r0 + u + i`, so PE(i,j) gets
`I[r0+i+u][c0+j+v]`, which matches the formula.

**Weight index:** `wi` increments on every MAC and resets to 0 after
`is_last`, so within a tile it runs 0 … K²−1 = `u*K + v`. That is the order
the kernel arrives in, and the order `weight_feeder` reads it from `out_ram`
(kernel word `wi/4` at bank `(wi/4) mod 2`, address `128 + wi/8`, byte
`wi mod 4`).

### 6.3 Issue condition (flow control and rhythm)

```verilog
band_end   = min((r0 + 8) * wout, out_pixels);   // first output-stream pixel after this band
room_end   = words_sent * 4 + 1024;              // furthest pixel the ring buffer may hold
room_ok    = band_end <= room_end;
band_start = (c0 == 0) && (u == 0) && (idx == 0);
issue      = (state == COMPUTE) && !seq_done &&
             (!band_start || (room_ok && phase == 0));
```

- **Ring buffer room:** `output_writer` stores output pixels in final stream
  order (linear index `q = r*Wout + c`) in a 1024-pixel ring buffer in
  `out_ram` (256 words, word w at bank w[0], address w[7:1]). A band may
  start only if all of its pixels fit without overwriting pixels that
  `output_side` hasn't sent yet. Example: N=64, K=3 → Wout=62. Bands end at
  496, 992, 1488, …, so band 2 waits until `words_sent*4 ≥ 464`.
- **4-cycle rhythm (`phase == 0`):** a band starts only on a cycle ≡ 0 mod 4.
  Inside a band the sequencer never stalls, and every stream is P cycles long
  (a multiple of 4), so alignment is kept automatically. Stalls happen only at
  band starts, so only band starts need re-aligning.
- **Why the rhythm matters (pixel feeders):** every stream starts at column
  c0 (a multiple of 8, so byte lane 0) on a cycle ≡ 0 mod 4. A feeder reads
  SRAM only at lane 0, once per 4 pixels, so feeder i reads only on cycles
  ≡ i (mod 4). Only feeders i and i+4 can read in the same cycle. They always
  hit the **same** bank (rows R and R+4 have equal parity), but feeders 0–3
  use SRAM port 0 and feeders 4–7 use port 1 (`1rw1r` dual-port macros), so
  no read ever conflicts and no arbitration or stall logic exists.
  `weight_feeder` similarly reads one kernel word per 4 weights.

### 6.4 Registered outputs

**Control block (async reset):**
- `phase <= phase + 1` every cycle (wraps mod 4).
- `cmd_shift/mac/first/last <= issue && is_*`. When not issuing, all are 0,
  which is a bubble that downstream simply ignores.
- `seq_done`: cleared on `job_accept`. Set when issuing the job's final
  command (`idx == P−1 && u == K−1 && last_tile_in_band && last_band`).
  After that `issue` = 0 and the FSM goes to FINISH.

**Data block (no reset; guarded by the control bits):**
- On `job_accept`: `r0 = c0 = u = idx = wi = 0`.
- On `issue`:
  - `cmd_wi <= wi`, `cmd_row <= r0 + u`, `cmd_col <= c0 + idx`
  - if `is_mac`: `wi <= is_last ? 0 : wi + 1`
  - if `is_last`: latch `tile_r0 <= r0`, `tile_c0 <= c0`,
    `tile_last_in_band <= (c0 + 8 >= wout)`, `tile_last_band <= (r0 + 8 >= wout)`.
    `output_writer` uses these to place the 8 result rows of that tile and to
    raise `words_ready` when a band is complete.
  - Odometer advance: `idx` counts to P−1 then wraps and advances `u`. `u`
    wraps at K−1 and advances the tile: `c0 += 8`, or if it was the band's
    last tile, `c0 = 0` and `r0 += 8`.

### 6.5 Edge tiles

Tiles are always 8×8. When Wout is not a multiple of 8, the last tile of a
band or the last band computes positions outside the output (and the pixel
feeders may read wrapped or stale addresses for them). This is harmless:
`output_writer` masks out every pixel with row or column ≥ Wout.

---

## 7. Worked example: N = 12, K = 3

Wout = 10, out_pixels = 100, total_words = 25, last_word_bytes = 0,
kernel_words = 3, image_words = 36, stream_len = 10, P = 12.

Commands for one kernel row (P = 12):

| idx | 0–6 | 7 | 8 | 9 | 10 | 11 |
|---|---|---|---|---|---|---|
| shift | 1 | 1 | 1 | 1 | 0 | 0 |
| mac | 0 | 1 (v=0) | 1 (v=1) | 1 (v=2) | 0 | 0 |
| first | | if u=0 | | | | |
| last | | | | if u=2 | | |

`wi` over a tile: 0 1 2 | 3 4 5 | 6 7 8.

Whole job (2 bands × 2 tiles × 3 kernel rows × 12 = 144 issued commands, plus
any stall cycles at band starts):

| Command cycles | r0 | c0 | Output covered (real part) |
|---|---|---|---|
| 0–35 | 0 | 0 | rows 0–7, cols 0–7 |
| 36–71 | 0 | 8 | rows 0–7, cols 8–9 |
| 72–107 | 8 | 0 | rows 8–9, cols 0–7 (waits for room / phase 0) |
| 108–143 | 8 | 8 | rows 8–9, cols 8–9 → `seq_done` |

---

## 8. Invariants and assumptions to keep in mind when modifying

1. **One command per cycle, never stalled inside a band.** The feeders' no-
   conflict guarantee depends on streams being contiguous, starting at lane
   0, and starting on `phase == 0`.
2. **P must be a multiple of 4**, and c0 must be a multiple of 4 (it is a
   multiple of 8).
3. **The weight order** (`wi = u*K + v`, reset every tile) must match the
   kernel storage order in `out_ram`.
4. **`tile_*` registers change on each tile's `is_last`.** `output_writer`
   reads them while that tile's 8 result rows arrive.
5. **The `room_ok` check covers whole bands only**, and assumes one band (at
   most 8·Wout ≤ 504 pixels) always fits in 1024.
6. Data registers (`r0`, `c0`, `u`, `idx`, `wi`, `cmd_wi/row/col`, `tile_*`,
   config) have no reset by design. They are initialised on `job_accept` or
   only used when guarded by reset control bits.

---

## 9. Related files

| File | Relation to the controller |
|---|---|
| `rtl/conv_accel.v` | top: wires controller outputs to all blocks |
| `rtl/input_side.v` | uses `load_kernel/load_image`, sizes; returns `kernel_done/image_done` |
| `rtl/weight_feeder.v` | consumes `cmd_shift/mac/first/last/wi`; 2-cycle latency to the token |
| `rtl/pixel_feeder.v` | consumes `cmd_shift/row/col` (feeder 0 directly, others through the chain) |
| `rtl/pe.v`, `rtl/pe_array.v` | execute the tokens (first → start the sum at 0, last → emit the result) |
| `rtl/output_writer.v` | consumes `tile_*`, `wout`, `total_words`; produces `words_ready` |
| `rtl/output_side.v` | uses `out_active`, `total_words`, `last_word_bytes`; returns `words_sent/all_sent` |
| `tb/tb_conv_accel.v` | testbench for the whole accelerator |

---

## Appendix: full source of `rtl/controller.v`

```verilog
`timescale 1ns/1ps
// =============================================================================
// controller.v  -  job phases (FSM) + the command sequencer that drives the array
// =============================================================================
//
// LAYER 1: JOB PHASES (a small FSM)
//
//    IDLE --start--> LOAD_KERNEL --> LOAD_IMAGE --> COMPUTE --> FINISH --> DONE
//     ^   (config      (K*K/4       (N*N/4 words,   (issue all  (wait until  (done = 1
//     |    sampled)     words)       realigned)      commands)   last word   for one
//     +------------------------------------------------------------- sent)   cycle) --+
//
//   ready = 1 only in IDLE (base design), done = 1 only in DONE.
//
// LAYER 2: DATA MOVEMENT (one command per cycle, travelling with the data)
//   In COMPUTE the sequencer walks four nested loops and issues one command
//   per cycle. A command becomes a token in the array (weight_feeder.v) and a
//   pixel request in every row (pixel_feeder.v):
//
//     for each band       r0 = 0, 8, 16, ...   (8 output rows)
//       for each tile     c0 = 0, 8, 16, ...   (8 output columns)
//         for each kernel row  u = 0 .. K-1
//           for idx = 0 .. P-1                 (P = K+7 rounded up to a multiple of 4)
//             idx 0..6     : shift only         (fill the 8 pixels of the row)
//             idx 7..K+6   : shift + MAC with W[u][idx-7]
//             idx >= K+7   : nothing            (padding, keeps the 4-cycle rhythm)
//
//   Per tile: K * P cycles (K=3: 36, K=16: 384). The first MAC of a tile has
//   'first' (start the sum from 0), the last has 'last' (sum is finished).
//
// ROOM IN THE OUTPUT BUFFER
//   A band may start only when the circular output buffer (1024 pixels) has
//   room for it:  end of the band (q) <= pixels already sent + 1024.
//   Bands also start only on a cycle that is a multiple of 4 (phase == 0), so
//   every pixel stream keeps the 4-cycle rhythm the feeders rely on.
// =============================================================================
module controller (
    input             clk,
    input             rst_n,

    // ---- job interface (ports of the top module) ----------------------------
    input      [6:0]  cfg_image_size,       // N
    input      [4:0]  cfg_kernel_size,      // K
    input      [7:0]  cfg_scale,            // M
    input      [4:0]  cfg_shift,            // s
    input             start,
    output reg        ready,
    output            done,

    // ---- job constants for the other blocks ----------------------------------
    output            job_accept,           // the edge the job is accepted
    output reg [6:0]  n,                    // N, K, M, s held for the whole job
    output reg [4:0]  k,
    output reg [7:0]  scale,
    output reg [4:0]  shift,
    output     [6:0]  wout,                 // N - K + 1
    output     [6:0]  kernel_words,         // ceil(K*K/4)
    output     [10:0] image_words,          // ceil(N*N/4)
    output     [9:0]  total_words,          // ceil(Wout^2/4)
    output     [1:0]  last_word_bytes,      // Wout^2 mod 4

    // ---- phase flags -------------------------------------------------------------
    output            load_kernel,
    output            load_image,
    output            out_active,           // COMPUTE or FINISH

    // ---- progress from the other blocks ------------------------------------------
    input             kernel_done,
    input             image_done,
    input      [9:0]  words_sent,
    input             all_sent,

    // ---- one command per cycle (to weight_feeder and pixel_feeder 0) --------
    output reg        cmd_shift,
    output reg        cmd_mac,
    output reg        cmd_first,
    output reg        cmd_last,
    output reg [7:0]  cmd_wi,               // weight index u*K + v
    output reg [6:0]  cmd_row,              // r0 + u  (feeder i adds i)
    output reg [6:0]  cmd_col,              // c0 + idx

    // ---- the tile whose results come out next (to output_writer) ------------
    output reg [6:0]  tile_r0,
    output reg [6:0]  tile_c0,
    output reg        tile_last_in_band,
    output reg        tile_last_band
);

    // =========================================================================
    // Layer 1: the job FSM
    // =========================================================================
    localparam S_IDLE        = 3'd0,
               S_LOAD_KERNEL = 3'd1,
               S_LOAD_IMAGE  = 3'd2,
               S_COMPUTE     = 3'd3,
               S_FINISH      = 3'd4,
               S_DONE        = 3'd5;

    reg  [2:0] state, next_state;
    reg        seq_done;                    // every command of the job issued

    assign job_accept  = (state == S_IDLE) && ready && start;
    assign load_kernel = (state == S_LOAD_KERNEL);
    assign load_image  = (state == S_LOAD_IMAGE);
    assign out_active  = (state == S_COMPUTE) || (state == S_FINISH);
    assign done        = (state == S_DONE);

    always @* begin
        next_state = state;
        case (state)
            S_IDLE:        if (job_accept)  next_state = S_LOAD_KERNEL;
            S_LOAD_KERNEL: if (kernel_done) next_state = S_LOAD_IMAGE;
            S_LOAD_IMAGE:  if (image_done)  next_state = S_COMPUTE;
            S_COMPUTE:     if (seq_done)    next_state = S_FINISH;
            S_FINISH:      if (all_sent)    next_state = S_DONE;
            S_DONE:                         next_state = S_IDLE;
            default:                        next_state = S_IDLE;
        endcase
    end

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            state <= S_IDLE;
            ready <= 1'b0;                  // all handshake outputs are 0 in reset
        end else begin
            state <= next_state;
            ready <= (next_state == S_IDLE);
        end
    end

    // the configuration is sampled on the accepting edge only
    always @(posedge clk) begin
        if (job_accept) begin
            n     <= cfg_image_size;
            k     <= cfg_kernel_size;
            scale <= cfg_scale;
            shift <= cfg_shift;
        end
    end

    // ---- numbers that follow from the configuration --------------------------
    wire [8:0]  k_sq       = k * k;                         // up to 256
    wire [12:0] n_sq       = n * n;                         // up to 4096
    wire [11:0] out_pixels = wout * wout;                   // up to 3969

    assign wout            = n - {2'b00, k} + 7'd1;
    assign kernel_words    = (k_sq + 9'd3) >> 2;
    assign image_words     = (n_sq + 13'd3) >> 2;
    assign total_words     = (out_pixels + 12'd3) >> 2;
    assign last_word_bytes = out_pixels[1:0];

    wire [5:0]  stream_len = k + 6'd7;                      // fill (7) + MAC (K)
    wire [5:0]  period     = (stream_len + 6'd3) & 6'b111100; // P: next multiple of 4

    // =========================================================================
    // Layer 2: the command sequencer
    // =========================================================================
    reg [6:0] r0, c0;                       // tile position (multiples of 8)
    reg [4:0] u;                            // kernel row
    reg [5:0] idx;                          // position inside the kernel-row stream
    reg [7:0] wi;                           // weight index u*K + v
    reg [1:0] phase;                        // free-running cycle count mod 4

    // ---- room for a new band in the circular output buffer -------------------
    wire [12:0] band_end = ((r0 + 7'd8) * wout > out_pixels) ? out_pixels
                                                             : (r0 + 7'd8) * wout;
    wire [12:0] room_end = {words_sent, 2'b00} + 13'd1024;
    wire        room_ok  = (band_end <= room_end);

    wire band_start = (c0 == 7'd0) && (u == 5'd0) && (idx == 6'd0);
    wire issue      = (state == S_COMPUTE) && !seq_done &&
                      (!band_start || (room_ok && phase == 2'd0));

    // ---- the command for this position ----------------------------------------
    wire is_shift = (idx < stream_len);
    wire is_mac   = (idx >= 6'd7) && is_shift;
    wire is_first = is_mac && (u == 5'd0)      && (idx == 6'd7);
    wire is_last  = is_mac && (u == k - 5'd1)  && (idx == stream_len - 6'd1);

    wire last_tile_in_band = (c0 + 7'd8 >= wout);
    wire last_band         = (r0 + 7'd8 >= wout);

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            cmd_shift <= 1'b0;  cmd_mac <= 1'b0;  cmd_first <= 1'b0;  cmd_last <= 1'b0;
            seq_done  <= 1'b0;
            phase     <= 2'd0;
        end else begin
            phase <= phase + 2'd1;

            // command outputs: a real command, or "do nothing"
            cmd_shift <= issue && is_shift;
            cmd_mac   <= issue && is_mac;
            cmd_first <= issue && is_first;
            cmd_last  <= issue && is_last;

            if (job_accept) begin
                seq_done <= 1'b0;
            end else if (issue) begin
                // advance the four loops: idx -> u -> c0 -> r0
                if (idx == period - 6'd1) begin
                    if (u == k - 5'd1) begin
                        if (last_tile_in_band && last_band)
                            seq_done <= 1'b1;       // that was the job's last tile
                    end
                end
            end
        end
    end

    // loop counters and command fields (data, no reset needed)
    always @(posedge clk) begin
        if (job_accept) begin
            r0  <= 7'd0;  c0 <= 7'd0;  u <= 5'd0;  idx <= 6'd0;  wi <= 8'd0;
        end else if (issue) begin
            cmd_wi  <= wi;
            cmd_row <= r0 + u;
            cmd_col <= c0 + idx;

            if (is_mac)
                wi <= is_last ? 8'd0 : wi + 8'd1;   // weights restart every tile

            if (is_last) begin                      // tell the writer which tile ends
                tile_r0           <= r0;
                tile_c0           <= c0;
                tile_last_in_band <= last_tile_in_band;
                tile_last_band    <= last_band;
            end

            if (idx == period - 6'd1) begin
                idx <= 6'd0;
                if (u == k - 5'd1) begin
                    u <= 5'd0;
                    if (last_tile_in_band) begin
                        c0 <= 7'd0;
                        r0 <= r0 + 7'd8;            // next band
                    end else begin
                        c0 <= c0 + 7'd8;            // next tile in the band
                    end
                end else begin
                    u <= u + 5'd1;                  // next kernel row
                end
            end else begin
                idx <= idx + 6'd1;
            end
        end
    end

endmodule
```
