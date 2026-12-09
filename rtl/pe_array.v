`timescale 1ns/1ps
// =============================================================================
// pe_array.v  -  the 8 x 8 weight-stationary array (64 identical PEs)
// =============================================================================
//
// THE SNAKE (path of the partial sums and of the weight tokens)
//   Snake position s = 8*i + p   (array row i, position p along that row).
//   Even rows run right-to-left, odd rows left-to-right:
//
//     psum in --> (0,7)->(0,6)-> ... ->(0,0)
//                                        |
//                 (1,0)->(1,1)-> ... ->(1,7)
//                                        |
//                 (2,7)<- ...            v          ... and so on to
//                                                   (7,7) --> psum out
//
//   Every link is between neighbouring PEs: along a row, or one row down
//   at the turns. The psum enters at PE(0,7) and leaves at PE(7,7).
//
// THE PIXELS
//   Row i gets the pixels of ONE image row from its feeder and moves them
//   along the row OPPOSITE to the psum (W1 scheme): even rows enter at the
//   left edge (column 0), odd rows at the right edge (column 7).
//
// WHAT PE(s) HOLDS
//   PE at snake position s = 8i + p holds W[u0+i][v0+p] of the current
//   8x8 kernel chunk (u0, v0). A psum passes the 8 PEs of row i in 8 cycles
//   and meets 8 consecutive pixels of image row r+u0+i there: after all 64
//   PEs it holds the sum of one output pixel over the whole chunk.
//
// Only edge PEs take data from outside: PE(0,7) (psum, weight tokens),
// the end PE of every row (pixels). PE(7,7) delivers the psum.
//
// SPLIT MODE (K <= 4: only 4 kernel rows)
//   The snake is cut in two halves of 32 PEs: position 32 (PE(4,7), right
//   edge) takes a NEW psum from outside instead of position 31's, and
//   position 31 (PE(3,7), right edge) delivers its psum to the outside.
//   Each half computes its own pair of output rows: 2 outputs per cycle.
//   (The weight tokens still run through all 64 PEs.)
//
// FLATTENED BUSES: everything indexed by snake position s.
// =============================================================================
module pe_array (
    input              clk,
    input              rst_n,

    // ---- one pixel per row, entering the row's edge PE ----------------------
    input  [8*8-1:0]   feeder_px,       // row i at [8*i +: 8]

    // ---- psum entering the snake (PE(0,7)) ----------------------------------
    input      [23:0]  in_p,
    input              in_pv,
    input              in_pf,
    input              in_sw,

    // ---- split mode: psum entering position 32 (PE(4,7)) --------------------
    input              split,
    input              in2_pv,

    // ---- weight token entering the snake (PE(0,7)) --------------------------
    input      [7:0]   in_wt,
    input      [5:0]   in_tag,
    input              in_wv,

    // ---- psum leaving position 31 (PE(3,7)), used in split mode -------------
    output     [23:0]  mid_p,
    output             mid_pv,
    output             mid_pf,

    // ---- psum leaving the snake (PE(7,7)) -----------------------------------
    output     [23:0]  out_p,
    output             out_pv,
    output             out_pf
);

    // registered outputs of the PE at snake position s
    wire [64*8-1:0]  x_q;
    wire [64*24-1:0] p_q;
    wire [63:0]      pv_q, pf_q, sw_q;
    wire [64*8-1:0]  wt_q;
    wire [64*6-1:0]  tag_q;
    wire [63:0]      wv_q;

    genvar i, p;
    generate
        for (i = 0; i < 8; i = i + 1) begin : row
            for (p = 0; p < 8; p = p + 1) begin : pos
                localparam S = 8*i + p;

                wire [7:0]  x_in;
                wire [23:0] p_in;
                wire        pv_in, pf_in, sw_in;
                wire [7:0]  wt_in;
                wire [5:0]  tag_in;
                wire        wv_in;

                // pixel: from the feeder at p = 7, else from position p+1
                if (p == 7) begin : px_edge
                    assign x_in = feeder_px[8*i +: 8];
                end else begin : px_next
                    assign x_in = x_q[8*(S+1) +: 8];
                end

                // psum and weight token: from the outside at s = 0,
                // else from snake position s - 1 (a neighbour)
                if (S == 0) begin : snake_in
                    assign p_in   = in_p;   assign pv_in = in_pv;
                    assign pf_in  = in_pf;  assign sw_in = in_sw;
                    assign wt_in  = in_wt;  assign tag_in = in_tag;
                    assign wv_in  = in_wv;
                end else if (S == 32) begin : snake_mid
                    // split mode: a new psum enters the second half here
                    assign p_in   = split ? 24'd0  : p_q[24*31 +: 24];
                    assign pv_in  = split ? in2_pv : pv_q[31];
                    assign pf_in  = split ? in_pf  : pf_q[31];
                    assign sw_in  = split ? in_sw  : sw_q[31];
                    assign wt_in  = wt_q[8*31 +: 8];
                    assign tag_in = tag_q[6*31 +: 6];
                    assign wv_in  = wv_q[31];
                end else begin : snake_prev
                    assign p_in   = p_q[24*(S-1) +: 24];
                    assign pv_in  = pv_q[S-1];
                    assign pf_in  = pf_q[S-1];
                    assign sw_in  = sw_q[S-1];
                    assign wt_in  = wt_q[8*(S-1) +: 8];
                    assign tag_in = tag_q[6*(S-1) +: 6];
                    assign wv_in  = wv_q[S-1];
                end

                pe u_pe (
                    .clk (clk), .rst_n (rst_n),
                    .x_in (x_in), .x_q (x_q[8*S +: 8]),
                    .p_in (p_in), .pv_in (pv_in), .pf_in (pf_in), .sw_in (sw_in),
                    .p_q (p_q[24*S +: 24]), .pv_q (pv_q[S]), .pf_q (pf_q[S]),
                    .sw_q (sw_q[S]),
                    .wt_in (wt_in), .tag_in (tag_in), .wv_in (wv_in),
                    .wt_q (wt_q[8*S +: 8]), .tag_q (tag_q[6*S +: 6]), .wv_q (wv_q[S])
                );
            end
        end
    endgenerate

    assign mid_p  = p_q[24*31 +: 24];
    assign mid_pv = pv_q[31];
    assign mid_pf = pf_q[31];

    assign out_p  = p_q[24*63 +: 24];
    assign out_pv = pv_q[63];
    assign out_pf = pf_q[63];

endmodule
