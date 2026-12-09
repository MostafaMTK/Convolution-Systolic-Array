`timescale 1ns/1ps
// =============================================================================
// pixel_feeder.v  -  supplies the pixels of one array row (two streams)
// =============================================================================
//
// WHAT ROW i NEEDS (see pe_array.v)
//   A segment computes two output rows at once, interleaved cycle by cycle:
//     stream A (even cycles): output row r,   image row  R_A = r + u0 + i
//     stream B (odd  cycles): output row r+1, image row  R_B = R_A + 1
//   Each stream walks the columns v0, v0+1, v0+2, ...: one pixel every
//   2 cycles, so the feeder hands the array one pixel per cycle (A, B, A, ...).
//
// THE LOCAL CLOCK tc
//   The controller sends a start pulse (and the segment: r + u0, v0) to
//   feeder 0. Every feeder passes pulse and segment to the next feeder
//   8 cycles later: the psum needs 8 cycles to cross one array row, so row
//   i runs exactly like row 0, 8*i cycles later. On the pulse, tc restarts
//   at 0; everything below is a function of tc only.
//     - pixel output : stream b, lane l of a word is put on 'pixel' in the
//                      cycle after tc = 1 + b + 2l (mod 8)
//     - word reads   : stream b reads word tc/8 of its row when
//                      tc mod 8 = (b + 2*(i mod 4) + 2) mod 8
//   Segments always last a multiple of 8 cycles, so the rhythm never breaks.
//
// TWO WORDS PER STREAM (cur, nxt)
//   A read lands in nxt; when lane 0 is due, nxt moves to cur. With the
//   spare register the read may happen at ANY cycle of an 8-cycle window,
//   so each feeder reads at its OWN fixed phase:
//     feeders 0..3 use port 0, feeders 4..7 port 1 of the image RAM, and in
//     each group feeder (i mod 4), stream b owns phase 2*(i mod 4)+b+2.
//   At most one read per port per cycle: no conflict, no arbitration.
//
// THE SRAM (same as the base design)
//   pixel (R, C) -> bank R mod 2, address (R/2)*16 + C/4, byte C mod 4.
//   Read in cycle t, data valid in t+1 and registered in image_ram.v at the
//   end of t+1, caught in nxt at the end of t+2 (still before lane 0 is due:
//   reads happen at tc <= 8w'+6+b, lane 0 of word w' leaves at 8w'+9+b).
//   Bytes outside the image (row >= N or column >= N) are replaced by 0:
//   they only meet weights 0 or invalid psums, and must not be X.
// =============================================================================
module pixel_feeder #(
    parameter ROW = 0                       // which array row this feeder serves
) (
    input             clk,
    input             rst_n,
    input      [6:0]  n,                    // N (image size)

    // ---- segment start, from the previous feeder (or the controller) ------
    input             start_in,
    input      [6:0]  ra_in,                // r + u0
    input      [1:0]  v0w_in,               // v0 / 4  (0 or 2)

    // ---- the same, 8 cycles later, for the next feeder -----------------------
    output            start_out,
    output reg [6:0]  ra_q,
    output reg [1:0]  v0w_q,

    // ---- read request to the image RAM ---------------------------------------
    output            rd_en,
    output            rd_bank,
    output     [8:0]  rd_addr,
    input      [31:0] dout_bank0,
    input      [31:0] dout_bank1,

    // ---- pixel for the row's edge PE -----------------------------------------
    output reg [7:0]  pixel
);

    localparam [2:0] PH_A = (2*(ROW % 4) + 2) % 8;     // read phase of stream A
    localparam [2:0] PH_B = (2*(ROW % 4) + 3) % 8;     // read phase of stream B

    // -------------------------------------------------------------------------
    // start pulse delay line (8 cycles) and the local clock
    // -------------------------------------------------------------------------
    reg [7:0] dly;
    reg [7:0] tc;                           // 255 = idle (saturated)

    assign start_out = dly[7];

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            dly <= 8'd0;
            tc  <= 8'd255;
        end else begin
            dly <= {dly[6:0], start_in};
            if (start_in)
                tc <= 8'd0;
            else if (tc != 8'd255)
                tc <= tc + 8'd1;
        end
    end

    always @(posedge clk) begin
        if (start_in) begin
            ra_q  <= ra_in;
            v0w_q <= v0w_in;
        end
    end

    // -------------------------------------------------------------------------
    // word reads at this feeder's own phases
    // -------------------------------------------------------------------------
    wire       active = (tc[7:3] != 5'd31);
    wire       rd_a   = active && (tc[2:0] == PH_A);
    wire       rd_b   = active && (tc[2:0] == PH_B);
    wire [6:0] img_row = ra_q + ROW + {6'd0, rd_b};     // R_A or R_B
    wire [5:0] word    = {4'd0, v0w_q} + {1'b0, tc[7:3]}; // word of the row (unwrapped)

    assign rd_en   = rd_a || rd_b;
    assign rd_bank = img_row[0];
    assign rd_addr = {img_row[5:1], word[3:0]};

    reg        s1_read, s1_b, s1_bank, s1_rowok;
    reg [7:0]  s1_col;                       // column of byte 0 of the word
    reg        s2_read, s2_b, s2_bank, s2_rowok;
    reg [7:0]  s2_col;
    reg [31:0] nxt_a, nxt_b, cur_a, cur_b;

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin s1_read <= 1'b0;  s2_read <= 1'b0; end
        else        begin s1_read <= rd_en; s2_read <= s1_read; end
    end

    // the word with every byte outside the image set to 0
    wire [31:0] dout = s2_bank ? dout_bank1 : dout_bank0;
    reg  [31:0] masked;
    integer l;
    always @* begin
        for (l = 0; l < 4; l = l + 1)
            masked[8*l +: 8] = (s2_rowok && (s2_col + l < {1'b0, n})) ? dout[8*l +: 8] : 8'd0;
    end

    // -------------------------------------------------------------------------
    // pixel output: stream b, lane l in the cycle after tc = 1 + b + 2l (mod 8)
    // -------------------------------------------------------------------------
    wire [2:0] v      = tc[2:0] - 3'd1;
    wire       out_b  = v[0];
    wire [1:0] out_l  = v[2:1];

    always @(posedge clk) begin
        s1_b     <= rd_b;
        s1_bank  <= rd_bank;
        s1_rowok <= (img_row < n);
        s1_col   <= {word, 2'b00};
        s2_b     <= s1_b;
        s2_bank  <= s1_bank;
        s2_rowok <= s1_rowok;
        s2_col   <= s1_col;

        if (s2_read) begin
            if (s2_b) nxt_b <= masked;
            else      nxt_a <= masked;
        end

        if (out_l == 2'd0) begin
            pixel <= out_b ? nxt_b[7:0] : nxt_a[7:0];
            if (out_b) cur_b <= nxt_b;
            else       cur_a <= nxt_a;
        end else begin
            pixel <= out_b ? cur_b[8*out_l +: 8] : cur_a[8*out_l +: 8];
        end
    end

endmodule
