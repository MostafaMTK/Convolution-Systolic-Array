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
//               cycle. It carries the weight and six control bits:
//                 shift : "take the pixel of your right neighbour now"
//                 mac   : "do a multiply-accumulate with this weight"
//                 first : first MAC of a tile -> start the sum from 0
//                 load  : "start the next kernel row: x <- shadow s"
//                 cap   : "capture the pixel of the PE below into s"
//                 drain : "take the sum of the PE below" (results out)
//   * PIXEL x : moves LEFT one PE per shift (the window slides right).
//   * SHADOW s: the first pixel this PE needs in the NEXT kernel row. Kernel
//               row u+1 of array row i reads image row r0+i+u+1, which is
//               exactly what array row i+1 holds at the start of kernel row u.
//               So s copies x of the PE below (cap, one cycle after that PE
//               started the row) and x takes s when the next row starts
//               (load): no 7-cycle refill per kernel row. Row 7 copies from
//               the bottom feeder instead (an edge input).
//   * RESULT  : there is no separate result register. When a tile is
//               finished, the sums themselves move UP through the acc
//               registers: the drain tokens come 2, 4, ..., 14 cycles after
//               the last MAC, so PE(i) takes the sum of PE(i+1) one cycle
//               before PE(i+1) takes the next one from below. The top row
//               shows row 0's sum, then row 1's two cycles later, ... row 7's
//               14 cycles later. The next tile's first MAC comes 16 or more
//               cycles after the last one (controller), when every sum is out.
//
// TIMING RULE (the whole design follows from it)
//   The shift is applied on the edge where the token ENTERS the PE, so while
//   the token sits in this PE (one cycle) x already holds the right pixel and
//   the MAC uses x_q and w_q together.
//
// WIDTHS
//   pixel 8 b, weight 8 b, product 16 b,
//   acc 24 b: largest sum = 16*16 * 255*255 = 16,646,400 < 2^24 = 16,777,216.
//
// (The token is the same in all 8 PEs of a row, so synthesis keeps one copy
//  of the token registers per row.)
// =============================================================================
module pe (
    input             clk,
    input             rst_n,

    // ---- token coming from the PE above (or the weight feeder for row 0) ---
    input      [7:0]  w_in,
    input             shift_in,
    input             mac_in,
    input             first_in,
    input             load_in,
    input             cap_in,
    input             drain_in,

    // ---- pixel coming from the right neighbour (or this row's feeder) ------
    input      [7:0]  x_in,

    // ---- from the PE below (row 7: bottom feeder pixels, sum 0) -------------
    input      [7:0]  x_dn,
    input      [23:0] acc_dn,

    // ---- registered copies, passed on to the neighbours ----------------------
    output reg [7:0]  w_q,          // token -> PE below
    output reg        shift_q,
    output reg        mac_q,
    output reg        first_q,
    output reg        load_q,
    output reg        cap_q,
    output reg        drain_q,
    output reg [7:0]  x_q,          // pixel -> PE on the left and the PE above
    output reg [23:0] acc_q         // running sum; finished sums -> PE above
);

    // -------------------------------------------------------------------------
    // The multiply-accumulate (combinational part)
    // -------------------------------------------------------------------------
    reg  [7:0]  s_q;                                    // shadow pixel: next kernel row
    wire [15:0] product  = x_q * w_q;                   // 8 b x 8 b = 16 b
    wire [23:0] acc_next = (first_q ? 24'd0 : acc_q) + {8'd0, product};

    // -------------------------------------------------------------------------
    // Control bits: reset to 0 so nothing happens before the first token.
    // -------------------------------------------------------------------------
    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            shift_q <= 1'b0;
            mac_q   <= 1'b0;
            first_q <= 1'b0;
            load_q  <= 1'b0;
            cap_q   <= 1'b0;
            drain_q <= 1'b0;
        end else begin
            // the token moves down one row per cycle
            shift_q <= shift_in;
            mac_q   <= mac_in;
            first_q <= first_in;
            load_q  <= load_in;
            cap_q   <= cap_in;
            drain_q <= drain_in;
        end
    end

    // -------------------------------------------------------------------------
    // Data registers: no reset needed, the control bits above guard them.
    // -------------------------------------------------------------------------
    always @(posedge clk) begin
        w_q <= w_in;                                // weight travels with its token

        if (load_in)                                // incoming token says "load":
            x_q <= s_q;                             //   -> next kernel row's window
        else if (shift_in)                          // incoming token says "shift"
            x_q <= x_in;                            //   -> take the right neighbour's pixel

        if (cap_q)                                  // token in this PE says "capture":
            s_q <= x_dn;                            //   the PE below shows its window now

        if (mac_q)                                  // token in this PE says "MAC"
            acc_q <= acc_next;
        else if (drain_q)                           // ... or "drain": results move up
            acc_q <= acc_dn;
    end

endmodule
