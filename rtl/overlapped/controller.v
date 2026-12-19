`timescale 1ns/1ps
// =============================================================================
// controller.v  -  OVERLAPPED version: three job stages + the command sequencer
// =============================================================================
//
// WHY THREE STAGES
//   In the base design one job owns the whole accelerator from its acceptance
//   to its done. Here a job moves through three stages, and each stage can
//   hold a DIFFERENT job at the same time (handout: Beyond the Base Design):
//
//     LOAD stage     kernel + image of job n+1 come in      (input_side)
//     COMPUTE stage  the array works on job n               (sequencer below)
//     OUTPUT stage   results of job n (and n-1) stream out  (output_side)
//
//   Each stage keeps its own copy of the configuration, so a job always uses
//   its own N, K, M, s:
//     LOAD    : l_n, l_k            sampled when the job is accepted
//     COMPUTE : c_n, c_k, ...       copied from LOAD when the job enters COMPUTE
//     OUTPUT  : tile_* registers    latched with every tile (see "tile info")
//               + a 2-entry job queue inside output_side (end word, last bytes)
//
// LOAD STAGE (FSM)
//
//    F_IDLE --accept--> F_KERNEL --> F_IMAGE --> F_WAIT --(COMPUTE takes it)--> F_IDLE
//    ready = 1 in F_IDLE: a new job is accepted as soon as the previous one has
//    been handed to COMPUTE, long before the previous done.
//
//   * Kernel: two slots in the kernel area of the output RAM (slot = job
//     parity), so job n+1's kernel loads while job n reads its own.
//   * Image: the image RAM holds one image (row R always at the same place).
//     Row R of job n+1 may be written only when job n no longer needs it:
//     rows below the current band (rel_row) are free; when COMPUTE is idle
//     every row is free. input_side holds in_ready low until then.
//
// COMPUTE STAGE
//   C_IDLE --take--> C_RUN --(last command)--> C_FLUSH (16 cycles) --> C_IDLE
//   take = LOAD has a job waiting in F_WAIT && COMPUTE idle && the output
//          queue has room (at most 2 jobs streaming out).
//   The sequencer is the one of the base design (four loops, one command per
//   cycle); C_FLUSH lets the last pixel reads leave the feeders before the
//   image rows are declared free.
//
// OUTPUT RING (absolute word numbers)
//   All jobs share one circular output buffer of 256 words. Every job gets the
//   next free stretch of it: its words are numbered from base = sum of the
//   word counts of the jobs before it (16-bit counters, they may wrap). The
//   writer and the output side use these absolute numbers, so job n+1's
//   results can be written while job n's are still being sent.
//   Room check before a band: last word of the band - words sent <= 256.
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

    // ---- LOAD stage -------------------------------------------------------------
    output            job_accept,           // the edge a job is accepted
    output reg [6:0]  l_n,                  // N of the job being loaded
    output     [6:0]  l_kernel_words,       // ceil(K*K/4)
    output     [10:0] l_image_words,        // ceil(N*N/4)
    output reg        l_slot,               // kernel slot of the job being loaded
    output            load_kernel,
    output            load_image,
    input             kernel_done,
    input             image_done,
    output            img_free_all,         // no job reads the image RAM
    output reg [6:0]  img_rel_row,          // rows below this are free

    // ---- COMPUTE stage ------------------------------------------------------------
    output reg        c_slot,               // kernel slot of the computing job
    output reg        cmd_shift,
    output reg        cmd_mac,
    output reg        cmd_first,
    output reg        cmd_last,
    output reg [7:0]  cmd_wi,               // weight index u*K + v
    output reg [6:0]  cmd_row,              // r0 + u  (feeder i adds i)
    output reg [6:0]  cmd_col,              // c0 + idx

    // ---- tile info: the tile whose results come out next --------------------
    output reg [6:0]  tile_r0,
    output reg [6:0]  tile_c0,
    output reg        tile_last_in_band,
    output reg        tile_last_band,
    output reg [6:0]  tile_wout,            // that tile's job: Wout ...
    output reg [9:0]  tile_total,           // ... word count ...
    output reg [15:0] tile_base,            // ... first absolute output word ...
    output reg [7:0]  tile_scale,           // ... and output rule M, s
    output reg [4:0]  tile_shift,

    // ---- OUTPUT stage -------------------------------------------------------------
    output            q_push,               // a job enters the output queue
    output     [15:0] q_end,                // its end word (absolute, exclusive)
    output     [1:0]  q_last_bytes,         // Wout^2 mod 4
    input      [15:0] sent_abs,             // output words transferred so far
    input             done                  // a job finished (from output_side)
);

    // =========================================================================
    // LOAD stage
    // =========================================================================
    localparam F_IDLE = 2'd0, F_KERNEL = 2'd1, F_IMAGE = 2'd2, F_WAIT = 2'd3;
    localparam C_IDLE = 2'd0, C_RUN    = 2'd1, C_FLUSH = 2'd2;

    reg  [1:0] fstate, next_fstate;
    reg  [1:0] cstate;
    reg  [4:0] l_k;
    reg  [7:0] l_scale;
    reg  [4:0] l_shift;
    reg  [1:0] o_count;                     // jobs in the output queue (0..2)
    reg        seq_done;                    // every command of the job issued
    reg  [4:0] flush;                       // C_FLUSH counter

    wire take = (fstate == F_WAIT) && (cstate == C_IDLE) && (o_count != 2'd2);

    assign job_accept  = (fstate == F_IDLE) && ready && start;
    assign load_kernel = (fstate == F_KERNEL);
    assign load_image  = (fstate == F_IMAGE);

    always @* begin
        next_fstate = fstate;
        case (fstate)
            F_IDLE:   if (job_accept)  next_fstate = F_KERNEL;
            F_KERNEL: if (kernel_done) next_fstate = F_IMAGE;
            F_IMAGE:  if (image_done)  next_fstate = F_WAIT;
            F_WAIT:   if (take)        next_fstate = F_IDLE;
            default:                   next_fstate = F_IDLE;
        endcase
    end

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            fstate <= F_IDLE;
            ready  <= 1'b0;                 // all handshake outputs are 0 in reset
            l_slot <= 1'b1;                 // the first job gets slot 0
        end else begin
            fstate <= next_fstate;
            ready  <= (next_fstate == F_IDLE);
            if (job_accept)
                l_slot <= ~l_slot;          // jobs alternate between the two slots
        end
    end

    // the configuration is sampled on the accepting edge only
    always @(posedge clk) begin
        if (job_accept) begin
            l_n     <= cfg_image_size;
            l_k     <= cfg_kernel_size;
            l_scale <= cfg_scale;
            l_shift <= cfg_shift;
        end
    end

    wire [8:0]  l_k_sq = l_k * l_k;
    wire [12:0] l_n_sq = l_n * l_n;
    assign l_kernel_words = (l_k_sq + 9'd3) >> 2;
    assign l_image_words  = (l_n_sq + 13'd3) >> 2;

    // =========================================================================
    // COMPUTE stage: configuration copy and derived numbers
    // =========================================================================
    reg  [6:0]  c_n;
    reg  [4:0]  c_k;
    reg  [7:0]  c_scale;
    reg  [4:0]  c_shift;
    reg  [15:0] c_base;                     // first absolute output word of the job
    reg  [15:0] next_base;                  // where the next job's output starts

    wire [6:0]  c_wout       = c_n - {2'b00, c_k} + 7'd1;
    wire [11:0] c_out_pixels = c_wout * c_wout;                // up to 3969
    wire [9:0]  c_total      = (c_out_pixels + 12'd3) >> 2;
    wire [5:0]  stream_len   = c_k + 6'd7;                       // fill (7) + MAC (K)
    wire [5:0]  period       = (stream_len + 6'd3) & 6'b111100;  // P: next multiple of 4

    // the job entering COMPUTE: its output numbers (computed from LOAD's copy)
    wire [6:0]  t_wout       = l_n - {2'b00, l_k} + 7'd1;
    wire [11:0] t_out_pixels = t_wout * t_wout;
    wire [9:0]  t_total      = (t_out_pixels + 12'd3) >> 2;
    assign q_push       = take;
    assign q_end        = next_base + {6'd0, t_total};
    assign q_last_bytes = t_out_pixels[1:0];

    always @(posedge clk) begin
        if (take) begin
            c_n     <= l_n;
            c_k     <= l_k;
            c_scale <= l_scale;
            c_shift <= l_shift;
            c_slot  <= l_slot;
            c_base  <= next_base;
        end
    end

    // =========================================================================
    // The command sequencer (as in the base design, on the COMPUTE copy)
    // =========================================================================
    reg [6:0] r0, c0;                       // tile position (multiples of 8)
    reg [4:0] u;                            // kernel row
    reg [5:0] idx;                          // position inside the kernel-row stream
    reg [7:0] wi;                           // weight index u*K + v
    reg [1:0] phase;                        // free-running cycle count mod 4

    // ---- room for a new band in the shared circular buffer (256 words) ------
    wire [12:0] band_end_px = ((r0 + 7'd8) * c_wout > c_out_pixels) ? c_out_pixels
                                                                    : (r0 + 7'd8) * c_wout;
    wire [15:0] band_end_w  = c_base + {5'd0, band_end_px[12:2]} + {15'd0, band_end_px[1:0] != 2'd0};
    wire [15:0] ahead       = band_end_w - sent_abs;           // words the ring must hold
    wire        room_ok     = (ahead <= 16'd256);

    wire band_start = (c0 == 7'd0) && (u == 5'd0) && (idx == 6'd0);
    wire issue      = (cstate == C_RUN) && !seq_done &&
                      (!band_start || (room_ok && phase == 2'd0));

    // ---- the command for this position ----------------------------------------
    wire is_shift = (idx < stream_len);
    wire is_mac   = (idx >= 6'd7) && is_shift;
    wire is_first = is_mac && (u == 5'd0)       && (idx == 6'd7);
    wire is_last  = is_mac && (u == c_k - 5'd1) && (idx == stream_len - 6'd1);

    wire last_tile_in_band = (c0 + 7'd8 >= c_wout);
    wire last_band         = (r0 + 7'd8 >= c_wout);

    // ---- released image rows --------------------------------------------------
    // When band r0 starts, rows below r0 are no longer needed by new commands;
    // commands of the previous band may still be reading them for a few
    // cycles, so the release waits 16 cycles.
    reg [6:0] rel_pending;
    reg [4:0] rel_wait;                     // 0: nothing pending
    assign img_free_all = (cstate == C_IDLE);

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            cmd_shift <= 1'b0;  cmd_mac <= 1'b0;  cmd_first <= 1'b0;  cmd_last <= 1'b0;
            cstate    <= C_IDLE;
            seq_done  <= 1'b0;
            flush     <= 5'd0;
            phase     <= 2'd0;
            o_count   <= 2'd0;
            next_base <= 16'd0;
            img_rel_row <= 7'd0;
            rel_wait  <= 5'd0;
        end else begin
            phase <= phase + 2'd1;

            // command outputs: a real command, or "do nothing"
            cmd_shift <= issue && is_shift;
            cmd_mac   <= issue && is_mac;
            cmd_first <= issue && is_first;
            cmd_last  <= issue && is_last;

            // jobs in the output queue: +1 when COMPUTE takes one, -1 at its done
            o_count <= o_count + {1'b0, take} - {1'b0, done};
            if (take)
                next_base <= next_base + {6'd0, t_total};

            // COMPUTE stage FSM
            case (cstate)
                C_IDLE: if (take) begin
                    cstate      <= C_RUN;
                    seq_done    <= 1'b0;
                    img_rel_row <= 7'd0;
                    rel_wait    <= 5'd0;
                end
                C_RUN: begin
                    if (issue && idx == period - 6'd1 && u == c_k - 5'd1 &&
                        last_tile_in_band && last_band)
                        seq_done <= 1'b1;           // that was the job's last command
                    if (seq_done) begin
                        cstate <= C_FLUSH;
                        flush  <= 5'd0;
                    end
                    // row release, 16 cycles after each band start
                    if (issue && band_start)
                        rel_wait <= 5'd16;
                    else if (rel_wait != 5'd0) begin
                        rel_wait <= rel_wait - 5'd1;
                        if (rel_wait == 5'd1)
                            img_rel_row <= rel_pending;
                    end
                end
                C_FLUSH: begin
                    flush <= flush + 5'd1;
                    if (flush == 5'd15)
                        cstate <= C_IDLE;
                end
                default: cstate <= C_IDLE;
            endcase
        end
    end

    // loop counters and command fields (data, no reset needed)
    always @(posedge clk) begin
        if (issue && band_start)
            rel_pending <= r0;                      // rows below r0: free in 16 cycles
        if (take) begin
            r0  <= 7'd0;  c0 <= 7'd0;  u <= 5'd0;  idx <= 6'd0;  wi <= 8'd0;
        end else if (issue) begin
            cmd_wi  <= wi;
            cmd_row <= r0 + u;
            cmd_col <= c0 + idx;

            if (is_mac)
                wi <= is_last ? 8'd0 : wi + 8'd1;   // weights restart every tile

            if (is_last) begin                      // the tile and ITS job's numbers
                tile_r0           <= r0;
                tile_c0           <= c0;
                tile_last_in_band <= last_tile_in_band;
                tile_last_band    <= last_band;
                tile_wout         <= c_wout;
                tile_total        <= c_total;
                tile_base         <= c_base;
                tile_scale        <= c_scale;
                tile_shift        <= c_shift;
            end

            if (idx == period - 6'd1) begin
                idx <= 6'd0;
                if (u == c_k - 5'd1) begin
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
