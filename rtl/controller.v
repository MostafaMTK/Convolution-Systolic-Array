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
    output reg [6:0]  cmd_col               // c0 + idx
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
    // band_end = min((r0 + 8) * Wout, Wout^2), kept as a running sum (no multiplier)
    reg  [12:0] band_end;
    wire [12:0] band_end_next = band_end + {3'd0, wout_r, 3'b000};
    wire [12:0] room_end = {1'b0, words_sent, 2'b00} + 13'd1024;
    wire        room_ok  = (band_end <= room_end);

    wire band_start = (c0 == 7'd0) && (u == 5'd0) && (idx == 6'd0);
    wire issue      = (state == S_COMPUTE) && !seq_done &&
                      (!band_start || (room_ok && phase == 2'd0));

    // ---- the command for this position ----------------------------------------
    wire is_shift = (idx < stream_len);
    wire is_mac   = (idx >= 6'd7) && is_shift;
    wire is_first = is_mac && (u == 5'd0)      && (idx == 6'd7);
    wire is_last  = is_mac && (u == k - 5'd1)  && (idx == stream_len - 6'd1);

    wire last_tile_in_band = (c0 + 7'd8 >= wout_r);
    wire last_band         = (r0 + 7'd8 >= wout_r);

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
        // end of the first band, set while loading (Wout is settled by then)
        if (state != S_COMPUTE)
            band_end <= ({3'd0, wout_r, 3'b000} > {1'b0, out_pixels}) ? {1'b0, out_pixels}
                                                                     : {3'd0, wout_r, 3'b000};
        else if (issue && idx == period - 6'd1 && u == k - 5'd1 && last_tile_in_band)
            band_end <= (band_end_next > {1'b0, out_pixels}) ? {1'b0, out_pixels} : band_end_next;

        if (job_accept) begin
            r0  <= 7'd0;  c0 <= 7'd0;  u <= 5'd0;  idx <= 6'd0;  wi <= 8'd0;
        end else if (issue) begin
            cmd_wi  <= wi;
            cmd_row <= r0 + u;
            cmd_col <= c0 + idx;

            if (is_mac)
                wi <= is_last ? 8'd0 : wi + 8'd1;   // weights restart every tile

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
