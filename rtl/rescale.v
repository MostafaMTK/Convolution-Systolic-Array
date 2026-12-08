`timescale 1ns/1ps
// =============================================================================
// rescale.v  -  the output rule for ONE column:  out = min(round(acc*M / 2^s), 255)
// =============================================================================
//
// THE ARITHMETIC
//   round-to-nearest with exact halves going UP is the same as
//       floor( (acc*M + 2^(s-1)) / 2^s )        for s >= 1
//       acc*M                                    for s  = 0
//   so the hardware is: one multiplier, one adder, one right shift, one clamp.
//
//   Example (handout): acc = 1000, M = 77, s = 9
//     acc*M = 77,000;  + 2^8 = 77,256;  >> 9 = 150   -> out = 150
//
// WIDTHS
//   acc  24 b, M 8 b         -> product < 2^32           (32 b)
//   product + 2^30 (s = 31)  -> sum     < 2^32 + 2^30    (33 b, never overflows)
//   sum >> s                 -> up to 33 b, clamped to 255
//
// ONE STAGE (no product register: one row comes every 2 cycles and the
// multiply-round-shift-clamp path is far shorter than the SRAM paths, so the
// 32 product flops per column are not worth their clock power)
//   pixel <= clamp((acc * M + half) >> s)
// =============================================================================
module rescale (
    input             clk,
    input             rst_n,
    input             valid_in,
    input      [23:0] acc,
    input      [7:0]  scale,                // M, 1..255 (fixed for the job)
    input      [4:0]  shift,                // s, 0..31  (fixed for the job)
    output reg        valid_out,
    output reg [7:0]  pixel
);

    wire [31:0] product = acc * scale;
    wire [32:0] half    = (shift == 5'd0) ? 33'd0 : (33'd1 << (shift - 5'd1));
    wire [32:0] sum     = {1'b0, product} + half;
    wire [32:0] rounded = sum >> shift;

    always @(posedge clk) begin
        pixel <= (rounded > 33'd255) ? 8'd255 : rounded[7:0];
    end

    // ---- valid bit travels with the data ------------------------------------
    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) valid_out <= 1'b0;
        else        valid_out <= valid_in;
    end

endmodule
