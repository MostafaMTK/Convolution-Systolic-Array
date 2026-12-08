`timescale 1ns/1ps
// =============================================================================
// output_writer.v  -  what to do with each psum leaving the snake
// =============================================================================
//
// The snake delivers one psum per cycle at PE(7,7): stream A (output row r)
// and stream B (row r+1) alternate, A on the cycles where 'parity' = 0.
//
//   not final (K > 8, chunks 0..2): store it for the next chunk
//       -> output RAM port 0, bank b, address 160 + m   (psum_feeder.v reads it)
//   final: rescale (2 cycles) -> one output pixel
//       -> written as ONE BYTE (byte mask) into the circular output buffer at
//          its final stream position q = row * Wout + m:
//          word q/4 -> bank (q/4) mod 2, address (q/4)/2 mod 128, byte q mod 4
//
// A psum write and a pixel write never happen in the same cycle: between the
// last psum of one chunk and the first of the next there are >= 14 empty
// slots (controller.v), more than the 2-cycle rescale delay.
//
// COUNTERS (per stream)
//   m : output column, 0 .. Wout-1 (wraps at the end of each row)
//   q : stream position of the next pixel; at the end of a row it jumps over
//       the row of the other stream (+Wout+1).
//
// WORDS READY
//   When stream B finishes a row, both rows of the pair are complete, so every
//   word below q/4 is complete. The last pixel of the job releases all words.
// =============================================================================
module output_writer (
    input             clk,
    input             rst_n,
    input             init,                 // loading phases: reset the counters

    // ---- job constants -------------------------------------------------------
    input      [6:0]  wout,
    input      [9:0]  total_words,
    input      [7:0]  scale,
    input      [4:0]  shift,

    // ---- psum leaving the snake ----------------------------------------------
    input      [23:0] p,
    input             pv,
    input             pf,
    input             parity,               // 0: stream A, 1: stream B

    // ---- one write channel into port 0 of the output RAM --------------------
    output            w_en,
    output            w_bank,
    output     [7:0]  w_addr,
    output     [31:0] w_data,
    output     [3:0]  w_mask,

    // ---- how many output words are complete (for the output side) -----------
    output reg [9:0]  words_ready
);

    wire [5:0] w_last = wout[5:0] - 6'd1;           // Wout - 1  (Wout <= 63 for these)

    // -------------------------------------------------------------------------
    // exit stage: psum of a non-final chunk -> psum area
    // -------------------------------------------------------------------------
    reg  [5:0] me_a, me_b;                          // column of the next psum
    wire [5:0] me      = parity ? me_b : me_a;
    wire       ps_wr   = pv && !pf;

    // -------------------------------------------------------------------------
    // final psums -> rescale
    // -------------------------------------------------------------------------
    wire       rs_valid;
    wire [7:0] rs_pixel;
    reg        b1, b2;                              // stream, delayed like rescale

    rescale u_rescale (
        .clk (clk), .rst_n (rst_n),
        .valid_in (pv && pf), .acc (p), .scale (scale), .shift (shift),
        .valid_out (rs_valid), .pixel (rs_pixel)
    );

    // -------------------------------------------------------------------------
    // write stage: the rescaled pixel -> its byte in the output buffer
    // -------------------------------------------------------------------------
    reg  [11:0] q_a, q_b;
    reg  [5:0]  mw_a, mw_b;
    wire [11:0] q   = b2 ? q_b  : q_a;
    wire [5:0]  mw  = b2 ? mw_b : mw_a;
    wire        eor = (mw == w_last);               // end of the output row

    assign w_en   = ps_wr || rs_valid;
    assign w_bank = ps_wr ? parity : q[2];
    assign w_addr = ps_wr ? (8'd160 + {2'd0, me}) : {1'b0, q[9:3]};
    assign w_data = ps_wr ? {8'd0, p} : {4{rs_pixel}};
    assign w_mask = ps_wr ? 4'b1111 : (4'b0001 << q[1:0]);

    wire [12:0] out_pixels = wout * wout;
    reg         ready_update;
    reg  [9:0]  new_ready;

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            b1 <= 1'b0;  b2 <= 1'b0;
            ready_update <= 1'b0;
            words_ready  <= 10'd0;
        end else begin
            b1 <= parity;
            b2 <= b1;
            if (init) begin
                ready_update <= 1'b0;
                words_ready  <= 10'd0;
            end else begin
                ready_update <= rs_valid && (((q + 12'd1) == out_pixels[11:0]) || (b2 && eor));
                if (ready_update)
                    words_ready <= new_ready;
            end
        end
    end

    always @(posedge clk) begin
        if (init) begin
            me_a <= 6'd0;  me_b <= 6'd0;
            mw_a <= 6'd0;  mw_b <= 6'd0;
            q_a  <= 12'd0; q_b  <= {5'd0, wout};
        end else begin
            if (pv) begin
                if (parity) me_b <= (me_b == w_last) ? 6'd0 : me_b + 6'd1;
                else        me_a <= (me_a == w_last) ? 6'd0 : me_a + 6'd1;
            end
            if (rs_valid) begin
                if (b2) begin
                    mw_b <= eor ? 6'd0 : mw_b + 6'd1;
                    q_b  <= eor ? q_b + {5'd0, wout} + 12'd1 : q_b + 12'd1;
                end else begin
                    mw_a <= eor ? 6'd0 : mw_a + 6'd1;
                    q_a  <= eor ? q_a + {5'd0, wout} + 12'd1 : q_a + 12'd1;
                end
            end
        end
        new_ready <= ((q + 12'd1) == out_pixels[11:0]) ? total_words : q[11:2] + {9'd0, (q[1:0] == 2'd3)};
    end

endmodule
