`timescale 1ns/1ps
// =============================================================================
// out_ram.v  -  output ring + psums: ONE sky130 1 KB macro (32 x 256)
// =============================================================================
//
// LAYOUT                                        (ws-optimized A4)
//   K <= 8 : addresses 0..255 : circular output buffer, 256 words = 1024 pixels
//                               (word w at address w mod 256)
//   K >  8 : addresses 0..127 : circular output buffer, 128 words = 512 pixels
//                               (word w at address w mod 128)
//            addresses 128..255 : psums between kernel chunks, one 24-bit psum
//                               per word: stream b, column m at 128 + 64b + m
//   (the kernel now lives in the image macros: image_ram.v)
//
// PORTS (sky130_sram_1kbyte_1rw1r_32x256_8)
//   port 0 (read/write): writes only - psums and output words (output_writer.v)
//   port 1 (read only) : psum reads (first priority), output-side reads (the
//                        output side sees the psum read and waits)
//
// Same SRAM conventions as image_ram.v (csb/web active low, 1-cycle read).
// =============================================================================
module out_ram (
    input              clk,

    // ---- write channel (port 0) ---------------------------------------------
    input              w_en,
    input      [7:0]   w_addr,
    input      [31:0]  w_data,
    input      [3:0]   w_mask,

    // ---- read requests (port 1) -----------------------------------------------
    input              ps_rd_en,            // psum feeder
    input      [7:0]   ps_rd_addr,
    input              os_rd_en,            // output side
    input      [7:0]   os_rd_addr,

    // ---- port-1 read data -----------------------------------------------------
    output     [31:0]  p1_dout
);

    wire        p1_csb  = !(ps_rd_en || os_rd_en);
    wire [7:0]  p1_addr = ps_rd_en ? ps_rd_addr : os_rd_addr;

    // port-0 read data is never used (port 0 only writes here)
    wire [31:0] unused_dout0;

    sky130_sram_1kbyte_1rw1r_32x256_8 u_bank0 (
        .clk0  (clk),  .csb0 (!w_en), .web0 (!w_en), .wmask0 (w_mask),
        .addr0 (w_addr), .din0 (w_data), .dout0 (unused_dout0),
        .clk1  (clk),  .csb1 (p1_csb), .addr1 (p1_addr), .dout1 (p1_dout)
    );

endmodule
