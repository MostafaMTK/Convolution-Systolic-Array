`timescale 1ns/1ps
// =============================================================================
// bottom_feeder.v  -  the 8 pixels that array row 7 copies into its shadows
// =============================================================================
//
// Array row i starts kernel row u+1 with the window that row i+1 showed at
// the start of kernel row u (pe.v). Row 7 has no row below: this feeder plays
// "row 8". For every kernel row u < K-1 it fetches image row R = r0 + u + 8,
// columns c0 .. c0+7 (two words), and shows them to the bottom PEs during the
// cycle in which row 7 holds the v = 1 token (the 'cap' cycle).
//
// It sits at the end of the feeder chain (command delayed 8 cycles), so its
// S2 cycle is the cycle the token sits in row 7, exactly like a 9th feeder.
//
// WHEN IT READS (no collision with the 8 pixel feeders)
//   The commands with v = 0 come on cycles = 0 (mod 4) and arrive here 8
//   cycles later, still = 0 (mod 4). The pixel feeders that read in that
//   cycle are 3 and 7; feeder 7 reads image row r0+u+7 (other bank), and
//   feeder 3 reads row r0+u+3 (other bank) as long as the kernel row is at
//   least 8 commands long (K >= 5). So:
//     K >= 5 : both words on the v = 0 command, word 0 on port 1, word 1 on port 0
//     K <= 4 : word 0 on the v = 0 command (port 1), word 1 one cycle later on
//              the v = 1 command (port 1; the only port-1 reader then is
//              feeder 4, which already reads the next kernel row: other bank)
//   The two words are held until the next fetch (at least 4 cycles later),
//   so they are still valid in the cap cycle.
// =============================================================================
module bottom_feeder (
    input             clk,
    input             rst_n,
    input             small_k,              // K <= 4

    // ---- command at the end of the feeder chain (8 cycles after issue) ------
    input             cmd_bot,              // v = 0 of a kernel row u < K-1
    input             cmd_cap,              // v = 1 of a kernel row u < K-1
    input      [4:0]  cmd_slot,             // ring slot of row r0 + u
    input      [6:0]  cmd_col,              // c0 + 7 on cmd_bot, c0 + 8 on cmd_cap

    // ---- read requests (port 0 / port 1 of bank 'rd_bank') ------------------
    output            rd0_en,
    output            rd1_en,
    output            rd_bank,
    output     [7:0]  rd0_addr,
    output     [7:0]  rd1_addr,
    input      [31:0] p0_dout_bank0,
    input      [31:0] p0_dout_bank1,
    input      [31:0] p1_dout_bank0,
    input      [31:0] p1_dout_bank1,

    // ---- the 8 pixels for the bottom row (column j at [8*j +: 8]) -----------
    output     [63:0] pixels
);

    // ring slot of R = r0 + u + 8 (mod 24)
    wire [5:0] slot_sum  = {1'b0, cmd_slot} + 6'd8;
    wire [4:0] slot      = (slot_sum >= 6'd24) ? slot_sum[4:0] - 5'd24 : slot_sum[4:0];
    wire [6:0] c7        = cmd_bot ? cmd_col : cmd_col - 7'd1;   // c0 + 7 in both cases
    wire [3:0] word0     = {c7[6:3], 1'b0};         // c0 / 4      (c0 = multiple of 8)

    assign rd_bank  = slot[0];
    assign rd0_en   = cmd_bot && !small_k;                       // word 1, K >= 5
    assign rd1_en   = cmd_bot || (cmd_cap && small_k);           // word 0 (then word 1)
    assign rd0_addr = {slot[4:1], word0[3:1], 1'b1};          // word 1
    assign rd1_addr = {slot[4:1], word0[3:1], !cmd_bot};      // word 0 (word 1 on cap)

    reg        s1_lo, s1_hi0, s1_hi1, s1_bank;
    reg [31:0] lo_q, hi_q;

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            s1_lo  <= 1'b0;  s1_hi0 <= 1'b0;  s1_hi1 <= 1'b0;
        end else begin
            s1_lo  <= cmd_bot;                          // word 0 via port 1
            s1_hi0 <= rd0_en;                           // word 1 via port 0
            s1_hi1 <= cmd_cap && small_k;               // word 1 via port 1
        end
    end

    always @(posedge clk) begin
        s1_bank <= rd_bank;
        if (s1_lo)  lo_q <= s1_bank ? p1_dout_bank1 : p1_dout_bank0;
        if (s1_hi0) hi_q <= s1_bank ? p0_dout_bank1 : p0_dout_bank0;
        if (s1_hi1) hi_q <= s1_bank ? p1_dout_bank1 : p1_dout_bank0;
    end

    assign pixels = {hi_q, lo_q};

endmodule
