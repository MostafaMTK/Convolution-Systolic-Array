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
// PIPELINE (2 cycles, so the multiplier and the shifter sit in different stages)
//   stage 1: product  <= acc * M
//   stage 2: pixel    <= clamp((product + half) >> s)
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

    // ---- stage 1: multiply ---------------------------------------------------
    reg [31:0] product;
    reg        valid_1;

    always @(posedge clk) begin
        product <= acc * scale;
    end

    // ---- stage 2: round, shift, clamp ---------------------------------------
    wire [32:0] half    = (shift == 5'd0) ? 33'd0 : (33'd1 << (shift - 5'd1));
    wire [32:0] sum     = {1'b0, product} + half;
    wire [32:0] rounded = sum >> shift;

    always @(posedge clk) begin
        pixel <= (rounded > 33'd255) ? 8'd255 : rounded[7:0];
    end

    // ---- valid bit travels with the data ------------------------------------
    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            valid_1   <= 1'b0;
            valid_out <= 1'b0;
        end else begin
            valid_1   <= valid_in;
            valid_out <= valid_1;
        end
    end

endmodule
