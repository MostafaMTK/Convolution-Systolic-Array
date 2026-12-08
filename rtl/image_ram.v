`timescale 1ns/1ps
// =============================================================================
// image_ram.v  -  image ring + kernel: two sky130 1 KB SRAM macros (32 x 256)
// =============================================================================
//
// LAYOUT OF EACH BANK (256 words)
//   addresses   0..191 : 12 image row slots of 16 words (64 pixels)
//   addresses 192..255 : the kernel, 64 words = 256 weights (SAME copy in both
//                        banks, so a weight read can use whichever bank is free)
//
// A RING OF 24 IMAGE ROWS (row-aligned, see input_side.v)
//   The array reads at most 8 + K - 1 <= 23 rows of one band; the rows of the
//   next band are loaded into the slots the previous band has left:
//
//       pixel (R, C)  ->  slot R mod 24,  bank R mod 2,
//                         address (R mod 24)/2 * 16 + C/4,  byte C mod 4
//
//   The input side writes row R only when row R - 24 is no longer read
//   (controller: free_row), and the controller starts a kernel row only when
//   every row it reads has been written (rows_done).
//
// PORTS OF EACH MACRO (sky130_sram_1kbyte_1rw1r_32x256_8)
//   port 0 (read/write): reads of feeders 0..3 and of the bottom feeder (K>=5);
//                        else a weight read; else an image or kernel write
//                        (the input side only writes when p0_busy says free)
//   port 1 (read only) : reads of feeders 4..7 and of the bottom feeder;
//                        else a weight read
//   The pixel and bottom reads never collide (pixel_feeder.v, bottom_feeder.v).
//   A weight read takes the first free port of: bank 0 port 1, bank 1 port 1,
//   bank 0 port 0, bank 1 port 0 (it is granted in all but a few cycles; the
//   weight feeder prefetches, see weight_feeder.v).
//
// SRAM CONVENTIONS (OpenRAM macros)
//   csb = chip select, ACTIVE LOW;  web = write enable, ACTIVE LOW
//   wmask = which bytes of the word are written (1 = write)
//   inputs are sampled on the rising edge; read data is valid in the NEXT
//   cycle only (it goes to X shortly after the following edge)
// =============================================================================
module image_ram (
    input              clk,

    // ---- kernel write (both banks, same address; only while loading) --------
    input              kw_en,
    input      [5:0]   kw_word,             // kernel word 0..63
    input      [31:0]  kw_data,

    // ---- image writes from the input side (only to a bank whose port 0 is free)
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

    // ---- weight read (any free port; data next cycle on wt_dout) ------------
    input              wt_req,
    input      [5:0]   wt_word,             // kernel word 0..63
    output reg         wt_gnt,
    output     [31:0]  wt_dout,

    // ---- port 0 of bank b is read in this cycle (bit b) ----------------------
    output reg [1:0]   p0_busy,

    // ---- read data: port 0 and port 1 of each bank ---------------------------
    output     [31:0]  p0_dout_bank0,       // -> feeders 0..3, bottom feeder
    output     [31:0]  p0_dout_bank1,
    output     [31:0]  p1_dout_bank0,       // -> feeders 4..7, bottom feeder
    output     [31:0]  p1_dout_bank1
);

    // -------------------------------------------------------------------------
    // Which ports the pixel and bottom feeders use in this cycle
    // -------------------------------------------------------------------------
    reg [1:0] p0_rd, p1_rd;                 // bit b: a feeder reads that port of bank b
    integer b, f;
    always @* begin
        for (b = 0; b < 2; b = b + 1) begin
            p0_rd[b] = bt_rd0_en && (bt_rd_bank == b);
            p1_rd[b] = bt_rd1_en && (bt_rd_bank == b);
            for (f = 0; f < 4; f = f + 1)
                if (rd_en[f] && rd_bank[f] == b) p0_rd[b] = 1'b1;
            for (f = 4; f < 8; f = f + 1)
                if (rd_en[f] && rd_bank[f] == b) p1_rd[b] = 1'b1;
        end
    end

    // ---- the weight read takes the first free port ---------------------------
    reg       wt_bank, wt_port;             // the port it was given (port 1 / port 0)
    always @* begin
        wt_gnt = wt_req;  wt_bank = 1'b0;  wt_port = 1'b1;
        if      (!p1_rd[0]) begin wt_bank = 1'b0; wt_port = 1'b1; end
        else if (!p1_rd[1]) begin wt_bank = 1'b1; wt_port = 1'b1; end
        else if (!p0_rd[0]) begin wt_bank = 1'b0; wt_port = 1'b0; end
        else if (!p0_rd[1]) begin wt_bank = 1'b1; wt_port = 1'b0; end
        else                      wt_gnt  = 1'b0;
    end

    // -------------------------------------------------------------------------
    // Port-0 and port-1 control of each bank
    // -------------------------------------------------------------------------
    // bank b of each signal sits at bit b / at [width*b +: width]
    reg [1:0]  p0_csb, p0_web, p1_csb;
    reg [7:0]  p0_mask;
    reg [15:0] p0_addr, p1_addr;
    reg [63:0] p0_din;
    wire [7:0] wt_addr = {2'b11, wt_word};  // kernel area: 192 + word

    always @* begin
        for (b = 0; b < 2; b = b + 1) begin
            // defaults: port idle
            p0_csb[b]  = 1'b1;   p0_web[b] = 1'b1;   p0_mask[4*b +: 4] = 4'b0000;
            p0_addr[8*b +: 8] = 8'd0;   p0_din[32*b +: 32] = 32'd0;
            p1_csb[b]  = 1'b1;   p1_addr[8*b +: 8] = 8'd0;
            p0_busy[b] = p0_rd[b] || (wt_gnt && !wt_port && wt_bank == b);

            // port 0: a read by feeder 0..3 or the bottom feeder ...
            for (f = 0; f < 4; f = f + 1)
                if (rd_en[f] && rd_bank[f] == b) begin
                    p0_csb[b]  = 1'b0;
                    p0_addr[8*b +: 8] = rd_addr[8*f +: 8];
                end
            if (bt_rd0_en && bt_rd_bank == b) begin
                p0_csb[b]  = 1'b0;
                p0_addr[8*b +: 8] = bt_rd0_addr;
            end

            // ... or a weight read, or a write (kernel: both banks; image: one)
            if (!p0_rd[b]) begin
                if (wt_gnt && !wt_port && wt_bank == b) begin
                    p0_csb[b] = 1'b0;
                    p0_addr[8*b +: 8] = wt_addr;
                end else if (kw_en) begin
                    p0_csb[b] = 1'b0;  p0_web[b] = 1'b0;
                    p0_addr[8*b +: 8] = {2'b11, kw_word};
                    p0_din[32*b +: 32] = kw_data;  p0_mask[4*b +: 4] = 4'b1111;
                end else if (wa_en && wa_bank == b) begin
                    p0_csb[b] = 1'b0;  p0_web[b] = 1'b0;
                    p0_addr[8*b +: 8] = wa_addr;  p0_din[32*b +: 32] = wa_data;  p0_mask[4*b +: 4] = wa_mask;
                end else if (wb_en && wb_bank == b) begin
                    p0_csb[b] = 1'b0;  p0_web[b] = 1'b0;
                    p0_addr[8*b +: 8] = wb_addr;  p0_din[32*b +: 32] = wb_data;  p0_mask[4*b +: 4] = wb_mask;
                end
            end

            // port 1: a read by feeder 4..7 or the bottom feeder, else the weight read
            for (f = 4; f < 8; f = f + 1)
                if (rd_en[f] && rd_bank[f] == b) begin
                    p1_csb[b]  = 1'b0;
                    p1_addr[8*b +: 8] = rd_addr[8*f +: 8];
                end
            if (bt_rd1_en && bt_rd_bank == b) begin
                p1_csb[b]  = 1'b0;
                p1_addr[8*b +: 8] = bt_rd1_addr;
            end
            if (!p1_rd[b] && wt_gnt && wt_port && wt_bank == b) begin
                p1_csb[b]  = 1'b0;
                p1_addr[8*b +: 8] = wt_addr;
            end
        end
    end

    // ---- the weight word comes back on the port it was given -----------------
    reg wt_bank_q, wt_port_q;
    always @(posedge clk) begin
        wt_bank_q <= wt_bank;
        wt_port_q <= wt_port;
    end
    assign wt_dout = wt_port_q ? (wt_bank_q ? p1_dout_bank1 : p1_dout_bank0)
                               : (wt_bank_q ? p0_dout_bank1 : p0_dout_bank0);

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
