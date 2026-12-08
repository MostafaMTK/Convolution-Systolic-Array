`timescale 1ns/1ps
// =============================================================================
// psum_feeder.v  -  the partial sum entering the snake (PE(0,7)), one per cycle
// =============================================================================
//
// For kernel chunk 0 a psum starts at 0. For the next chunks (K > 8) it is the
// psum the previous chunk left in the psum area of the output RAM, so the
// additions across chunks are done by the array itself:
//
//   stream b (0 = A, 1 = B), output column m  ->  bank b, address 160 + m
//
// One psum slot per cycle, commanded by the controller 2 cycles ahead:
//   cycle t   : command; if it needs the stored psum, read port 1
//   cycle t+1 : the SRAM answers; at the end of t+1 the psum is registered
//   cycle t+2 : the psum is on the snake input
// =============================================================================
module psum_feeder (
    input             clk,
    input             rst_n,

    // ---- command from the controller ------------------------------------------
    input             cmd_v,                // a real output pixel
    input             cmd_v2,               // split mode: same for the second half
    input             cmd_b,                // stream
    input      [5:0]  cmd_m,                // output column
    input             cmd_rd,               // start from the stored psum
    input             cmd_f,                // final chunk
    input             cmd_sw,               // swap the weights

    // ---- port 1 of the output RAM (highest priority) ---------------------------
    output            rd_en,
    output            rd_bank,
    output     [7:0]  rd_addr,
    input      [31:0] dout_bank0,
    input      [31:0] dout_bank1,

    // ---- snake input ------------------------------------------------------------
    output reg [23:0] p,
    output reg        pv,
    output reg        pf,
    output reg        sw,
    output reg        pv2                   // split mode: psum (0) into position 32
);

    assign rd_en   = cmd_rd;
    assign rd_bank = cmd_b;
    assign rd_addr = 8'd160 + {2'd0, cmd_m};

    reg d_v, d_v2, d_f, d_sw, d_rd, d_b;

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            d_v <= 1'b0;  d_f <= 1'b0;  d_sw <= 1'b0;  d_rd <= 1'b0;  d_v2 <= 1'b0;
            pv  <= 1'b0;  pf  <= 1'b0;  sw   <= 1'b0;  pv2 <= 1'b0;
        end else begin
            d_v <= cmd_v;  d_f <= cmd_f;  d_sw <= cmd_sw;  d_rd <= cmd_rd;  d_v2 <= cmd_v2;
            pv  <= d_v;    pf  <= d_f;    sw   <= d_sw;    pv2 <= d_v2;
        end
    end

    always @(posedge clk) begin
        d_b <= cmd_b;
        p   <= d_rd ? (d_b ? dout_bank1[23:0] : dout_bank0[23:0]) : 24'd0;
    end

endmodule
