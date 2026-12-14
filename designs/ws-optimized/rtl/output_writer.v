`timescale 1ns/1ps
// =============================================================================
// output_writer.v  -  what to do with each psum leaving the snake
// =============================================================================
//
// EXITS
//   exit 1 = PE at snake position 63 (always used)
//   exit 0 = PE at snake position 31 (split mode only, K <= 4: the snake is
//            cut in two halves of 32 PEs, each half computes its own rows)
//   Each exit delivers one psum per cycle; streams A and B alternate
//   ('parity' = 0: A). Rows of the streams in a segment starting at row r:
//       normal : exit1 A = r,   exit1 B = r+1
//       split  : exit0 A = r,   exit0 B = r+1,  exit1 A = r+2,  exit1 B = r+3
//
// NOT FINAL (K > 8, chunks 0..2; exit 1 only): the psum is stored for the
//   next chunk -> output RAM port 0, address 128 + 64b + m.
//
// FINAL: rescale (2 cycles) -> one output pixel at stream position
//   q = row * Wout + m. Pixels of one stream are consecutive in q, so they are
//   packed into words (byte mask for a partial word):
//       word q/4 -> address (q/4) mod 256 (K <= 8) or mod 128 (K > 8),
//       byte q mod 4                     (ONE output macro: ws-optimized A4)
//   A word leaves the packer when its byte 3 is filled or its row ends, into
//   a 'pending' register; pending words share ONE write channel (port 0).
//   The OLDEST pending word goes first (2-bit age per stream). Worst case:
//   at a row end in split mode each of the 4 streams can flush twice in 4
//   cycles (a full word, then a one-pixel tail): 8 words, and a stream's
//   second flush comes 2 cycles after its first. Oldest-first writes every
//   first word before its stream flushes again; a stream's next flush after a
//   row end is >= 14 cycles away. In a row a stream flushes every 8 cycles,
//   4 words per 8 cycles at most.
//   A psum write has priority; psums and pixels never overlap in practice
//   (>= 14 empty slots between chunks, pending words drain in <= 8 cycles).
//
// VALID / FINAL (ws-optimized B4: these bits no longer travel in the PEs)
//   Every segment sends a swap bit one slot ahead of its slot 0. When it leaves
//   position 63 (sw_exit), slot j of the segment leaves in the j-th following
//   cycle. Segments run in a fixed order (row pairs, chunks 0..3 when K > 8),
//   so the writer follows that order itself and finds, for slot j:
//     stream b = j mod 2, column m = j / 2,
//     exit 1 valid : m < Wout and (normal) row r+b < Wout, (split) row r+2+b < Wout
//     exit 0 valid : split only, m < Wout and row r+b < Wout
//     final        : K <= 8, or chunk 3
//
// WORDS READY
//   When a row ends, every row of the segment ends within 2 cycles. 8 cycles
//   later (pending words written) all words below the end of the last row
//   are complete: words_ready moves up (to the total after the last row).
// =============================================================================
module output_writer (
    input             clk,
    input             rst_n,
    input             init,                 // loading phases: reset the counters

    // ---- job constants -------------------------------------------------------
    input             job_accept,           // a new job: restart the segment order
    input             split,                // K <= 4: two half snakes
    input             big,                  // K > 8: four chunks; 128-word output ring
    input      [6:0]  wout,
    input      [9:0]  total_words,
    input      [7:0]  scale,
    input      [4:0]  shift,

    // ---- psums leaving the snake ---------------------------------------------
    input      [23:0] p0,                   // exit 0 (position 31)
    input      [23:0] p1,                   // exit 1 (position 63)
    input             sw_exit,              // swap bit leaving position 63
    input             parity,               // 0: stream A, 1: stream B

    // ---- port 0 of the output RAM: one write channel ------------------------
    output            c_en,
    output     [7:0]  c_addr,
    output     [31:0] c_data,
    output     [3:0]  c_mask,

    // ---- how many output words are complete (for the output side) -----------
    output reg [9:0]  words_ready
);

    wire [5:0]  w_last     = wout[5:0] - 6'd1;

    // -------------------------------------------------------------------------
    // the segment now leaving the snake, and its slot (see VALID / FINAL)
    // -------------------------------------------------------------------------
    reg  [7:0] xj;                                  // slot leaving now (255: none)
    reg  [6:0] xr, nr;                              // first row: leaving / next
    reg  [1:0] xci, nci;                            // chunk:     leaving / next

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n)
            xj <= 8'd255;
        else if (job_accept)
            xj <= 8'd255;
        else if (sw_exit)
            xj <= 8'd0;
        else if (xj != 8'd255)
            xj <= xj + 8'd1;
    end

    always @(posedge clk) begin
        if (job_accept) begin
            nr  <= 7'd0;
            nci <= 2'd0;
        end else if (sw_exit) begin
            xr  <= nr;
            xci <= nci;
            if (big && nci != 2'd3)
                nci <= nci + 2'd1;
            else begin
                nci <= 2'd0;
                nr  <= nr + (split ? 7'd4 : 7'd2);
            end
        end
    end

    wire [6:0] xm   = {1'b0, xj[7:1]};
    wire       col_ok = (xm < wout);
    wire [6:0] row1 = xr + (split ? 7'd2 : 7'd0) + {6'd0, xj[0]};
    wire [6:0] row0 = xr + {6'd0, xj[0]};
    wire       pv1  = col_ok && (row1 < wout);
    wire       pv0  = col_ok && (row0 < wout);
    wire       pf1  = !big || (xci == 2'd3);
    wire       pf0  = pf1;
    reg  [12:0] out_pixels;                         // Wout^2, registered (A2)
    always @(posedge clk) out_pixels <= wout * wout;

    // -------------------------------------------------------------------------
    // exit 1, not final: psum for the next chunk
    // -------------------------------------------------------------------------
    reg  [5:0] me_a, me_b;                          // column of the next psum
    wire [5:0] me    = parity ? me_b : me_a;
    wire       ps_wr = pv1 && !pf1;

    always @(posedge clk) begin
        if (init) begin
            me_a <= 6'd0;  me_b <= 6'd0;
        end else if (pv1) begin
            if (parity) me_b <= (me_b == w_last) ? 6'd0 : me_b + 6'd1;
            else        me_a <= (me_a == w_last) ? 6'd0 : me_a + 6'd1;
        end
    end

    // -------------------------------------------------------------------------
    // final psums -> rescale (one per exit)
    // -------------------------------------------------------------------------
    wire       rv0, rv1;
    wire [7:0] rp0, rp1;
    reg        b1, b2;                              // stream, delayed like rescale

    rescale u_rescale0 (
        .clk (clk), .rst_n (rst_n),
        .valid_in (pv0 && pf0 && split), .acc (p0), .scale (scale), .shift (shift),
        .valid_out (rv0), .pixel (rp0)
    );
    rescale u_rescale1 (
        .clk (clk), .rst_n (rst_n),
        .valid_in (pv1 && pf1), .acc (p1), .scale (scale), .shift (shift),
        .valid_out (rv1), .pixel (rp1)
    );

    // -------------------------------------------------------------------------
    // four streams {exit, b}: stream s gets a pixel when its exit's rescaler
    // is valid and b2 = s[0]
    // -------------------------------------------------------------------------
    wire [11:0] step = split ? ({4'd0, wout, 1'b0} + {5'd0, wout} + 12'd1)  // skip 3 rows
                             : ({5'd0, wout} + 12'd1);                      // skip 1 row
    wire [3:0]  pnd_v, eor, grant;
    wire [4*10-1:0] pnd_w, cand;
    wire [4*32-1:0] pnd_d;
    wire [4*4-1:0]  pnd_m;

    genvar g;
    generate
        for (g = 0; g < 4; g = g + 1) begin : stream
            wire [11:0] q_init = (g == 0) ? 12'd0 :
                                 (g == 1) ? {5'd0, wout} :
                                 (g == 2) ? (split ? {4'd0, wout, 1'b0} : 12'd0) :
                                            (split ? {4'd0, wout, 1'b0} + {5'd0, wout}
                                                   : {5'd0, wout});
            out_packer u_pack (
                .clk (clk), .rst_n (rst_n), .init (init),
                .q_init (q_init), .step (step), .w_last (w_last),
                .out_pixels (out_pixels), .total_words (total_words),
                .px_v (((g < 2) ? rv0 : rv1) && (b2 == (g % 2))),
                .px ((g < 2) ? rp0 : rp1),
                .grant (grant[g]),
                .pnd_v (pnd_v[g]), .pnd_w (pnd_w[10*g +: 10]), .pnd_d (pnd_d[32*g +: 32]),
                .pnd_m (pnd_m[4*g +: 4]),
                .eor (eor[g]), .cand (cand[10*g +: 10])
            );
        end
    endgenerate

    // ---- channel arbitration: psum write first, then the oldest pending word --
    reg  [7:0] age;                                 // 2 bits per stream, cycles waited
    wire [1:0] a0 = age[1:0], a1 = age[3:2], a2 = age[5:4], a3 = age[7:6];
    // the oldest valid stream (ties: lower index)
    wire [1:0] o01 = (!pnd_v[1] || (pnd_v[0] && a0 >= a1)) ? 2'd0 : 2'd1;
    wire [1:0] o23 = (!pnd_v[3] || (pnd_v[2] && a2 >= a3)) ? 2'd2 : 2'd3;
    wire       v01 = pnd_v[0] || pnd_v[1];
    wire       v23 = pnd_v[2] || pnd_v[3];
    wire [1:0] ao01 = age[2*o01 +: 2];
    wire [1:0] ao23 = age[2*o23 +: 2];
    wire [1:0] gsel   = (!v23 || (v01 && ao01 >= ao23)) ? o01 : o23;
    wire       g_any = (pnd_v != 4'd0) && !ps_wr;

    assign grant = {3'd0, g_any} << gsel;

    integer a;
    always @(posedge clk) begin
        for (a = 0; a < 4; a = a + 1)
            if (!pnd_v[a] || grant[a])
                age[2*a +: 2] <= 2'd0;                  // empty, or a new word
            else if (age[2*a +: 2] != 2'd3)
                age[2*a +: 2] <= age[2*a +: 2] + 2'd1;
    end

    wire [7:0] ps_addr = {1'b1, parity, me};
    wire [9:0] w = pnd_w[10*gsel +: 10];

    assign c_en   = ps_wr || g_any;
    assign c_addr = ps_wr ? ps_addr : (big ? {1'b0, w[6:0]} : w[7:0]);
    assign c_data = ps_wr ? {8'd0, p1} : pnd_d[32*gsel +: 32];
    assign c_mask = ps_wr ? 4'b1111 : pnd_m[4*gsel +: 4];

    // ---- words ready: 8 cycles after the last row end of a segment ---------
    wire [9:0] c01  = (cand[9:0]   > cand[19:10]) ? cand[9:0]   : cand[19:10];
    wire [9:0] c23  = (cand[29:20] > cand[39:30]) ? cand[29:20] : cand[39:30];
    wire [9:0] cmax = (c01 > c23) ? c01 : c23;      // cand is 0 where no row ends

    reg  [9:0] rdy_new;
    reg  [3:0] rdy_cnt;

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            b1 <= 1'b0;  b2 <= 1'b0;
            rdy_cnt     <= 4'd0;
            words_ready <= 10'd0;
        end else begin
            b1 <= parity;
            b2 <= b1;
            if (init) begin
                rdy_cnt     <= 4'd0;
                words_ready <= 10'd0;
            end else begin
                if (eor != 4'd0)
                    rdy_cnt <= 4'd8;
                else if (rdy_cnt != 4'd0)
                    rdy_cnt <= rdy_cnt - 4'd1;
                if (rdy_cnt == 4'd1)
                    words_ready <= rdy_new;
            end
        end
    end

    always @(posedge clk) begin
        if (init)
            rdy_new <= 10'd0;
        else if (cmax > rdy_new)
            rdy_new <= cmax;
    end

endmodule


// =============================================================================
// out_packer  -  packs the pixels of ONE stream into words (see above)
// =============================================================================
module out_packer (
    input             clk,
    input             rst_n,
    input             init,
    input      [11:0] q_init,               // q of the stream's first pixel
    input      [11:0] step,                 // q jump at the end of a row
    input      [5:0]  w_last,               // Wout - 1
    input      [12:0] out_pixels,           // Wout^2
    input      [9:0]  total_words,

    input             px_v,                 // a pixel of this stream
    input      [7:0]  px,

    input             grant,                // the pending word is written now
    output reg        pnd_v,
    output reg [9:0]  pnd_w,                // word index q/4
    output reg [31:0] pnd_d,
    output reg [3:0]  pnd_m,

    output            eor,                  // this pixel ends its row
    output     [9:0]  cand                  // words complete after this row (0: none)
);

    reg  [11:0] q;
    reg  [5:0]  mw;                         // column of the next pixel
    reg  [31:0] asm_d;
    reg  [3:0]  asm_m;

    assign eor  = px_v && (mw == w_last);
    wire   last = ({1'b0, q} + 13'd1 == out_pixels);
    wire [11:0] q1 = q + 12'd1;
    assign cand = !eor ? 10'd0 : last ? total_words : q1[11:2];

    wire        flush = px_v && (q[1:0] == 2'd3 || eor);
    wire [31:0] d_new = asm_d | ({24'd0, px} << (8 * q[1:0]));
    wire [3:0]  m_new = asm_m | (4'b0001 << q[1:0]);

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n)
            pnd_v <= 1'b0;
        else if (init)
            pnd_v <= 1'b0;
        else if (flush)
            pnd_v <= 1'b1;
        else if (grant)
            pnd_v <= 1'b0;
    end

    always @(posedge clk) begin
        if (init) begin
            q     <= q_init;
            mw    <= 6'd0;
            asm_d <= 32'd0;
            asm_m <= 4'd0;
        end else if (px_v) begin
            mw <= eor ? 6'd0 : mw + 6'd1;
            q  <= eor ? q + step : q1;
            if (flush) begin
                pnd_w <= q[11:2];
                pnd_d <= d_new;
                pnd_m <= m_new;
                asm_d <= 32'd0;
                asm_m <= 4'd0;
            end else begin
                asm_d <= d_new;
                asm_m <= m_new;
            end
        end
    end

endmodule
