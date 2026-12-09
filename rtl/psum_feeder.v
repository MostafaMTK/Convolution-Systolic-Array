`timescale 1ns/1ps
// =============================================================================
// psum_feeder.v  -  the partial sum entering the snake (PE(0,7)), one per cycle
// =============================================================================
//
// For kernel chunk 0 a psum starts at 0. For the next chunks (K > 8) it is the
// psum the previous chunk left in the psum area of the output RAM, so the
// additions across chunks are done by the array itself:
//
//   stream b (0 = A, 1 = B), output column m  ->  address 128 + 64b + m
//   (the single output macro, out_ram.v)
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
    input             cmd_b,                // stream
    input      [5:0]  cmd_m,                // output column
    input             cmd_rd,               // start from the stored psum
    input             cmd_sw,               // swap the weights

    // ---- port 1 of the output RAM (highest priority) ---------------------------
    output            rd_en,
    output     [7:0]  rd_addr,
    input      [31:0] dout,

    // ---- snake input ------------------------------------------------------------
    output reg [23:0] p,
    output reg        sw
);

    assign rd_en   = cmd_rd;
    assign rd_addr = {1'b1, cmd_b, cmd_m};

    reg d_sw, d_rd;

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            d_sw <= 1'b0;  d_rd <= 1'b0;  sw <= 1'b0;
        end else begin
            d_sw <= cmd_sw;  d_rd <= cmd_rd;  sw <= d_sw;
        end
    end

    always @(posedge clk) begin
        p   <= d_rd ? dout[23:0] : 24'd0;
    end

endmodule
