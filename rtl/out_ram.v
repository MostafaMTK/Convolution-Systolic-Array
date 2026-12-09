`timescale 1ns/1ps
// =============================================================================
// out_ram.v  -  1 KB output buffer: one sky130 1 KB SRAM macro (32 x 256)
// =============================================================================
//
// LAYOUT (row-aligned, like the image ring)
//   output row r lives in slot r mod 16, 16 words (64 pixels) per slot:
//       output pixel (r, c)  ->  address (r mod 16) * 16 + c/4,  byte c mod 4
//   16 slots = two bands of 8 rows: the array fills one band while the
//   output side still reads the previous one (controller: room check).
//   Each tile row (8 pixels, c0 = multiple of 8) is exactly 2 aligned words,
//   so ONE write port is enough (output_writer.v); the output side packs the
//   rows back into the continuous stream (output_side.v).
//
// PORTS (sky130_sram_1kbyte_1rw1r_32x256_8)
//   port 0 (read/write): result writes only
//   port 1 (read only) : output-side reads only
//
// Same SRAM conventions as image_ram.v (csb/web active low, 1-cycle read).
// =============================================================================
module out_ram (
    input              clk,

    // ---- result writes (port 0) -------------------------------------------------
    input              wr_en,
    input      [7:0]   wr_addr,
    input      [31:0]  wr_data,
    input      [3:0]   wr_mask,

    // ---- output-side reads (port 1) ---------------------------------------------
    input              rd_en,
    input      [7:0]   rd_addr,
    output     [31:0]  dout
);

    // port-0 read data is never used (port 0 only writes here)
    wire [31:0] unused_dout0;

    sky130_sram_1kbyte_1rw1r_32x256_8 u_bank0 (
        .clk0  (clk),  .csb0 (!wr_en), .web0 (!wr_en), .wmask0 (wr_mask),
        .addr0 (wr_addr), .din0 (wr_data), .dout0 (unused_dout0),
        .clk1  (clk),  .csb1 (!rd_en), .addr1 (rd_addr), .dout1 (dout)
    );

endmodule
