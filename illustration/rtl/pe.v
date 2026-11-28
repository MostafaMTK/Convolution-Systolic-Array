`timescale 1ns/1ps
// =============================================================================
// pe.v  -  one Processing Element (PE) of the 8x8 output-stationary array
// =============================================================================
//
// WHAT IT COMPUTES
//   Each PE owns ONE output pixel of the current 8x8 output tile and keeps its
//   running sum (acc) inside the PE: this is the "output-stationary" dataflow.
//
//       acc  <-  acc + x * w        (one multiply-accumulate per MAC token)
//
// WHAT MOVES THROUGH IT (neighbours only, one hop per clock)
//
//                  token (w, shift, mac, first, last)   from the PE above
//                                 |
//                                 v
//      pixel  x  <-------------[  PE  ]<------------- pixel x from the right
//      (to the left neighbour)    |  ^
//                                 |  |  result chain (res) from the PE below
//                                 v  |
//                  token to the PE below,  res goes up to the PE above
//
//   * TOKEN   : enters at the top of the array and moves DOWN one row per
//               cycle. It carries the weight and four control bits:
//                 shift : "take the pixel of your right neighbour now"
//                 mac   : "do a multiply-accumulate with this weight"
//                 first : first MAC of a tile -> start the sum from 0
//                 last  : last  MAC of a tile -> copy the finished sum to res
//   * PIXEL x : moves LEFT one PE per shift (the window slides right).
//   * RESULT  : when a tile is finished, the sum is copied into res and then
//               moves UP one row per cycle to the top edge of the array.
//
// TIMING RULE (the whole design follows from it)
//   The shift is applied on the edge where the token ENTERS the PE, so while
//   the token sits in this PE (one cycle) x already holds the right pixel and
//   the MAC uses x_q and w_q together.
//
// WIDTHS
//   pixel 8 b, weight 8 b, product 16 b,
//   acc 24 b: largest sum = 16*16 * 255*255 = 16,646,400 < 2^24 = 16,777,216.
// =============================================================================
module pe (
    input             clk,
    input             rst_n,

    // ---- token coming from the PE above (or the weight feeder for row 0) ---
    input      [7:0]  w_in,
    input             shift_in,
    input             mac_in,
    input             first_in,
    input             last_in,

    // ---- pixel coming from the right neighbour (or this row's feeder) ------
    input      [7:0]  x_in,

    // ---- result chain coming from the PE below (row 7: tied to 0) ----------
    input      [23:0] res_in,
    input             res_valid_in,

    // ---- registered copies, passed on to the neighbours ----------------------
    output reg [7:0]  w_q,          // token -> PE below
    output reg        shift_q,
    output reg        mac_q,
    output reg        first_q,
    output reg        last_q,
    output reg [7:0]  x_q,          // pixel -> PE on the left
    output reg [23:0] res_q,        // result -> PE above
    output reg        res_valid_q
);

    // -------------------------------------------------------------------------
    // The multiply-accumulate (combinational part)
    // -------------------------------------------------------------------------
    reg  [23:0] acc;                                    // the running sum
    wire [15:0] product  = x_q * w_q;                   // 8 b x 8 b = 16 b
    wire [23:0] acc_next = (first_q ? 24'd0 : acc) + product;

    wire finish_tile = mac_q & last_q;                  // last MAC of the tile

    // -------------------------------------------------------------------------
    // Control bits: reset to 0 so nothing happens before the first token.
    // -------------------------------------------------------------------------
    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            shift_q     <= 1'b0;
            mac_q       <= 1'b0;
            first_q     <= 1'b0;
            last_q      <= 1'b0;
            res_valid_q <= 1'b0;
        end else begin
            // the token moves down one row per cycle
            shift_q     <= shift_in;
            mac_q       <= mac_in;
            first_q     <= first_in;
            last_q      <= last_in;
            // a result is born here (finish_tile) or comes up from below
            res_valid_q <= finish_tile ? 1'b1 : res_valid_in;
        end
    end

    // -------------------------------------------------------------------------
    // Data registers: no reset needed, the control bits above guard them.
    // -------------------------------------------------------------------------
    always @(posedge clk) begin
        w_q <= w_in;                                // weight travels with its token

        if (shift_in)                               // incoming token says "shift"
            x_q <= x_in;                            //   -> take the right neighbour's pixel

        if (mac_q)                                  // token in this PE says "MAC"
            acc <= acc_next;

        // res: capture the finished sum, otherwise pass the chain upwards
        res_q <= finish_tile ? acc_next : res_in;
    end

endmodule
