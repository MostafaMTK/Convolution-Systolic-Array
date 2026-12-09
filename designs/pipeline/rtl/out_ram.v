`timescale 1ns/1ps
// =============================================================================
// out_ram.v  -  2 KB output buffer + kernel store: two sky130 1 KB macros (32 x 256)
// =============================================================================
//
// LAYOUT (word-interleaved: global word w -> bank w mod 2, address w/2)
//   addresses   0..127 of each bank : circular output buffer, 256 words
//                                     = 1024 output pixels (two bands of 8 rows)
//   addresses 128..159 of each bank : the kernel, 64 words = 256 weights
//
// PORTS OF EACH MACRO (sky130_sram_1kbyte_1rw1r_32x256_8)
//   port 0 (read/write): writes only - kernel words while loading,
//                        result words while computing (2 write channels:
//                        the two channels always target different banks)
//   port 1 (read only) : weight reads (priority) and output-side reads
//                        (the output side never asks for a bank the weight
//                        feeder is using in the same cycle)
//
// Same SRAM conventions as image_ram.v (csb/web active low, 1-cycle read).
// =============================================================================
module out_ram (
    input              clk,

    // ---- write channel A and B (port 0) ---------------------------------------
    input              wa_en,
    input              wa_bank,
    input      [7:0]   wa_addr,
    input      [31:0]  wa_data,
    input      [3:0]   wa_mask,
    input              wb_en,
    input              wb_bank,
    input      [7:0]   wb_addr,
    input      [31:0]  wb_data,
    input      [3:0]   wb_mask,
    input              kc_en,               // kernel write (overlapped jobs: never
    input              kc_bank,             //   on a bank that wa/wb use this cycle)
    input      [7:0]   kc_addr,
    input      [31:0]  kc_data,

    // ---- read requests (port 1) -----------------------------------------------
    input              wt_rd_en,            // weight feeder
    input              wt_rd_bank,
    input      [7:0]   wt_rd_addr,
    input              os_rd_en,            // output side
    input              os_rd_bank,
    input      [7:0]   os_rd_addr,

    // ---- port-1 read data of each bank ----------------------------------------
    output     [31:0]  p1_dout_bank0,
    output     [31:0]  p1_dout_bank1
);

    // bank b of each signal sits at bit b / at [width*b +: width]
    reg [1:0]  p0_csb, p0_web, p1_csb;
    reg [7:0]  p0_mask;
    reg [15:0] p0_addr, p1_addr;
    reg [63:0] p0_din;

    integer b;
    always @* begin
        for (b = 0; b < 2; b = b + 1) begin
            // defaults: both ports idle
            p0_csb[b] = 1'b1;  p0_web[b] = 1'b1;  p0_mask[4*b +: 4] = 4'b0000;
            p0_addr[8*b +: 8] = 8'd0;  p0_din[32*b +: 32] = 32'd0;
            p1_csb[b] = 1'b1;  p1_addr[8*b +: 8] = 8'd0;

            // port 0: the write channel that targets this bank
            if (wa_en && wa_bank == b) begin
                p0_csb[b] = 1'b0;  p0_web[b] = 1'b0;
                p0_addr[8*b +: 8] = wa_addr;  p0_din[32*b +: 32] = wa_data;
                p0_mask[4*b +: 4] = wa_mask;
            end else if (wb_en && wb_bank == b) begin
                p0_csb[b] = 1'b0;  p0_web[b] = 1'b0;
                p0_addr[8*b +: 8] = wb_addr;  p0_din[32*b +: 32] = wb_data;
                p0_mask[4*b +: 4] = wb_mask;
            end else if (kc_en && kc_bank == b) begin
                p0_csb[b] = 1'b0;  p0_web[b] = 1'b0;
                p0_addr[8*b +: 8] = kc_addr;  p0_din[32*b +: 32] = kc_data;
                p0_mask[4*b +: 4] = 4'b1111;
            end

            // port 1: weight read first, otherwise the output side
            if (wt_rd_en && wt_rd_bank == b) begin
                p1_csb[b] = 1'b0;  p1_addr[8*b +: 8] = wt_rd_addr;
            end else if (os_rd_en && os_rd_bank == b) begin
                p1_csb[b] = 1'b0;  p1_addr[8*b +: 8] = os_rd_addr;
            end
        end
    end

    // port-0 read data is never used (port 0 only writes here)
    wire [31:0] unused_dout0_bank0, unused_dout0_bank1;

    sky130_sram_1kbyte_1rw1r_32x256_8 u_bank0 (
        .clk0  (clk),  .csb0 (p0_csb[0]), .web0 (p0_web[0]), .wmask0 (p0_mask[3:0]),
        .addr0 (p0_addr[7:0]), .din0 (p0_din[31:0]), .dout0 (unused_dout0_bank0),
        .clk1  (clk),  .csb1 (p1_csb[0]), .addr1 (p1_addr[7:0]), .dout1 (p1_dout_bank0)
    );

    sky130_sram_1kbyte_1rw1r_32x256_8 u_bank1 (
        .clk0  (clk),  .csb0 (p0_csb[1]), .web0 (p0_web[1]), .wmask0 (p0_mask[7:4]),
        .addr0 (p0_addr[15:8]), .din0 (p0_din[63:32]), .dout0 (unused_dout0_bank1),
        .clk1  (clk),  .csb1 (p1_csb[1]), .addr1 (p1_addr[15:8]), .dout1 (p1_dout_bank1)
    );

endmodule
