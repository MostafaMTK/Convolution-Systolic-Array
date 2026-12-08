`timescale 1ns/1ps
// =============================================================================
// controller.v  -  job phases (FSM) + the command sequencer that drives the array
// =============================================================================
//
// LAYER 1: JOB PHASES (a small FSM)
//
//    IDLE --start--> LOAD_KERNEL --> COMPUTE --> FINISH --> DONE
//     ^   (config      (K*K/4        (image words  (wait until  (done = 1
//     |    sampled)     words)        come in AND   last word    for one
//     |                               the array     sent)        cycle) --+
//     |                               computes)                           |
//     +-------------------------------------------------------------------+
//
//   ready = 1 only in IDLE (base rule), done = 1 only in DONE.
//   The image is loaded DURING compute: a kernel row starts as soon as the
//   image rows it reads are in the image ring (rows_done), so the first band
//   starts after about 9 image rows instead of after the whole image.
//
// LAYER 2: DATA MOVEMENT (one command per cycle, travelling with the data)
//   In COMPUTE the sequencer walks four nested loops and issues one command
//   per cycle. A command becomes a token in the array (weight_feeder.v) and a
//   pixel request in every row (pixel_feeder.v, bottom_feeder.v):
//
//     for each band       r0 = 0, 8, 16, ...   (8 output rows)
//       for each tile     c0 = 0, 8, 16, ...   (8 output columns)
//         kernel row u = 0         (len0 = roundup4(K+8) commands)
//           idx 0          : nothing         (keeps every read on cycle = f+1 mod 4)
//           idx 1..7       : shift            (fill the 8 pixels of the row)
//           idx 8..K+7     : shift + MAC with W[0][idx-8]
//         kernel rows u = 1 .. K-1 (len = roundup4(K) commands)
//           idx 0          : load + MAC W[u][0]   (x <- shadow: no refill)
//           idx 1..K-1     : shift + MAC W[u][idx]
//         'cap' rides on the v = 1 MAC, 'bot' on the v = 0 MAC (u < K-1)
//
//   Per tile: len0 + (K-1)*len cycles (K=3: 20, K=16: 264; base: 36, 384).
//   The first MAC of a tile has 'first' (start the sum from 0), the last has
//   'last' (sum is finished).
//
// ROOM IN THE OUTPUT BUFFER
//   A band may start only when the circular output buffer (1024 pixels) has
//   room for it:  end of the band (q) <= pixels already sent + 1024.
//   Kernel rows start only on a cycle that is a multiple of 4 (phase == 0),
//   so every pixel stream keeps the 4-cycle rhythm the feeders rely on.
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
    output     [9:0]  total_words,          // ceil(Wout^2/4)
    output     [1:0]  last_word_bytes,      // Wout^2 mod 4

    // ---- phase flags -------------------------------------------------------------
    output            load_kernel,
    output            load_image,
    output            out_active,           // COMPUTE or FINISH

    // ---- progress from the other blocks ------------------------------------------
    input             kernel_done,
    input             image_done,           // every image row is written
    input      [6:0]  rows_done,            // image rows 0 .. rows_done-1 are written
    output reg [6:0]  free_row,             // rows below this are no longer read
    input      [9:0]  words_sent,
    input             all_sent,

    // ---- one command per cycle (to weight_feeder and pixel_feeder 0) --------
    output reg        cmd_shift,
    output reg        cmd_mac,
    output reg        cmd_first,
    output reg        cmd_last,
    output reg        cmd_load,             // x <- shadow (kernel rows 1..K-1, v = 0)
    output reg        cmd_cap,              // shadow <- pixel below (v = 1)
    output reg        cmd_bot,              // bottom feeder reads row r0+u+8 (v = 0)
    output reg [7:0]  cmd_wi,               // weight index u*K + v
    output reg [6:0]  cmd_row,              // r0 + u  (feeder i adds i)
    output reg [6:0]  cmd_col               // column of the pixel shifted in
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
    assign load_image  = (state == S_COMPUTE);              // the input side stops at the last row
    assign out_active  = (state == S_COMPUTE) || (state == S_FINISH);
    assign done        = (state == S_DONE);

    always @* begin
        next_state = state;
        case (state)
            S_IDLE:        if (job_accept)  next_state = S_LOAD_KERNEL;
            S_LOAD_KERNEL: if (kernel_done) next_state = S_COMPUTE;    // image loads while computing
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
    // All registered: they settle a few cycles after acceptance (long before
    // they are used) and keep the multipliers off the I/O and SRAM paths.
    reg  [6:0]  kernel_words_r;                             // ceil(K*K/4), from cfg at accept
    reg  [6:0]  wout_r;                                     // N - K + 1
    reg  [11:0] out_pixels;                                 // Wout^2, up to 3969
    reg  [9:0]  total_words_r;                              // ceil(Wout^2/4)

    always @(posedge clk) begin
        if (job_accept)
            kernel_words_r <= ({4'd0, cfg_kernel_size} * {4'd0, cfg_kernel_size} + 9'd3) >> 2;
        wout_r        <= n - {2'b00, k} + 7'd1;
        out_pixels    <= wout_r * wout_r;
        total_words_r <= (out_pixels + 12'd3) >> 2;
    end

    assign kernel_words    = kernel_words_r;
    assign wout            = wout_r;
    assign total_words     = total_words_r;
    assign last_word_bytes = out_pixels[1:0];


    // =========================================================================
    // Layer 2: the command sequencer
    // =========================================================================
    reg [6:0] r0, c0;                       // tile position (multiples of 8)
    reg [4:0] u;                            // kernel row
    reg [5:0] idx;                          // position inside the kernel-row stream
    reg [7:0] wi;                           // weight index u*K + v
    reg [1:0] phase;                        // free-running cycle count mod 4

    // ---- row lengths (multiples of 4, see the header) --------------------------
    reg [5:0] len0, len;                    // kernel row 0 / kernel rows 1..K-1
    reg [5:0] kp7;                          // K + 7
    reg [4:0] km1;                          // K - 1
    always @(posedge clk) begin
        kp7  <= {1'b0, k} + 6'd7;
        km1  <= k - 5'd1;
        len0 <= ({1'b0, k} + 6'd11) & 6'b111100;         // roundup4(K + 8)
        len  <= ({1'b0, k} + 6'd3)  & 6'b111100;         // roundup4(K)
    end

    // ---- room for a new band in the circular output buffer -------------------
    // end of the band = min((r0 + 8) * Wout, Wout^2) <= pixels sent + 1024.
    // (r0 + 8) * Wout is kept as a running sum (no multiplier); the min is
    // taken in the compare, so Wout^2 is only read once it has settled.
    reg  [12:0] band_end;
    wire [12:0] room_end = {1'b0, words_sent, 2'b00} + 13'd1024;
    wire        room_ok  = (band_end <= room_end) || ({1'b0, out_pixels} <= room_end);

    wire row0     = (u == 5'd0);
    wire lastrow  = (u == km1);

    // ---- the image rows a kernel row reads are written ---------------------
    // kernel row u reads rows r0+u .. r0+u+7, and r0+u+8 for the shadows (u < K-1)
    wire [7:0]  rows_needed = {1'b0, r0} + {3'b000, u} + (lastrow ? 8'd8 : 8'd9);
    wire        rows_ok     = image_done || ({1'b0, rows_done} >= rows_needed);

    // Every kernel row starts on a cycle = 0 (mod 4); it waits there until its
    // image rows are in, and the first row of a band until the output buffer
    // has room for the band.
    wire row_start  = (idx == 6'd0);
    wire band_start = (c0 == 7'd0) && (u == 5'd0) && row_start;
    wire issue      = (state == S_COMPUTE) && !seq_done &&
                      (!row_start || (phase == 2'd0 && rows_ok && (!band_start || room_ok)));

    // ---- the command for this position ----------------------------------------
    wire row_end  = (idx == (row0 ? len0 : len) - 6'd1);
    wire is_shift = row0 ? (idx != 6'd0) && (idx <= kp7)      // fill 8 + slide K-1
                         : (idx != 6'd0) && (idx <  {1'b0, k}); // slide K-1 only
    wire is_mac   = row0 ? (idx >= 6'd8) && (idx <= kp7)
                         : (idx <  {1'b0, k});
    wire is_v0    = row0 ? (idx == 6'd8) : (idx == 6'd0);     // MAC with v = 0
    wire is_v1    = row0 ? (idx == 6'd9) : (idx == 6'd1);     // MAC with v = 1
    wire is_load  = !row0 && (idx == 6'd0);
    wire is_first = row0 && is_v0;
    wire is_last  = lastrow && is_mac && (idx == (row0 ? kp7 : {1'b0, km1}));
    wire is_cap   = is_v1 && !lastrow;      // next kernel row exists: copy window
    wire is_bot   = is_v0 && !lastrow;      // bottom feeder: fetch row r0+u+8
    wire [6:0] col = row0 ? (c0 + {1'b0, idx} - 7'd1)       // pixel shifted in now
                          : (c0 + {1'b0, idx} + 7'd7);

    wire last_tile_in_band = (c0 + 7'd8 >= wout_r);
    wire last_band         = (r0 + 7'd8 >= wout_r);

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            cmd_shift <= 1'b0;  cmd_mac <= 1'b0;  cmd_first <= 1'b0;  cmd_last <= 1'b0;
            cmd_load  <= 1'b0;  cmd_cap <= 1'b0;  cmd_bot   <= 1'b0;
            seq_done  <= 1'b0;
            phase     <= 2'd0;
        end else begin
            phase <= phase + 2'd1;

            // command outputs: a real command, or "do nothing"
            cmd_shift <= issue && is_shift;
            cmd_mac   <= issue && is_mac;
            cmd_first <= issue && is_first;
            cmd_last  <= issue && is_last;
            cmd_load  <= issue && is_load;
            cmd_cap   <= issue && is_cap;
            cmd_bot   <= issue && is_bot;

            if (job_accept) begin
                seq_done <= 1'b0;
            end else if (issue && row_end && lastrow && last_tile_in_band && last_band) begin
                seq_done <= 1'b1;                   // that was the job's last tile
            end
        end
    end

    // ---- rows the input side may overwrite ------------------------------------
    // After the sequencer leaves a band, its last commands still read the image
    // RAM for up to 10 cycles (feeder chain): free its rows 15 cycles later.
    reg [3:0] free_wait;
    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            free_wait <= 4'd0;
            free_row  <= 7'd0;
        end else if (job_accept) begin
            free_wait <= 4'd0;
            free_row  <= 7'd0;
        end else begin
            if (issue && row_end && lastrow && last_tile_in_band)
                free_wait <= 4'd15;
            else if (free_wait != 4'd0)
                free_wait <= free_wait - 4'd1;
            if (free_wait == 4'd1)
                free_row <= r0;                     // r0 of the band now running
        end
    end

    // loop counters and command fields (data, no reset needed)
    always @(posedge clk) begin
        // (r0 + 8) * Wout: 8 * Wout while loading the kernel, + 8 * Wout per band
        if (state != S_COMPUTE)
            band_end <= {3'd0, wout_r, 3'b000};
        else if (issue && row_end && lastrow && last_tile_in_band)
            band_end <= band_end + {3'd0, wout_r, 3'b000};

        if (job_accept) begin
            r0  <= 7'd0;  c0 <= 7'd0;  u <= 5'd0;  idx <= 6'd0;  wi <= 8'd0;
        end else if (issue) begin
            cmd_wi  <= wi;
            cmd_row <= r0 + {2'b00, u};
            cmd_col <= col;

            if (is_mac)
                wi <= is_last ? 8'd0 : wi + 8'd1;   // weights restart every tile

            if (row_end) begin
                idx <= 6'd0;
                if (lastrow) begin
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
