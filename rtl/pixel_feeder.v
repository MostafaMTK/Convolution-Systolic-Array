`timescale 1ns/1ps
// =============================================================================
// pixel_feeder.v  -  supplies one pixel per shift to the right edge of ONE row
// =============================================================================
//
// There are 8 feeders, one per array row. Feeder i streams image row
//     R = r0 + u + i                     (r0: tile row, u: kernel row)
// columns c0, c0+1, c0+2, ... into PE(i,7), one pixel per "shift" token.
//
// THE COMMAND CHAIN (how feeder i gets its skew)
//   The controller issues one command per cycle: {shift, row = r0+u, col}.
//   Feeder 0 receives it directly; every feeder registers it and passes it to
//   the next feeder, so feeder i sees the command exactly i cycles later -
//   the same i cycles the token needs to reach array row i.
//
// THREE-STAGE PIPELINE PER FEEDER (S0 -> S1 -> S2)
//   The SRAM macro answers one cycle after a read, and its output turns to X
//   shortly after the next clock edge (see the PDK model), so the word is
//   caught in a register (word_q) on that edge.
//
//     S0  command arrives. If this pixel is lane 0 of a word, start a read:
//         bank = R mod 2, address = (R mod 24) / 2 * 16 + col / 4.
//     S1  the SRAM is reading. On the edge at the end of S1: word_q <= dout.
//     S2  pixel = byte 'lane' of word_q  ->  PE(i,7) loads it on this edge,
//         together with the token entering row i.
//
//   Lanes 1..3 of a word need no read: the word stays in word_q.
//
// WHY THE READS NEVER COLLIDE
//   Every kernel row starts on a cycle that is a multiple of 4 (the controller
//   pads each row to a multiple of 4 commands) and its first lane-0 pixel is
//   command 1 of the row (row 0: column c0 after one idle command; rows 1..:
//   column c0+8 after the load). So feeder i only ever reads on cycles
//   = i+1 (mod 4), and two feeders read in the same cycle only if they are
//   i and i+4. Feeders 0..3 use SRAM port 0, feeders 4..7 use port 1.
// =============================================================================
module pixel_feeder #(
    parameter ROW = 0                      // which array row this feeder serves
) (
    input             clk,
    input             rst_n,

    // ---- command for this row (already delayed by ROW cycles) ---------------
    input             cmd_shift,
    input             cmd_bot,              // only passed on (bottom feeder)
    input             cmd_cap,              // only passed on (bottom feeder)
    input      [4:0]  cmd_slot,             // ring slot of row r0 + u (this feeder adds ROW)
    input      [6:0]  cmd_col,              // column of the pixel shifted in

    // ---- the same command, one cycle later, for the next feeder -------------
    output reg        next_shift,
    output reg        next_bot,
    output reg        next_cap,
    output reg [4:0]  next_slot,
    output reg [6:0]  next_col,

    // ---- read request to the image RAM (stage S0) ----------------------------
    output            rd_en,
    output            rd_bank,              // image row R mod 2
    output     [7:0]  rd_addr,              // word inside that bank

    // ---- read data from this feeder's port of both banks (stage S1) ---------
    input      [31:0] dout_bank0,
    input      [31:0] dout_bank1,

    // ---- pixel for PE(ROW,7) (stage S2) --------------------------------------
    output     [7:0]  pixel
);

    // -------------------------------------------------------------------------
    // S0: address of the pixel this command asks for
    // -------------------------------------------------------------------------
    // ring slot of image row R = r0 + u + i: (slot of r0 + u) + i, mod 24
    wire [5:0] slot_sum  = {1'b0, cmd_slot} + ROW;
    wire [4:0] slot      = (slot_sum >= 6'd24) ? slot_sum[4:0] - 5'd24 : slot_sum[4:0];
    wire [1:0] lane      = cmd_col[1:0];            // byte inside the word

    // Image rows are stored word-aligned, 16 words (64 pixels) per row, in a
    // ring of 24 rows: even rows in bank 0 and odd rows in bank 1 (image_ram.v).
    // (Rows/columns past the image only feed PEs whose results are discarded,
    //  so the address may simply wrap.)
    assign rd_en   = cmd_shift && (lane == 2'd0);   // a new word is needed
    assign rd_bank = slot[0];                       // = R mod 2 (24 is even)
    assign rd_addr = {slot[4:1], cmd_col[5:2]};

    // -------------------------------------------------------------------------
    // S1 and S2 registers
    // -------------------------------------------------------------------------
    reg        s1_read;                             // a read was started in S0
    reg        s1_bank;
    reg [1:0]  s1_lane;
    reg [1:0]  s2_lane;
    reg [31:0] word_q;                              // the 4 pixels being fed

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            s1_read    <= 1'b0;
            next_shift <= 1'b0;
            next_bot   <= 1'b0;
            next_cap   <= 1'b0;
        end else begin
            s1_read    <= rd_en;
            next_shift <= cmd_shift;
            next_bot   <= cmd_bot;
            next_cap   <= cmd_cap;
        end
    end

    always @(posedge clk) begin
        // pass the command on to the feeder of the next row
        next_slot <= cmd_slot;
        next_col <= cmd_col;

        // S0 -> S1
        s1_bank  <= rd_bank;
        s1_lane  <= lane;

        // S1 -> S2: catch the SRAM word on the only edge where it is valid
        if (s1_read)
            word_q <= s1_bank ? dout_bank1 : dout_bank0;
        s2_lane <= s1_lane;
    end

    // S2: pick the byte (pixel p sits in bits 8*(p mod 4) + 7 .. 8*(p mod 4))
    assign pixel = word_q[8*s2_lane +: 8];

endmodule
