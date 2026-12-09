`timescale 1ns/1ps
// =============================================================================
// image_ram.v  -  4 KB image store: two sky130 2 KB SRAM macros (32 x 512)
// =============================================================================
//
// LAYOUT (row-aligned, see input_side.v)
//   pixel (R, C)  ->  bank R mod 2,  address (R/2)*16 + C/4,  byte C mod 4
//   32 rows per bank x 16 words = 512 words = one 2 KB macro. 64 rows fit.
//
// PORTS OF EACH MACRO (sky130_sram_2kbyte_1rw1r_32x512_8)
//   port 0 (read/write): image writes while loading, feeder 0..3 reads while
//                        computing
//   port 1 (read only) : feeder 4..7 reads
//
// SRAM CONVENTIONS (OpenRAM macros)
//   csb = chip select, ACTIVE LOW;  web = write enable, ACTIVE LOW
//   wmask = which bytes of the word are written (1 = write)
//   inputs are sampled on the rising edge; read data is valid in the NEXT
//   cycle only (it goes to X shortly after the following edge)
//
// The read requests never collide (see pixel_feeder.v), so each port simply
// takes the request that targets its bank.
// =============================================================================
module image_ram (
    input              clk,

    // ---- writes from the input side (at most one per bank per cycle) --------
    input              wa_en,
    input              wa_bank,
    input      [8:0]   wa_addr,
    input      [31:0]  wa_data,
    input      [3:0]   wa_mask,
    input              wb_en,
    input              wb_bank,
    input      [8:0]   wb_addr,
    input      [31:0]  wb_data,
    input      [3:0]   wb_mask,

    // ---- read requests of the 8 pixel feeders --------------------------------
    input      [7:0]   rd_en,               // feeder f at bit f
    input      [7:0]   rd_bank,
    input      [8*9-1:0] rd_addr,           // feeder f at [9*f +: 9]

    // ---- read data: port 0 and port 1 of each bank ---------------------------
    // (REGISTERED here, next to the macros: valid 2 cycles after the read,
    //  so the long wires to the feeders start at a flip-flop, not a macro pin)
    output reg [31:0]  p0_dout_bank0,       // -> feeders 0..3
    output reg [31:0]  p0_dout_bank1,
    output reg [31:0]  p1_dout_bank0,       // -> feeders 4..7
    output reg [31:0]  p1_dout_bank1
);

    // -------------------------------------------------------------------------
    // Port-0 and port-1 control of each bank, chosen request by request
    // -------------------------------------------------------------------------
    // bank b of each signal sits at bit b / at [width*b +: width]
    reg [1:0]  p0_csb, p0_web, p1_csb;
    reg [7:0]  p0_mask;
    reg [17:0] p0_addr, p1_addr;
    reg [63:0] p0_din;

    integer b, f;
    always @* begin
        for (b = 0; b < 2; b = b + 1) begin
            // defaults: port idle
            p0_csb[b]  = 1'b1;   p0_web[b] = 1'b1;   p0_mask[4*b +: 4] = 4'b0000;
            p0_addr[9*b +: 9] = 9'd0;   p0_din[32*b +: 32] = 32'd0;
            p1_csb[b]  = 1'b1;   p1_addr[9*b +: 9] = 9'd0;

            // port 0: a write if one targets this bank ...
            if (wa_en && wa_bank == b) begin
                p0_csb[b] = 1'b0;  p0_web[b] = 1'b0;
                p0_addr[9*b +: 9] = wa_addr;  p0_din[32*b +: 32] = wa_data;  p0_mask[4*b +: 4] = wa_mask;
            end else if (wb_en && wb_bank == b) begin
                p0_csb[b] = 1'b0;  p0_web[b] = 1'b0;
                p0_addr[9*b +: 9] = wb_addr;  p0_din[32*b +: 32] = wb_data;  p0_mask[4*b +: 4] = wb_mask;
            end else begin
                // ... otherwise a read by feeder 0..3
                for (f = 0; f < 4; f = f + 1)
                    if (rd_en[f] && rd_bank[f] == b) begin
                        p0_csb[b]  = 1'b0;
                        p0_addr[9*b +: 9] = rd_addr[9*f +: 9];
                    end
            end

            // port 1: a read by feeder 4..7
            for (f = 4; f < 8; f = f + 1)
                if (rd_en[f] && rd_bank[f] == b) begin
                    p1_csb[b]  = 1'b0;
                    p1_addr[9*b +: 9] = rd_addr[9*f +: 9];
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
    reg  [1:0]  p0_rd_q, p1_rd_q;           // a read was started last cycle

    always @(posedge clk) begin
        p0_rd_q <= ~p0_csb & p0_web;        // port 0 enabled and not writing
        p1_rd_q <= ~p1_csb;
        if (p0_rd_q[0]) p0_dout_bank0 <= m_p0_bank0;
        if (p0_rd_q[1]) p0_dout_bank1 <= m_p0_bank1;
        if (p1_rd_q[0]) p1_dout_bank0 <= m_p1_bank0;
        if (p1_rd_q[1]) p1_dout_bank1 <= m_p1_bank1;
    end

    sky130_sram_2kbyte_1rw1r_32x512_8 u_bank0 (
        .clk0  (clk),  .csb0 (p0_csb[0]), .web0 (p0_web[0]), .wmask0 (p0_mask[3:0]),
        .addr0 (p0_addr[8:0]), .din0 (p0_din[31:0]), .dout0 (m_p0_bank0),
        .clk1  (clk),  .csb1 (p1_csb[0]), .addr1 (p1_addr[8:0]), .dout1 (m_p1_bank0)
    );

    sky130_sram_2kbyte_1rw1r_32x512_8 u_bank1 (
        .clk0  (clk),  .csb0 (p0_csb[1]), .web0 (p0_web[1]), .wmask0 (p0_mask[7:4]),
        .addr0 (p0_addr[17:9]), .din0 (p0_din[63:32]), .dout0 (m_p0_bank1),
        .clk1  (clk),  .csb1 (p1_csb[1]), .addr1 (p1_addr[17:9]), .dout1 (m_p1_bank1)
    );

endmodule
