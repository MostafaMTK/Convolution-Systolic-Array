`timescale 1ns/1ps
// =============================================================================
// pe.v  -  one Processing Element (PE) of the 8x8 WEIGHT-STATIONARY array
// =============================================================================
//
// WHAT STAYS, WHAT MOVES  (Figure 8 of the handout, "weight-stationary")
//   The PE keeps ONE weight (w_act). Pixels and partial sums move through it:
//
//       p_out = p_in + w * x                 (one MAC per cycle)
//
//                        x_in (pixel, from the PE "upstream" in this row)
//                         |
//            p_in  --> [  PE  keeps w  ] --> p_out (= p_q, to the next PE)
//                         |
//                        x_q (pixel, to the next PE of the row)
//
//   * PSUM   : moves one PE per cycle along the "snake" (see pe_array.v).
//              It carries 3 control bits: valid (a real output), final (last
//              kernel chunk: goes to rescale) and swap (see below).
//   * PIXEL  : moves one PE per cycle along the row, OPPOSITE to the psum
//              (Kung's W1 scheme: each psum meets a new pixel every hop).
//   * WEIGHT TOKEN : {weight, tag} moves along the snake like a psum. A PE
//              takes the token whose tag is 0 into its SHADOW register and
//              passes the others on with tag - 1. The next kernel chunk
//              is loaded this way while the current one computes.
//   * SWAP   : a bit travelling with the psums. When it passes, the shadow
//              weight becomes the active weight. It travels one slot ahead of
//              the first psum of a new chunk, so every psum meets the weights
//              of its own chunk.
//
// TIMING
//   p_q <= p_in + w_act * x_q : the psum on p_in meets the pixel held in x_q
//   in this cycle; the sum leaves through the p_q register (one cycle later).
//
// WIDTHS
//   pixel 8 b, weight 8 b, product 16 b, psum 24 b
//   (largest sum 256 * 255 * 255 = 16,646,400 < 2^24).
// =============================================================================
module pe (
    input             clk,
    input             rst_n,

    // ---- pixel from the upstream PE of this row (or the row's feeder) ------
    input      [7:0]  x_in,
    output reg [7:0]  x_q,

    // ---- partial sum from the previous PE of the snake ----------------------
    input      [23:0] p_in,
    input             pv_in,        // valid: a real output pixel
    input             pf_in,        // final: last kernel chunk of this output
    input             sw_in,        // swap: shadow weight -> active weight
    output reg [23:0] p_q,
    output reg        pv_q,
    output reg        pf_q,
    output reg        sw_q,

    // ---- weight token from the previous PE of the snake --------------------
    input      [7:0]  wt_in,
    input      [5:0]  tag_in,       // hops left: 0 = "this weight is mine"
    input             wv_in,        // a token is present
    output reg [7:0]  wt_q,
    output reg [5:0]  tag_q,
    output reg        wv_q
);

    reg  [7:0]  w_act;              // the weight in use
    reg  [7:0]  w_sh;               // the weight of the next chunk

    wire [15:0] product = w_act * x_q;
    wire        mine    = wv_in && (tag_in == 6'd0);

    // control bits: reset so nothing is valid before the first token
    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            pv_q <= 1'b0;
            pf_q <= 1'b0;
            sw_q <= 1'b0;
            wv_q <= 1'b0;
        end else begin
            pv_q <= pv_in;
            pf_q <= pf_in;
            sw_q <= sw_in;
            wv_q <= wv_in && !mine;             // a captured token stops here
        end
    end

    // data registers: no reset needed (the control bits guard them)
    always @(posedge clk) begin
        x_q   <= x_in;                          // pixel moves on
        p_q   <= p_in + {8'd0, product};        // MAC, then psum moves on
        wt_q  <= wt_in;                         // weight token moves on
        tag_q <= tag_in - 6'd1;
        if (mine)  w_sh  <= wt_in;              // load the next chunk's weight
        if (sw_in) w_act <= w_sh;               // swap chunks
    end

endmodule
