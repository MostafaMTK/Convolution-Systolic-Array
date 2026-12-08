`timescale 1ns/1ps
// =============================================================================
// pe_array.v  -  the 8 x 8 systolic array (64 identical PEs, neighbours only)
// =============================================================================
//
// MAPPING (output-stationary, one 8x8 output tile at a time)
//   PE(i,j)  (row i = 0..7 top to bottom, column j = 0..7 left to right)
//   accumulates the output pixel  out[r0+i][c0+j]  of the tile at (r0, c0):
//
//       out[r0+i][c0+j] = sum over u,v of  I[r0+i+u][c0+j+v] * W[u][v]
//
// WHO TALKS TO WHOM
//
//         token (weight + control) enters ALL 8 top PEs, then moves down
//            |      |      |      |      |      |      |      |
//            v      v      v      v      v      v      v      v
//   row 0  [PE]<-[PE]<-[PE]<-[PE]<-[PE]<-[PE]<-[PE]<-[PE]<- pixel feeder 0
//   row 1  [PE]<-[PE]<-[PE]<-[PE]<-[PE]<-[PE]<-[PE]<-[PE]<- pixel feeder 1
//    ...                         pixels move LEFT                ...
//   row 7  [PE]<-[PE]<-[PE]<-[PE]<-[PE]<-[PE]<-[PE]<-[PE]<- pixel feeder 7
//
//   Results move UP the same columns (separate res registers) and leave from
//   the top edge: one finished tile row every 2 cycles.
//
//   Pixels also move UP into the shadow registers (pe.v): row i copies the
//   window of row i+1; the bottom row copies the bottom feeder's 8 pixels.
//
//   Only edge PEs receive data from outside: the top row gets the token, the
//   right column gets the pixels, the bottom row gets the next-row window.
//   Every other link is PE -> neighbour PE.
//
// THE SKEW
//   The token reaches row i exactly i cycles after row 0, so row i does the
//   same work as row 0, i cycles later. The pixel feeders are delayed the same
//   way (see pixel_feeder.v), so every row stays consistent with its token.
//
// FLATTENED BUSES (Verilog-2005 has no 2-D ports)
//   PE number  n = 8*i + j.   An 8-bit value of PE n sits at  bus[8*n +: 8].
// =============================================================================
module pe_array (
    input              clk,
    input              rst_n,

    // ---- token entering the top row (same for all 8 columns) ----------------
    input       [7:0]  top_w,
    input              top_shift,
    input              top_mac,
    input              top_first,
    input              top_last,
    input              top_load,
    input              top_cap,

    // ---- one pixel per row, entering the right-most PE of that row ----------
    input  [8*8-1:0]   feeder_px,       // row i at [8*i +: 8]

    // ---- one pixel per column, entering the bottom PE (its "pixel below") --
    input  [8*8-1:0]   bottom_px,       // column j at [8*j +: 8]

    // ---- finished sums leaving the top edge (one per column) ----------------
    output [8*24-1:0]  top_res,         // column j at [24*j +: 24]
    output             top_res_valid    // a tile row is on top_res this cycle
);

    // -------------------------------------------------------------------------
    // Wires between PEs. Every PE drives its own registered outputs; the
    // neighbours just read them.
    // -------------------------------------------------------------------------
    wire [64*8-1:0]  w_q;               // weight register of PE n
    wire [63:0]      shift_q, mac_q, first_q, last_q, load_q, cap_q;
    wire [64*8-1:0]  x_q;               // pixel register of PE n
    wire [64*24-1:0] res_q;             // result register of PE n
    wire [63:0]      res_valid_q;

    genvar i, j;
    generate
        for (i = 0; i < 8; i = i + 1) begin : row
            for (j = 0; j < 8; j = j + 1) begin : col

                // ---- where this PE's inputs come from -----------------------
                wire [7:0]  w_in;
                wire        shift_in, mac_in, first_in, last_in, load_in, cap_in;
                wire [7:0]  x_in, x_dn;
                wire [23:0] res_in;
                wire        res_valid_in;

                // token: from the top edge for row 0, else from the PE above
                if (i == 0) begin : token_from_top
                    assign w_in     = top_w;
                    assign shift_in = top_shift;
                    assign mac_in   = top_mac;
                    assign first_in = top_first;
                    assign last_in  = top_last;
                    assign load_in  = top_load;
                    assign cap_in   = top_cap;
                end else begin : token_from_above
                    assign w_in     = w_q    [8*(8*(i-1)+j) +: 8];
                    assign shift_in = shift_q[8*(i-1)+j];
                    assign mac_in   = mac_q  [8*(i-1)+j];
                    assign first_in = first_q[8*(i-1)+j];
                    assign last_in  = last_q [8*(i-1)+j];
                    assign load_in  = load_q [8*(i-1)+j];
                    assign cap_in   = cap_q  [8*(i-1)+j];
                end

                // pixel: from the row's feeder for column 7, else from the right PE
                if (j == 7) begin : pixel_from_feeder
                    assign x_in = feeder_px[8*i +: 8];
                end else begin : pixel_from_right
                    assign x_in = x_q[8*(8*i+j+1) +: 8];
                end

                // pixel below: the bottom feeder for row 7, else the PE below
                if (i == 7) begin : below_from_feeder
                    assign x_dn = bottom_px[8*j +: 8];
                end else begin : below_from_pe
                    assign x_dn = x_q[8*(8*(i+1)+j) +: 8];
                end

                // result chain: nothing below row 7, else from the PE below
                if (i == 7) begin : res_from_nothing
                    assign res_in       = 24'd0;
                    assign res_valid_in = 1'b0;
                end else begin : res_from_below
                    assign res_in       = res_q[24*(8*(i+1)+j) +: 24];
                    assign res_valid_in = res_valid_q[8*(i+1)+j];
                end

                pe u_pe (
                    .clk          (clk),
                    .rst_n        (rst_n),
                    .w_in         (w_in),
                    .shift_in     (shift_in),
                    .mac_in       (mac_in),
                    .first_in     (first_in),
                    .last_in      (last_in),
                    .load_in      (load_in),
                    .cap_in       (cap_in),
                    .x_in         (x_in),
                    .x_dn         (x_dn),
                    .res_in       (res_in),
                    .res_valid_in (res_valid_in),
                    .w_q          (w_q    [8*(8*i+j) +: 8]),
                    .shift_q      (shift_q[8*i+j]),
                    .mac_q        (mac_q  [8*i+j]),
                    .first_q      (first_q[8*i+j]),
                    .last_q       (last_q [8*i+j]),
                    .load_q       (load_q [8*i+j]),
                    .cap_q        (cap_q  [8*i+j]),
                    .x_q          (x_q    [8*(8*i+j) +: 8]),
                    .res_q        (res_q  [24*(8*i+j) +: 24]),
                    .res_valid_q  (res_valid_q[8*i+j])
                );
            end
        end

        // ---- the top row's result registers are the array's result output ---
        for (j = 0; j < 8; j = j + 1) begin : top_out
            assign top_res[24*j +: 24] = res_q[24*j +: 24];      // PE(0,j)
        end
    endgenerate

    // all columns run in lock-step, so column 0's valid bit speaks for the row
    assign top_res_valid = res_valid_q[0];

endmodule
