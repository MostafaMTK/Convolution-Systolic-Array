`timescale 1ns/1ps
// =============================================================================
// image_ram.v  -  image ring + kernel: two sky130 1 KB SRAM macros (32 x 256)
// =============================================================================
//
// LAYOUT OF EACH BANK (256 words)            (ws-optimized A3 + A4)
//   addresses   0..223 : 14 image row slots of 16 words (64 pixels)
//   addresses 224..255 : the kernel, row-aligned (input_side.v):
//                        weight W[u][v] -> bank u mod 2, address
//                        224 + (u/2)*4 + v/4, byte v mod 4
//
// A RING OF 28 IMAGE ROWS (row-aligned)
//       pixel (R, C)  ->  slot S = R mod 28,  bank S mod 2 (= R mod 2),
//                         address (S/2)*16 + C/4,  byte C mod 4
//   The input side writes row R only when row R - 28 is no longer read
//   (controller: free_row); the controller starts a segment only when every
//   row it reads has been written (rows_done). So the image loads while the
//   array computes.
//
// PORTS OF EACH MACRO (sky130_sram_1kbyte_1rw1r_32x256_8)
//   port 0 (read/write): image and kernel writes from the input side, or a
//                        kernel read of the weight feeder. They never meet:
//                        the input side takes no new word for a bank the weight
//                        feeder reads, and the weight feeder waits while the
//                        input side writes a row tail ('pend') into its bank.
//   port 1 (read only) : every pixel-feeder read (stream B of feeders 0..7,
//                        stream A of the chain heads: feeder 0, and feeder 4
//                        in split mode); at most one per bank per cycle
//                        (pixel_feeder.v)
//
// SRAM CONVENTIONS (OpenRAM macros)
//   csb = chip select, ACTIVE LOW;  web = write enable, ACTIVE LOW
//   wmask = which bytes of the word are written (1 = write)
//   inputs are sampled on the rising edge; read data is valid in the NEXT
//   cycle only (it goes to X shortly after the following edge)
// =============================================================================
module image_ram (
    input              clk,

    // ---- writes from the input side (at most one per bank per cycle) --------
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

    // ---- kernel read of the weight feeder (port 0) ------------------------------
    input              wt_rd_en,
    input              wt_rd_bank,
    input      [7:0]   wt_rd_addr,
    output reg [31:0]  wt_dout,             // registered: valid 2 cycles after the read

    // ---- read requests: 8 stream-B reads, then stream A of feeders 0 and 4 ---
    input      [9:0]   rd_en,               // request q at bit q
    input      [9:0]   rd_bank,
    input      [10*8-1:0] rd_addr,          // request q at [8*q +: 8]

    // ---- port-1 read data of each bank ---------------------------------------
    // (REGISTERED here, next to the macros: valid 2 cycles after the read,
    //  so the long wires to the feeders start at a flip-flop, not a macro pin)
    output reg [31:0]  p1_dout_bank0,
    output reg [31:0]  p1_dout_bank1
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

            // port 0: a write if one targets this bank, else a kernel read
            if (wa_en && wa_bank == b) begin
                p0_csb[b] = 1'b0;  p0_web[b] = 1'b0;
                p0_addr[8*b +: 8] = wa_addr;  p0_din[32*b +: 32] = wa_data;  p0_mask[4*b +: 4] = wa_mask;
            end else if (wb_en && wb_bank == b) begin
                p0_csb[b] = 1'b0;  p0_web[b] = 1'b0;
                p0_addr[8*b +: 8] = wb_addr;  p0_din[32*b +: 32] = wb_data;  p0_mask[4*b +: 4] = wb_mask;
            end else if (wt_rd_en && wt_rd_bank == b) begin
                p0_csb[b] = 1'b0;
                p0_addr[8*b +: 8] = wt_rd_addr;
            end

            // port 1: the feeder read that targets this bank
            for (f = 0; f < 10; f = f + 1)
                if (rd_en[f] && rd_bank[f] == b) begin
                    p1_csb[b]  = 1'b0;
                    p1_addr[8*b +: 8] = rd_addr[8*f +: 8];
                end
        end
    end

    // -------------------------------------------------------------------------
    // The two macros (names and ports exactly as in the sky130 PDK).
    // Power pins (vccd1/vssd1) exist only with USE_POWER_PINS; the flow
    // connects them (see config.json: PDN_MACRO_CONNECTIONS).
    // -------------------------------------------------------------------------
    // macro outputs, caught on the only edge where they are valid
    wire [31:0] m_p0_bank0, m_p0_bank1, m_p1_bank0, m_p1_bank1;
    reg  [1:0]  p1_rd_q;                    // a read was started last cycle
    reg         wt_rd_q, wt_bank_q;

    always @(posedge clk) begin
        p1_rd_q   <= ~p1_csb;
        wt_rd_q   <= wt_rd_en;
        wt_bank_q <= wt_rd_bank;
        if (p1_rd_q[0]) p1_dout_bank0 <= m_p1_bank0;
        if (p1_rd_q[1]) p1_dout_bank1 <= m_p1_bank1;
        if (wt_rd_q)    wt_dout       <= wt_bank_q ? m_p0_bank1 : m_p0_bank0;
    end

    sky130_sram_1kbyte_1rw1r_32x256_8 u_bank0 (
        .clk0  (clk),  .csb0 (p0_csb[0]), .web0 (p0_web[0]), .wmask0 (p0_mask[3:0]),
        .addr0 (p0_addr[7:0]), .din0 (p0_din[31:0]), .dout0 (m_p0_bank0),
        .clk1  (clk),  .csb1 (p1_csb[0]), .addr1 (p1_addr[7:0]), .dout1 (m_p1_bank0)
    );

    sky130_sram_1kbyte_1rw1r_32x256_8 u_bank1 (
        .clk0  (clk),  .csb0 (p0_csb[1]), .web0 (p0_web[1]), .wmask0 (p0_mask[7:4]),
        .addr0 (p0_addr[15:8]), .din0 (p0_din[63:32]), .dout0 (m_p0_bank1),
        .clk1  (clk),  .csb1 (p1_csb[1]), .addr1 (p1_addr[15:8]), .dout1 (m_p1_bank1)
    );

endmodule
