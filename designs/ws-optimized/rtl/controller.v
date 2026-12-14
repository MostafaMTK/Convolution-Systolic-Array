`timescale 1ns/1ps
// =============================================================================
// controller.v  -  job phases (FSM) + the segment sequencer of the WS array
// =============================================================================
//
// LAYER 1: JOB PHASES
//    IDLE --start--> LOAD_KERNEL --> COMPUTE --> FINISH --> DONE
//   ready = 1 only in IDLE, done = 1 only in DONE.
//   The image streams in DURING COMPUTE (ws-optimized A3): it goes into a ring
//   of 28 rows (image_ram.v), and a segment starts only when the rows it reads
//   are written. Leaving LOAD_KERNEL also starts loading kernel chunk 0 into
//   the shadow weights (weight_feeder.v).
//
// LAYER 2: SEGMENTS
//   A SEGMENT computes two output rows (r, r+1) with one 8x8 kernel chunk:
//     K <= 8 : one segment per row pair  (chunk 0 = the whole kernel)
//     K >  8 : four segments per row pair, chunks ci = 0..3
//              (u0, v0) = (0,0), (0,8), (8,0), (8,8); chunks 0..2 leave their
//              psums in SRAM, chunk 3 is final (rescale + output).
//   A segment lasts L cycles (a multiple of 8): psum slot j = 0 .. L-1 enters
//   the snake at cycle T + j; stream b = j mod 2, output column m = j / 2;
//   slots with m >= Wout are empty (the last pixels of the rows still pass).
//       L = 2*(Wout + 7) rounded up to a multiple of 8, at least 24
//           (at least 88 for K > 8: the next chunk's 64 weights load during
//            a segment, and a psum must be back in SRAM before it is needed)
//
// TIMELINE OF ONE SEGMENT (decision at cycle X, a multiple of 8)
//   X+1        start pulse to pixel feeder 0 (its local clock tc = 0 at X+2)
//   X+16       command: swap slot (empty psum with sw = 1, enters at T - 1)
//   X+17 + j   command for slot j (psum_feeder: enters the snake at T + j,
//              T = X + 20); K > 8: start loading the next chunk at X+17
//   The next decision may come L cycles after this one (back to back).
//
// SPLIT MODE (K <= 4)
//   The snake is cut into two halves of 32 PEs (pe_array.v): a segment then
//   computes FOUR output rows, r and r+1 in the first half, r+2 and r+3 in
//   the second (2 outputs per cycle). Pixel feeders 4..7 start together with
//   feeder 0 (conv_accel.v), and the second half gets its own valid bits.
//
// A segment starts only if:
//   * the shadow weights of its chunk are loaded (weight feeder idle),
//   * every image row it reads is written: rows r+u0 .. r+u0+8 (split mode:
//     r .. r+6), as far as they exist (rows_done), and
//   * for a final segment: the circular output buffer has room for its rows:
//     min((r+r_step)*Wout, Wout^2) <= pixels already sent + 1024
//     (512 for K > 8: the output macro then also holds the psums, out_ram.v).
//
// FREE ROWS (for the image ring)
//   A segment decided at X has its pixel feeders reading until about
//   X + 57 + L (feeder 7 starts 56 cycles after feeder 0). Decisions are at
//   least L apart, so only the last ceil(57/L)+1 decided segments can still
//   read. The oldest of them gives free_row = its first output row r; all rows
//   it and the newer ones read are >= r. (A margin is kept: 1 older segment
//   for L >= 72, 2 for L >= 40, else 3.)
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
    output            job_accept,
    output reg [6:0]  n,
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
    input      [6:0]  rows_done,            // image rows 0 .. rows_done-1 are written
    output reg [6:0]  free_row,             // rows below this are no longer read
    output            init,                 // writer counters: job start, settling
    input      [9:0]  words_sent,
    input             all_sent,

    // ---- weight feeder -------------------------------------------------------
    output reg        wl_start,
    output reg [1:0]  wl_ci,
    input             wl_busy,

    // ---- pixel feeder 0: segment start -----------------------------------------
    output reg        fd_start,
    output reg [6:0]  fd_ra,                // r + u0
    output reg [1:0]  fd_v0w,               // v0 / 4

    // ---- psum feeder: one command per cycle ------------------------------------
    output reg        cmd_b,
    output reg [5:0]  cmd_m,
    output reg        cmd_rd,
    output reg        cmd_sw,

    // ---- stream of the psum leaving the snake this cycle --------------------
    output            parity,
    output            split,                // K <= 4: two half snakes
    output            big                   // K > 8: four kernel chunks
);

    // =========================================================================
    // Layer 1: the job FSM
    // =========================================================================
    localparam S_IDLE        = 3'd0,
               S_LOAD_KERNEL = 3'd1,
               S_COMPUTE     = 3'd3,
               S_FINISH      = 3'd4,
               S_DONE        = 3'd5;

    reg  [2:0] state, next_state;
    wire       seq_done;

    assign job_accept  = (state == S_IDLE) && ready && start;
    assign load_kernel = (state == S_LOAD_KERNEL);
    assign load_image  = (state == S_COMPUTE);
    assign out_active  = (state == S_COMPUTE) || (state == S_FINISH);
    assign done        = (state == S_DONE);

    always @* begin
        next_state = state;
        case (state)
            S_IDLE:        if (job_accept)  next_state = S_LOAD_KERNEL;
            S_LOAD_KERNEL: if (kernel_done) next_state = S_COMPUTE;
            S_COMPUTE:     if (seq_done)    next_state = S_FINISH;
            S_FINISH:      if (all_sent)    next_state = S_DONE;
            S_DONE:                         next_state = S_IDLE;
            default:                        next_state = S_IDLE;
        endcase
    end

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            state <= S_IDLE;
            ready <= 1'b0;
        end else begin
            state <= next_state;
            ready <= (next_state == S_IDLE);
        end
    end

    always @(posedge clk) begin
        if (job_accept) begin
            n     <= cfg_image_size;
            k     <= cfg_kernel_size;
            scale <= cfg_scale;
            shift <= cfg_shift;
        end
    end

    // ---- numbers that follow from the configuration --------------------------
    // All registered (ws-optimized A2): kernel and image word counts are taken
    // from cfg at acceptance (needed in the very next cycles); Wout, Wout^2 and
    // the word total settle a few cycles later, long before COMPUTE. This keeps
    // the multipliers off the in_ready / SRAM / segment-decision paths.
    reg  [6:0]  kernel_words_r;
    reg  [10:0] image_words_r;
    reg  [6:0]  wout_r;
    reg  [11:0] out_pixels;                                 // Wout^2, up to 3969
    reg  [9:0]  total_words_r;

    always @(posedge clk) begin
        if (job_accept) begin
            kernel_words_r <= ({4'd0, cfg_kernel_size} * {4'd0, cfg_kernel_size} + 9'd3) >> 2;
            image_words_r  <= ({6'd0, cfg_image_size} * {6'd0, cfg_image_size} + 13'd3) >> 2;
        end
        wout_r        <= n - {2'b00, k} + 7'd1;
        out_pixels    <= wout_r * wout_r;
        total_words_r <= (out_pixels + 12'd3) >> 2;
    end

    assign wout            = wout_r;
    assign kernel_words    = kernel_words_r;
    assign image_words     = image_words_r;
    assign total_words     = total_words_r;
    assign last_word_bytes = out_pixels[1:0];

    assign     big     = (k > 5'd8);                       // four kernel chunks
    assign     split   = (k <= 5'd4);                      // two half snakes
    wire [6:0] r_step  = split ? 7'd4 : 7'd2;              // output rows per segment
    wire [7:0] l_raw   = ({1'b0, wout} + 8'd7 + 8'd3) & 8'hFC;  // (Wout+7) rounded up to 4
    wire [7:0] l_round = {l_raw[6:0], 1'b0};                // 2*(...): multiple of 8
    wire [7:0] seg_len = (big && l_round < 8'd88)  ? 8'd88 :
                         (!big && l_round < 8'd24) ? 8'd24 : l_round;

    // =========================================================================
    // Layer 2: the segment sequencer
    // =========================================================================
    reg  [2:0] phase;                       // free-running cycle count mod 8
    assign parity = phase[0];

    // next segment to decide
    reg  [6:0] nx_r;                        // first output row of the pair
    reg  [1:0] nx_ci;                       // chunk
    wire       seg_left = (nx_r < wout);
    wire       nx_final = !big || (nx_ci == 2'd3);

    // the decided segment waiting to start, and the current one
    reg        pending;
    reg  [4:0] pend_cnt;
    reg  [6:0] pd_r, cur_r;
    reg  [1:0] pd_ci, cur_ci;
    reg        cur_valid;
    reg  [7:0] j;                           // slot of the current segment

    // ---- room for the final rows in the circular output buffer -------------
    // pair_end = (nx_r + r_step) * Wout as a running sum (no multiplier)
    reg  [12:0] pair_end;
    wire [12:0] band_step = split ? {4'd0, wout, 2'b00} : {5'd0, wout, 1'b0};  // r_step * Wout
    wire [12:0] band_end = (pair_end > {1'b0, out_pixels}) ? {1'b0, out_pixels} : pair_end;
    wire [12:0] room_end = {1'b0, words_sent, 2'b00} + (big ? 13'd512 : 13'd1024);
    wire        room_ok  = (band_end <= room_end);

    wire cur_open = cur_valid && (j < seg_len - 8'd17);    // too early for the next one

    // Split mode: the swap enters the second half at position 32 directly,
    // while the weight tokens come from position 0, 32 hops further back.
    // So the last token must have left the weight feeder >= 40 cycles
    // before the decision (it then reaches position s by X - 40 + s, before
    // the swap at X + 19 + s - 32).
    reg  [5:0] wl_quiet;                    // cycles since the weight feeder went idle
    wire       wl_ok = !wl_busy && !wl_start && (!split || wl_quiet >= 6'd40);
    // the image rows of the next segment are written
    wire [7:0] rows_need = {1'b0, nx_r} + ((big && nx_ci[1]) ? 8'd8 : 8'd0) +
                           (split ? 8'd7 : 8'd9);
    wire [7:0] rows_cap  = (rows_need > {1'b0, n}) ? {1'b0, n} : rows_need;
    wire       rows_ok   = ({1'b0, rows_done} >= rows_cap);

    wire decide   = (state == S_COMPUTE) && !pending && !cur_open && (phase == 3'd0) &&
                    seg_left && wl_ok && rows_ok && (!nx_final || room_ok);

    // ---- free rows: first row of the oldest segment that may still read ----
    reg  [27:0] hist;                       // first rows of the last 4 decisions
    always @(posedge clk) begin
        if (job_accept)
            hist <= 28'd0;
        else if (decide)
            hist <= {hist[20:0], nx_r};
        free_row <= (seg_len >= 8'd72) ? hist[13:7] :
                    (seg_len >= 8'd40) ? hist[20:14] : hist[27:21];
    end

    // ---- writer counters settle: LOAD_KERNEL and a few cycles after accept ----
    reg  [2:0] settle;
    always @(posedge clk or negedge rst_n) begin
        if (!rst_n)          settle <= 3'd0;
        else if (job_accept) settle <= 3'd6;
        else if (settle != 3'd0) settle <= settle - 3'd1;
    end
    assign init = load_kernel || (settle != 3'd0);

    assign seq_done = !seg_left && !pending && (!cur_valid || j >= seg_len);

    // ---- the command of this cycle -------------------------------------------
    wire       switch = pending && (pend_cnt == 5'd0);
    wire [6:0] s_r    = switch ? pd_r  : cur_r;
    wire [1:0] s_ci   = switch ? pd_ci : cur_ci;
    wire [7:0] s_j    = switch ? 8'd0  : j;
    wire       s_on   = switch || (cur_valid && j < seg_len);
    wire       s_b    = s_j[0];
    wire [6:0] s_m    = s_j[7:1];
    wire       s_v    = s_on && (s_m < wout) && (!s_b || (s_r + 7'd1 < wout));

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            phase    <= 3'd0;
            pending  <= 1'b0;
            cur_valid <= 1'b0;
            fd_start <= 1'b0;
            wl_start <= 1'b0;
            cmd_rd <= 1'b0;  cmd_sw <= 1'b0;
        end else begin
            phase <= phase + 3'd1;

            // commands
            cmd_rd <= s_v && big && (s_ci != 2'd0);
            cmd_sw <= pending && (pend_cnt == 5'd1);

            fd_start <= decide;
            // K > 8: load the next chunk while this one computes, unless this
            // is the job's last segment (then every shadow register stays
            // free for the next job: pe.v)
            wl_start <= (state == S_LOAD_KERNEL && kernel_done) || (switch && big && seg_left);

            if (job_accept) begin
                pending   <= 1'b0;
                cur_valid <= 1'b0;
            end else begin
                if (decide)
                    pending <= 1'b1;
                else if (switch) begin
                    pending   <= 1'b0;
                    cur_valid <= 1'b1;
                end
            end
        end
    end

    always @(posedge clk) begin
        if (wl_busy || wl_start)
            wl_quiet <= 6'd0;
        else if (wl_quiet != 6'd63)
            wl_quiet <= wl_quiet + 6'd1;

        cmd_b <= s_b;
        cmd_m <= s_m[5:0];

        if (state != S_COMPUTE)
            pair_end <= band_step;

        if (job_accept) begin
            nx_r  <= 7'd0;
            nx_ci <= 2'd0;
            j     <= 8'd0;
        end else begin
            if (decide) begin
                pend_cnt <= 5'd16;
                pd_r     <= nx_r;
                pd_ci    <= nx_ci;
                fd_ra    <= nx_r + (big && nx_ci[1] ? 7'd8 : 7'd0);
                fd_v0w   <= {big && nx_ci[0], 1'b0};
                // advance to the following segment
                if (big && nx_ci != 2'd3) begin
                    nx_ci <= nx_ci + 2'd1;
                end else begin
                    nx_ci    <= 2'd0;
                    nx_r     <= nx_r + r_step;
                    pair_end <= pair_end + band_step;
                end
            end else if (pending && pend_cnt != 5'd0) begin
                pend_cnt <= pend_cnt - 5'd1;
            end

            if (switch) begin
                cur_r  <= pd_r;
                cur_ci <= pd_ci;
                j      <= 8'd1;
                wl_ci  <= pd_ci + 2'd1;             // load the next chunk now
            end else if (j != 8'd255) begin
                j <= j + 8'd1;
            end
        end

        if (state == S_LOAD_KERNEL)
            wl_ci <= 2'd0;                          // chunk 0 is loaded first
    end

endmodule
