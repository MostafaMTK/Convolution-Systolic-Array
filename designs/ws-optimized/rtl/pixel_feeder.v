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
// VERTICAL REUSE (ws-optimized B3)
//   Stream B of row i reads image row R_A + 1 = stream A of row i+1, and row
//   i+1 runs 8 cycles later. Feeder i holds word w' of stream B in cur_b from
//   its tc = 8w'+10 to 8w'+18; feeder i+1 wants the same word for stream A at
//   its tc = 8w'+9, i.e. feeder i's 8w'+17. So feeder i+1 simply takes
//   feeder i's cur_b (chain_in) as its stream-A word: no read, no extra
//   register. Only the HEAD of a chain reads stream A itself: feeder 0, and
//   feeder 4 in split mode (its chain starts with feeder 0's timing).
//   Image reads: 8 or 10 per 8 cycles instead of 16.
//
// TWO WORDS PER STREAM (cur, nxt)
//   A read lands in nxt; when lane 0 is due, nxt moves to cur. With the
//   spare register the read may happen at ANY cycle of an 8-cycle window,
//   so each feeder reads at its OWN fixed phase ROW (0..7), stream A (head
//   only) in the same cycle as stream B. All reads use port 1 of the image
//   RAM: rows R_A and R_A + 1 are in different banks, and different feeders
//   own different phases, so each bank gets at most one read per cycle.
//
// THE SRAM (image ring of 28 rows, ws-optimized A3; image_ram.v)
//   pixel (R, C) -> bank R mod 2, address (S/2)*16 + C/4, byte C mod 4,
//   S = R mod 28. Rows R < 84 here (R <= r + u0 + 8 <= 79).
//   Read in cycle t, data valid in t+1 and registered in image_ram.v at the
//   end of t+1, caught in nxt at the end of t+2 (still before lane 0 is due:
//   reads happen at tc <= 8w'+6+b, lane 0 of word w' leaves at 8w'+9+b;
//   B may read at phase 7 too, A at phase 0..6).
//   Bytes outside the image (row >= N or column >= N) are replaced by 0:
//   they only meet weights 0 or invalid psums, and must not be X.
// =============================================================================
module pixel_feeder #(
    parameter ROW = 0                       // which array row this feeder serves
) (
    input             clk,
    input             rst_n,
    input      [6:0]  n,                    // N (image size)
    input             head,                 // this feeder reads stream A itself

    // ---- segment start, from the previous feeder (or the controller) ------
    input             start_in,
    input      [6:0]  ra_in,                // r + u0
    input      [1:0]  v0w_in,               // v0 / 4  (0 or 2)

    // ---- the same, 8 cycles later, for the next feeder -----------------------
    output            start_out,
    output reg [6:0]  ra_q,
    output reg [1:0]  v0w_q,

    // ---- vertical reuse: stream-B word of the feeder above / of this one ----
    input      [31:0] chain_in,
    output reg [31:0] cur_b,

    // ---- read requests to the image RAM (port 1): stream B, stream A --------
    output            rdb_en,
    output            rdb_bank,
    output     [7:0]  rdb_addr,
    output            rda_en,               // head only
    output            rda_bank,
    output     [7:0]  rda_addr,
    input      [31:0] dout_bank0,
    input      [31:0] dout_bank1,

    // ---- pixel for the row's edge PE -----------------------------------------
    output reg [7:0]  pixel
);

    localparam [2:0] PH = ROW;              // read phase of this feeder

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
    // word reads at this feeder's own phase
    // -------------------------------------------------------------------------
    wire       rd      = (tc[7:3] != 5'd31) && (tc[2:0] == PH);
    wire [6:0] row_a   = ra_q + ROW;                     // R_A
    wire [6:0] row_b   = row_a + 7'd1;                   // R_B
    wire [5:0] word    = {4'd0, v0w_q} + {1'b0, tc[7:3]}; // word of the row (unwrapped)

    // ring slot: R mod 28 (R < 84)
    function [4:0] slot_of;
        input [6:0] r;
        begin
            if (r >= 7'd56)      slot_of = r - 7'd56;
            else if (r >= 7'd28) slot_of = r - 7'd28;
            else                 slot_of = r[4:0];
        end
    endfunction
    wire [4:0] slot_a = slot_of(row_a);
    wire [4:0] slot_b = slot_of(row_b);

    assign rdb_en   = rd;
    assign rdb_bank = row_b[0];
    assign rdb_addr = {slot_b[4:1], word[3:0]};
    assign rda_en   = rd && head;
    assign rda_bank = row_a[0];
    assign rda_addr = {slot_a[4:1], word[3:0]};

    reg        s1_read, s2_read;
    reg        s1_bnk, s2_bnk;                   // bank of R_B (R_A is in the other)
    reg        s1_oka, s1_okb, s2_oka, s2_okb;   // row inside the image
    reg [7:0]  s1_col, s2_col;                   // column of byte 0 of the word
    reg [31:0] nxt_a, nxt_b, cur_a;

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin s1_read <= 1'b0;  s2_read <= 1'b0; end
        else        begin s1_read <= rd;    s2_read <= s1_read; end
    end

    // the words with every byte outside the image set to 0
    // (stream B on bank R_B mod 2, stream A on the other bank)
    wire [31:0] dout_b = s2_bnk ? dout_bank1 : dout_bank0;
    wire [31:0] dout_a = s2_bnk ? dout_bank0 : dout_bank1;
    reg  [31:0] masked_a, masked_b;
    integer l;
    always @* begin
        for (l = 0; l < 4; l = l + 1) begin
            masked_b[8*l +: 8] = (s2_okb && (s2_col + l < {1'b0, n})) ? dout_b[8*l +: 8] : 8'd0;
            masked_a[8*l +: 8] = (s2_oka && (s2_col + l < {1'b0, n})) ? dout_a[8*l +: 8] : 8'd0;
        end
    end

    // -------------------------------------------------------------------------
    // pixel output: stream b, lane l in the cycle after tc = 1 + b + 2l (mod 8)
    // -------------------------------------------------------------------------
    wire [2:0]  v      = tc[2:0] - 3'd1;
    wire        out_b  = v[0];
    wire [1:0]  out_l  = v[2:1];
    wire [31:0] new_a  = head ? nxt_a : chain_in;   // stream-A word, lane 0 due

    always @(posedge clk) begin
        s1_bnk   <= row_b[0];
        s1_okb <= (row_b < n);
        s1_oka <= (row_a < n);
        s1_col <= {word, 2'b00};
        s2_bnk   <= s1_bnk;
        s2_okb <= s1_okb;
        s2_oka <= s1_oka;
        s2_col <= s1_col;

        if (s2_read) begin
            nxt_b <= masked_b;
            nxt_a <= masked_a;              // used by a head feeder only
        end

        if (out_l == 2'd0) begin
            pixel <= out_b ? nxt_b[7:0] : new_a[7:0];
            if (out_b) cur_b <= nxt_b;
            else       cur_a <= new_a;
        end else begin
            pixel <= out_b ? cur_b[8*out_l +: 8] : cur_a[8*out_l +: 8];
        end
    end

endmodule
