`timescale 1ns/1ps
// =============================================================================
// image_ram.v  -  2 KB image ring: two sky130 1 KB SRAM macros (32 x 256)
// =============================================================================
//
// A RING OF 32 IMAGE ROWS (row-aligned, see input_side.v)
//   The array never needs more than the rows of one band (8 + K - 1 <= 23)
//   plus the rows of the next band being loaded, so only 32 rows are kept:
//
//       pixel (R, C)  ->  slot R mod 32,  bank R mod 2,
//                         address (R mod 32)/2 * 16 + C/4,  byte C mod 4
//
//   16 slots per bank x 16 words = 256 words = one 1 KB macro.
//   The input side writes row R only when row R - 32 is no longer read
//   (controller: free_row), and the controller starts a kernel row only when
//   every row it reads has been written (rows_done).
//
// PORTS OF EACH MACRO (sky130_sram_1kbyte_1rw1r_32x256_8)
//   port 0 (read/write): reads of feeders 0..3 and of the bottom feeder (K>=5);
//                        image writes only in cycles where no read uses it
//                        (p0_busy tells the input side)
//   port 1 (read only) : reads of feeders 4..7 and of the bottom feeder
//
// SRAM CONVENTIONS (OpenRAM macros)
//   csb = chip select, ACTIVE LOW;  web = write enable, ACTIVE LOW
//   wmask = which bytes of the word are written (1 = write)
//   inputs are sampled on the rising edge; read data is valid in the NEXT
//   cycle only (it goes to X shortly after the following edge)
//
// The read requests never collide (see pixel_feeder.v, bottom_feeder.v), so
// each port simply takes the request that targets its bank.
// =============================================================================
module image_ram (
    input              clk,

    // ---- writes from the input side (only to a bank whose port 0 is free) --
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

    // ---- read requests of the 8 pixel feeders --------------------------------
    input      [7:0]   rd_en,               // feeder f at bit f
    input      [7:0]   rd_bank,
    input      [8*8-1:0] rd_addr,           // feeder f at [8*f +: 8]

    // ---- reads of the bottom feeder ------------------------------------------
    input              bt_rd0_en,           // port 0
    input              bt_rd1_en,           // port 1
    input              bt_rd_bank,
    input      [7:0]   bt_rd0_addr,
    input      [7:0]   bt_rd1_addr,

    // ---- port 0 of bank b is read in this cycle (bit b) ----------------------
    output reg [1:0]   p0_busy,

    // ---- read data: port 0 and port 1 of each bank ---------------------------
    output     [31:0]  p0_dout_bank0,       // -> feeders 0..3, bottom feeder
    output     [31:0]  p0_dout_bank1,
    output     [31:0]  p1_dout_bank0,       // -> feeders 4..7, bottom feeder
    output     [31:0]  p1_dout_bank1
);

    // -------------------------------------------------------------------------
    // Port-0 and port-1 control of each bank, chosen request by request
    // -------------------------------------------------------------------------
    // bank b of each signal sits at bit b / at [width*b +: width]
    reg [1:0]  p0_csb, p0_web, p1_csb;
    reg [7:0]  p0_mask;
    reg [15:0] p0_addr, p1_addr;
    reg [63:0] p0_din;

    integer b, f;
    always @* begin
        for (b = 0; b < 2; b = b + 1) begin
            // defaults: port idle
            p0_csb[b]  = 1'b1;   p0_web[b] = 1'b1;   p0_mask[4*b +: 4] = 4'b0000;
            p0_addr[8*b +: 8] = 8'd0;   p0_din[32*b +: 32] = 32'd0;
            p1_csb[b]  = 1'b1;   p1_addr[8*b +: 8] = 8'd0;
            p0_busy[b] = 1'b0;

            // port 0: a read by feeder 0..3 or the bottom feeder ...
            for (f = 0; f < 4; f = f + 1)
                if (rd_en[f] && rd_bank[f] == b) begin
                    p0_busy[b] = 1'b1;
                    p0_csb[b]  = 1'b0;
                    p0_addr[8*b +: 8] = rd_addr[8*f +: 8];
                end
            if (bt_rd0_en && bt_rd_bank == b) begin
                p0_busy[b] = 1'b1;
                p0_csb[b]  = 1'b0;
                p0_addr[8*b +: 8] = bt_rd0_addr;
            end

            // ... otherwise an image write (the input side only writes a free bank)
            if (!p0_busy[b]) begin
                if (wa_en && wa_bank == b) begin
                    p0_csb[b] = 1'b0;  p0_web[b] = 1'b0;
                    p0_addr[8*b +: 8] = wa_addr;  p0_din[32*b +: 32] = wa_data;  p0_mask[4*b +: 4] = wa_mask;
                end else if (wb_en && wb_bank == b) begin
                    p0_csb[b] = 1'b0;  p0_web[b] = 1'b0;
                    p0_addr[8*b +: 8] = wb_addr;  p0_din[32*b +: 32] = wb_data;  p0_mask[4*b +: 4] = wb_mask;
                end
            end

            // port 1: a read by feeder 4..7 or the bottom feeder
            for (f = 4; f < 8; f = f + 1)
                if (rd_en[f] && rd_bank[f] == b) begin
                    p1_csb[b]  = 1'b0;
                    p1_addr[8*b +: 8] = rd_addr[8*f +: 8];
                end
            if (bt_rd1_en && bt_rd_bank == b) begin
                p1_csb[b]  = 1'b0;
                p1_addr[8*b +: 8] = bt_rd1_addr;
            end
        end
    end

    // -------------------------------------------------------------------------
    // The two macros (names and ports exactly as in the sky130 PDK).
    // Power pins (vccd1/vssd1) exist only with USE_POWER_PINS; the flow
    // connects them (see config.json: PDN_MACRO_CONNECTIONS).
    // -------------------------------------------------------------------------
    sky130_sram_1kbyte_1rw1r_32x256_8 u_bank0 (
        .clk0  (clk),  .csb0 (p0_csb[0]), .web0 (p0_web[0]), .wmask0 (p0_mask[3:0]),
        .addr0 (p0_addr[7:0]), .din0 (p0_din[31:0]), .dout0 (p0_dout_bank0),
        .clk1  (clk),  .csb1 (p1_csb[0]), .addr1 (p1_addr[7:0]), .dout1 (p1_dout_bank0)
    );

    sky130_sram_1kbyte_1rw1r_32x256_8 u_bank1 (
        .clk0  (clk),  .csb0 (p0_csb[1]), .web0 (p0_web[1]), .wmask0 (p0_mask[7:4]),
        .addr0 (p0_addr[15:8]), .din0 (p0_din[63:32]), .dout0 (p0_dout_bank1),
        .clk1  (clk),  .csb1 (p1_csb[1]), .addr1 (p1_addr[15:8]), .dout1 (p1_dout_bank1)
    );

endmodule
