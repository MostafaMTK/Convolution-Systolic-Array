`timescale 1ns/1ps
// =============================================================================
// conv_accel.v  -  top module: wires the blocks together (no logic of its own)
// =============================================================================
//
//                         +-------------------- controller --------------------+
//                         |  job FSM + command sequencer (one command / cycle) |
//                         +----------------------------------------------------+
//                               | commands                  | tile info
//                               v                           v
//  in_data -> input_side   weight_feeder --token--> +------------+     rescale x 8
//              |   |                                |  pe_array  | --res--> output_writer
//              |   +--kernel--> out_ram <--weights--|   8 x 8    |              |
//              |                  ^  |              +------------+              |
//              +--image--> image_ram  |                   ^ pixels              |
//                              |      |                   |                     |
//                              +-> pixel_feeder x 8 ------+       out_ram <-----+
//                                                                      |
//                                                  output_side <-------+--> out_data
//
// MEMORY (6 KB of the 8 KB allowed)
//   image_ram : 2 x sky130_sram_2kbyte_1rw1r_32x512_8  (the whole image, row-aligned)
//   out_ram   : 2 x sky130_sram_1kbyte_1rw1r_32x256_8  (output buffer + kernel)
//   Flip-flops hold only the working set: PE registers, feeder words, pipeline
//   and control registers.
// =============================================================================
module conv_accel (
  input         clk,              // clock, rising edge
  input         rst_n,            // asynchronous, active-low reset

  input  [6:0]  cfg_image_size,   // N
  input  [4:0]  cfg_kernel_size,  // K
  input  [7:0]  cfg_scale,        // M
  input  [4:0]  cfg_shift,        // s

  input         start,            // requests a job; held until accepted
  output        ready,            // a new job can be accepted
  output        done,             // one-cycle pulse after the last output word of a job

  input  [31:0] in_data,          // input word: 4 pixels, first pixel in bits 7:0
  input         in_valid,
  output        in_ready,

  output [31:0] out_data,         // output word: 4 pixels, first pixel in bits 7:0
  output        out_valid,
  input         out_ready
);

    // =========================================================================
    // Controller
    // =========================================================================
    wire        job_accept, load_kernel, load_image, out_active;
    wire [6:0]  n, wout, kernel_words;
    wire [4:0]  k, shift;
    wire [7:0]  scale;
    wire [9:0]  total_words, words_sent, words_ready;
    wire [1:0]  last_word_bytes;
    wire        kernel_done, image_done, all_sent;
    wire [6:0]  rows_done, free_row;
    wire [1:0]  img_p0_busy;

    wire        cmd_shift, cmd_mac, cmd_first, cmd_drain, cmd_emit, cmd_load, cmd_cap, cmd_bot;
    wire [7:0]  cmd_wi;
    wire [6:0]  cmd_row, cmd_col;

    controller u_ctrl (
        .clk (clk), .rst_n (rst_n),
        .cfg_image_size (cfg_image_size), .cfg_kernel_size (cfg_kernel_size),
        .cfg_scale (cfg_scale), .cfg_shift (cfg_shift),
        .start (start), .ready (ready), .done (done),
        .job_accept (job_accept),
        .n (n), .k (k), .scale (scale), .shift (shift),
        .wout (wout), .kernel_words (kernel_words),
        .total_words (total_words), .last_word_bytes (last_word_bytes),
        .load_kernel (load_kernel), .load_image (load_image), .out_active (out_active),
        .kernel_done (kernel_done), .image_done (image_done),
        .rows_done (rows_done), .free_row (free_row),
        .words_sent (words_sent), .all_sent (all_sent),
        .cmd_shift (cmd_shift), .cmd_mac (cmd_mac), .cmd_first (cmd_first),
        .cmd_drain (cmd_drain), .cmd_emit (cmd_emit),
        .cmd_load (cmd_load), .cmd_cap (cmd_cap), .cmd_bot (cmd_bot),
        .cmd_wi (cmd_wi), .cmd_row (cmd_row), .cmd_col (cmd_col)
    );

    // =========================================================================
    // Input side: kernel -> out_ram (kernel area), image -> image_ram
    // =========================================================================
    wire        k_wr_en, k_wr_bank;
    wire [7:0]  k_wr_addr;
    wire [31:0] k_wr_data;
    wire        ia_en, ia_bank, ib_en, ib_bank;
    wire [7:0]  ia_addr, ib_addr;
    wire [31:0] ia_data, ib_data;
    wire [3:0]  ia_mask, ib_mask;

    input_side u_in (
        .clk (clk), .rst_n (rst_n), .job_accept (job_accept),
        .load_kernel (load_kernel), .load_image (load_image),
        .free_row (free_row), .p0_busy (img_p0_busy),
        .n (n), .kernel_words (kernel_words),
        .in_data (in_data), .in_valid (in_valid), .in_ready (in_ready),
        .k_wr_en (k_wr_en), .k_wr_bank (k_wr_bank), .k_wr_addr (k_wr_addr),
        .k_wr_data (k_wr_data),
        .ia_en (ia_en), .ia_bank (ia_bank), .ia_addr (ia_addr), .ia_data (ia_data),
        .ia_mask (ia_mask),
        .ib_en (ib_en), .ib_bank (ib_bank), .ib_addr (ib_addr), .ib_data (ib_data),
        .ib_mask (ib_mask),
        .kernel_done (kernel_done), .image_done (image_done),
        .rows_done (rows_done)
    );

    // =========================================================================
    // Pixel feeders: a chain of 8, each one cycle later than the one above
    // =========================================================================
    // command entering feeder i: shift at bit i, row/col at [7*i +: 7]
    // (entry 8 is what the last feeder passes on; it is unused)
    wire [8:0]      chain_shift, chain_bot, chain_cap;
    wire [9*7-1:0]  chain_row;
    wire [9*7-1:0]  chain_col;

    wire [7:0]      px_rd_en, px_rd_bank;
    wire [8*8-1:0]  px_rd_addr;
    wire [8*8-1:0]  feeder_px;
    wire [31:0]     img_p0_bank0, img_p0_bank1, img_p1_bank0, img_p1_bank1;

    assign chain_shift[0] = cmd_shift;
    assign chain_bot[0]   = cmd_bot;
    assign chain_cap[0]   = cmd_cap;
    assign chain_row[6:0] = cmd_row;
    assign chain_col[6:0] = cmd_col;

    genvar f;
    generate
        for (f = 0; f < 8; f = f + 1) begin : feeder
            pixel_feeder #(.ROW(f)) u_feeder (
                .clk (clk), .rst_n (rst_n),
                .cmd_shift  (chain_shift[f]),
                .cmd_bot    (chain_bot[f]),
                .cmd_cap    (chain_cap[f]),
                .cmd_row    (chain_row[7*f +: 7]),
                .cmd_col    (chain_col[7*f +: 7]),
                .next_shift (chain_shift[f+1]),
                .next_bot   (chain_bot[f+1]),
                .next_cap   (chain_cap[f+1]),
                .next_row   (chain_row[7*(f+1) +: 7]),
                .next_col   (chain_col[7*(f+1) +: 7]),
                .rd_en (px_rd_en[f]), .rd_bank (px_rd_bank[f]),
                .rd_addr (px_rd_addr[8*f +: 8]),
                // feeders 0..3 read through port 0, feeders 4..7 through port 1
                .dout_bank0 ((f < 4) ? img_p0_bank0 : img_p1_bank0),
                .dout_bank1 ((f < 4) ? img_p0_bank1 : img_p1_bank1),
                .pixel (feeder_px[8*f +: 8])
            );
        end
    endgenerate

    // ---- bottom feeder: "row 8" at the end of the chain -----------------------
    wire        bt_rd0_en, bt_rd1_en, bt_rd_bank;
    wire [7:0]  bt_rd0_addr, bt_rd1_addr;
    wire [63:0] bottom_px;

    bottom_feeder u_bottom (
        .clk (clk), .rst_n (rst_n), .small_k (k <= 5'd4),
        .cmd_bot (chain_bot[8]), .cmd_cap (chain_cap[8]),
        .cmd_row (chain_row[7*8 +: 7]), .cmd_col (chain_col[7*8 +: 7]),
        .rd0_en (bt_rd0_en), .rd1_en (bt_rd1_en), .rd_bank (bt_rd_bank),
        .rd0_addr (bt_rd0_addr), .rd1_addr (bt_rd1_addr),
        .p0_dout_bank0 (img_p0_bank0), .p0_dout_bank1 (img_p0_bank1),
        .p1_dout_bank0 (img_p1_bank0), .p1_dout_bank1 (img_p1_bank1),
        .pixels (bottom_px)
    );

    image_ram u_img (
        .clk (clk),
        .wa_en (ia_en), .wa_bank (ia_bank), .wa_addr (ia_addr), .wa_data (ia_data),
        .wa_mask (ia_mask),
        .wb_en (ib_en), .wb_bank (ib_bank), .wb_addr (ib_addr), .wb_data (ib_data),
        .wb_mask (ib_mask),
        .rd_en (px_rd_en), .rd_bank (px_rd_bank), .rd_addr (px_rd_addr),
        .bt_rd0_en (bt_rd0_en), .bt_rd1_en (bt_rd1_en), .bt_rd_bank (bt_rd_bank),
        .bt_rd0_addr (bt_rd0_addr), .bt_rd1_addr (bt_rd1_addr),
        .p0_busy (img_p0_busy),
        .p0_dout_bank0 (img_p0_bank0), .p0_dout_bank1 (img_p0_bank1),
        .p1_dout_bank0 (img_p1_bank0), .p1_dout_bank1 (img_p1_bank1)
    );

    // =========================================================================
    // Weight feeder: command -> token for the top row of the array
    // =========================================================================
    wire        wt_rd_en, wt_rd_bank;
    wire [7:0]  wt_rd_addr;
    wire [31:0] out_p1_bank0, out_p1_bank1;
    wire [7:0]  tok_w;
    wire        tok_shift, tok_mac, tok_first, tok_drain, tok_load, tok_cap, tok_emit;

    weight_feeder u_wfeed (
        .clk (clk), .rst_n (rst_n),
        .cmd_shift (cmd_shift), .cmd_mac (cmd_mac), .cmd_first (cmd_first),
        .cmd_drain (cmd_drain), .cmd_load (cmd_load), .cmd_cap (cmd_cap),
        .cmd_emit (cmd_emit), .cmd_wi (cmd_wi),
        .rd_en (wt_rd_en), .rd_bank (wt_rd_bank), .rd_addr (wt_rd_addr),
        .dout_bank0 (out_p1_bank0), .dout_bank1 (out_p1_bank1),
        .tok_w (tok_w), .tok_shift (tok_shift), .tok_mac (tok_mac),
        .tok_first (tok_first), .tok_drain (tok_drain),
        .tok_load (tok_load), .tok_cap (tok_cap), .tok_emit (tok_emit)
    );

    // =========================================================================
    // The 8 x 8 array
    // =========================================================================
    wire [8*24-1:0] top_res;
    reg             top_res_valid;      // the emit token is in the top row now

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) top_res_valid <= 1'b0;
        else        top_res_valid <= tok_emit;
    end

    pe_array u_array (
        .clk (clk), .rst_n (rst_n),
        .top_w (tok_w), .top_shift (tok_shift), .top_mac (tok_mac),
        .top_first (tok_first), .top_drain (tok_drain),
        .top_load (tok_load), .top_cap (tok_cap),
        .bottom_px (bottom_px),
        .feeder_px (feeder_px),
        .top_res (top_res)
    );

    // =========================================================================
    // Output stage: 8 rescalers (one per column) -> output writer
    // =========================================================================
    wire [7:0]  row_valid_col;
    wire [63:0] row_pixels;

    genvar c;
    generate
        for (c = 0; c < 8; c = c + 1) begin : rescaler
            rescale u_rescale (
                .clk (clk), .rst_n (rst_n),
                .valid_in (top_res_valid), .acc (top_res[24*c +: 24]),
                .scale (scale), .shift (shift),
                .valid_out (row_valid_col[c]), .pixel (row_pixels[8*c +: 8])
            );
        end
    endgenerate

    wire        wa_en, wa_bank, wb_en, wb_bank;
    wire [7:0]  wa_addr, wb_addr;
    wire [31:0] wa_data, wb_data;
    wire [3:0]  wa_mask, wb_mask;

    output_writer u_writer (
        .clk (clk), .rst_n (rst_n), .job_accept (job_accept),
        .wout (wout), .total_words (total_words),
        .row_valid (row_valid_col[0]), .row_pixels (row_pixels),
        .wa_en (wa_en), .wa_bank (wa_bank), .wa_addr (wa_addr), .wa_data (wa_data),
        .wa_mask (wa_mask),
        .wb_en (wb_en), .wb_bank (wb_bank), .wb_addr (wb_addr), .wb_data (wb_data),
        .wb_mask (wb_mask),
        .words_ready (words_ready)
    );

    // =========================================================================
    // Output RAM: port 0 = kernel writes (loading) or result writes (computing)
    // =========================================================================
    wire        os_rd_en, os_rd_bank;
    wire [7:0]  os_rd_addr;

    out_ram u_out_ram (
        .clk (clk),
        .wa_en   (k_wr_en ? 1'b1      : wa_en),
        .wa_bank (k_wr_en ? k_wr_bank : wa_bank),
        .wa_addr (k_wr_en ? k_wr_addr : wa_addr),
        .wa_data (k_wr_en ? k_wr_data : wa_data),
        .wa_mask (k_wr_en ? 4'b1111   : wa_mask),
        .wb_en (wb_en), .wb_bank (wb_bank), .wb_addr (wb_addr), .wb_data (wb_data),
        .wb_mask (wb_mask),
        .wt_rd_en (wt_rd_en), .wt_rd_bank (wt_rd_bank), .wt_rd_addr (wt_rd_addr),
        .os_rd_en (os_rd_en), .os_rd_bank (os_rd_bank), .os_rd_addr (os_rd_addr),
        .p1_dout_bank0 (out_p1_bank0), .p1_dout_bank1 (out_p1_bank1)
    );

    // =========================================================================
    // Output side: words in order -> out_data / out_valid
    // =========================================================================
    output_side u_out (
        .clk (clk), .rst_n (rst_n), .job_accept (job_accept), .active (out_active),
        .total_words (total_words), .last_word_bytes (last_word_bytes),
        .words_ready (words_ready),
        .weight_rd_en (wt_rd_en), .weight_rd_bank (wt_rd_bank),
        .rd_en (os_rd_en), .rd_bank (os_rd_bank), .rd_addr (os_rd_addr),
        .dout_bank0 (out_p1_bank0), .dout_bank1 (out_p1_bank1),
        .out_data (out_data), .out_valid (out_valid), .out_ready (out_ready),
        .words_sent (words_sent), .all_sent (all_sent)
    );

endmodule
