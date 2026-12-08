`timescale 1ns/1ps
// =============================================================================
// weight_feeder.v  -  turns controller commands into tokens for the array top
// =============================================================================
//
// A token = { weight, shift, mac, first, load, cap, drain } (+ emit, which
// does not enter the array: it marks the cycles the top row shows a result). The controller knows the
// control bits and the weight INDEX (wi = u*K + v); this block fetches the
// weight itself from the kernel area of the output RAM and delays the control
// bits by the same two cycles, so weight and bits leave together.
//
// SAME THREE STAGES AS A PIXEL FEEDER
//   S0  command arrives. If wi is lane 0 of a kernel word, start a read of
//       kernel word wi/4  (kernel word k lives in output-RAM bank k mod 2,
//       address 128 + k/2: the kernel area above the output buffer).
//   S1  the SRAM is reading; on the edge at the end of S1: word_q <= dout.
//   S2  token leaves: weight = byte (wi mod 4) of word_q.
//
// The weights are read in order 0, 1, 2, ... K*K-1 for every tile (gaps of
// fill tokens in between do not matter: the word waits in word_q). The
// weight reads have priority on port 1 of the output RAM; the output side
// simply waits for a free cycle (see output_side.v).
// =============================================================================
module weight_feeder (
    input             clk,
    input             rst_n,

    // ---- command from the controller (stage S0) -----------------------------
    input             cmd_shift,
    input             cmd_mac,
    input             cmd_first,
    input             cmd_drain,
    input             cmd_load,
    input             cmd_cap,
    input             cmd_emit,             // not for the array: top-row sums are valid
    input      [7:0]  cmd_wi,               // weight index u*K + v (0..255)

    // ---- read request to port 1 of the output RAM (stage S0) ----------------
    output            rd_en,
    output            rd_bank,
    output     [7:0]  rd_addr,

    // ---- port-1 read data of both output-RAM banks (stage S1) ---------------
    input      [31:0] dout_bank0,
    input      [31:0] dout_bank1,

    // ---- token for the top row of the array (stage S2) ----------------------
    output     [7:0]  tok_w,
    output reg        tok_shift,
    output reg        tok_mac,
    output reg        tok_first,
    output reg        tok_drain,
    output reg        tok_load,
    output reg        tok_cap,
    output reg        tok_emit
);

    // -------------------------------------------------------------------------
    // S0: which kernel word holds weight wi?
    // -------------------------------------------------------------------------
    wire [5:0] kword = cmd_wi[7:2];                  // wi / 4   (0..63)

    assign rd_en   = cmd_mac && (cmd_wi[1:0] == 2'd0);
    assign rd_bank = kword[0];
    assign rd_addr = 8'd128 + kword[5:1];            // kernel area: 128..159

    // -------------------------------------------------------------------------
    // S1 / S2 pipeline: the control bits wait for their weight
    // -------------------------------------------------------------------------
    reg        s1_read, s1_bank;
    reg [1:0]  s1_lane, s2_lane;
    reg        s1_shift, s1_mac, s1_first, s1_drain, s1_load, s1_cap, s1_emit;
    reg [31:0] word_q;

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            s1_read   <= 1'b0;
            s1_shift  <= 1'b0;  s1_mac  <= 1'b0;  s1_first  <= 1'b0;  s1_drain  <= 1'b0;
            s1_load   <= 1'b0;  s1_cap  <= 1'b0;  s1_emit <= 1'b0;
            tok_shift <= 1'b0;  tok_mac <= 1'b0;  tok_first <= 1'b0;  tok_drain <= 1'b0;
            tok_load  <= 1'b0;  tok_cap <= 1'b0;  tok_emit <= 1'b0;
        end else begin
            // S0 -> S1
            s1_read   <= rd_en;
            s1_shift  <= cmd_shift;
            s1_mac    <= cmd_mac;
            s1_first  <= cmd_first;
            s1_drain   <= cmd_drain;
            s1_load   <= cmd_load;
            s1_cap    <= cmd_cap;
            s1_emit   <= cmd_emit;
            // S1 -> S2
            tok_shift <= s1_shift;
            tok_mac   <= s1_mac;
            tok_first <= s1_first;
            tok_drain  <= s1_drain;
            tok_load  <= s1_load;
            tok_cap   <= s1_cap;
            tok_emit  <= s1_emit;
        end
    end

    always @(posedge clk) begin
        s1_bank <= rd_bank;
        s1_lane <= cmd_wi[1:0];
        s2_lane <= s1_lane;
        if (s1_read)                                 // catch the kernel word
            word_q <= s1_bank ? dout_bank1 : dout_bank0;
    end

    assign tok_w = word_q[8*s2_lane +: 8];

endmodule
