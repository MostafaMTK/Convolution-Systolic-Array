`timescale 1ns/1ps
// =============================================================================
// conv_accel.v  -  top module: wires the blocks together (OVERLAPPED-JOBS version)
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
    // Controller: LOAD stage, COMPUTE stage (sequencer), tile info, job queue
    // =========================================================================
    wire        job_accept, load_kernel, load_image;
    wire [6:0]  l_n, l_kernel_words;
    wire [10:0] l_image_words;
    wire        l_slot, c_slot;
    wire        kernel_done, image_done;
    wire        img_free_all;
    wire [6:0]  img_rel_row;

    wire        cmd_shift, cmd_mac, cmd_first, cmd_last;
    wire [7:0]  cmd_wi;
    wire [6:0]  cmd_row, cmd_col;
    wire [6:0]  tile_r0, tile_c0, tile_wout;
    wire        tile_last_in_band, tile_last_band;
    wire [9:0]  tile_total;
    wire [15:0] tile_base;
    wire [7:0]  tile_scale;
    wire [4:0]  tile_shift;

    wire        q_push;
    wire [15:0] q_end, sent_abs, words_ready;
    wire [1:0]  q_last_bytes;

    controller u_ctrl (
        .clk (clk), .rst_n (rst_n),
        .cfg_image_size (cfg_image_size), .cfg_kernel_size (cfg_kernel_size),
        .cfg_scale (cfg_scale), .cfg_shift (cfg_shift),
        .start (start), .ready (ready),
        .job_accept (job_accept),
        .l_n (l_n), .l_kernel_words (l_kernel_words), .l_image_words (l_image_words),
        .l_slot (l_slot), .load_kernel (load_kernel), .load_image (load_image),
        .kernel_done (kernel_done), .image_done (image_done),
        .img_free_all (img_free_all), .img_rel_row (img_rel_row),
        .c_slot (c_slot),
        .cmd_shift (cmd_shift), .cmd_mac (cmd_mac), .cmd_first (cmd_first),
        .cmd_last (cmd_last), .cmd_wi (cmd_wi), .cmd_row (cmd_row), .cmd_col (cmd_col),
        .tile_r0 (tile_r0), .tile_c0 (tile_c0),
        .tile_last_in_band (tile_last_in_band), .tile_last_band (tile_last_band),
        .tile_wout (tile_wout), .tile_total (tile_total), .tile_base (tile_base),
        .tile_scale (tile_scale), .tile_shift (tile_shift),
        .q_push (q_push), .q_end (q_end), .q_last_bytes (q_last_bytes),
        .sent_abs (sent_abs), .done (done)
    );

    // =========================================================================
    // Input side (LOAD stage): kernel -> out_ram slot, image -> image_ram
    // =========================================================================
    wire        k_wr_en, k_wr_bank;
    wire [7:0]  k_wr_addr;
    wire [31:0] k_wr_data;
    wire        ia_en, ia_bank, ib_en, ib_bank;
    wire [8:0]  ia_addr, ib_addr;
    wire [31:0] ia_data, ib_data;
    wire [3:0]  ia_mask, ib_mask;
    wire [1:0]  img_busy;                   // feeders 0-3 read port 0 of that bank
    wire        wa_en, wa_bank, wb_en, wb_bank;   // output writer channels (below)

    input_side u_in (
        .clk (clk), .rst_n (rst_n), .job_accept (job_accept),
        .load_kernel (load_kernel), .load_image (load_image),
        .n (l_n), .kernel_words (l_kernel_words), .image_words (l_image_words),
        .slot (l_slot),
        .k_bank0_busy ((wa_en && !wa_bank) || (wb_en && !wb_bank)),
        .k_bank1_busy ((wa_en &&  wa_bank) || (wb_en &&  wb_bank)),
        .img_free_all (img_free_all), .img_rel_row (img_rel_row),
        .img_bank0_busy (img_busy[0]), .img_bank1_busy (img_busy[1]),
        .in_data (in_data), .in_valid (in_valid), .in_ready (in_ready),
        .k_wr_en (k_wr_en), .k_wr_bank (k_wr_bank), .k_wr_addr (k_wr_addr),
        .k_wr_data (k_wr_data),
        .ia_en (ia_en), .ia_bank (ia_bank), .ia_addr (ia_addr), .ia_data (ia_data),
        .ia_mask (ia_mask),
        .ib_en (ib_en), .ib_bank (ib_bank), .ib_addr (ib_addr), .ib_data (ib_data),
        .ib_mask (ib_mask),
        .kernel_done (kernel_done), .image_done (image_done)
    );

    // =========================================================================
    // Pixel feeders: a chain, feeder i sees each command i cycles late
    // =========================================================================
    wire [8:0]      chain_shift;
    wire [9*7-1:0]  chain_row;
    wire [9*7-1:0]  chain_col;
    wire [7:0]      px_rd_en, px_rd_bank;
    wire [8*9-1:0]  px_rd_addr;
    wire [8*8-1:0]  feeder_px;
    wire [31:0]     img_p0_bank0, img_p0_bank1, img_p1_bank0, img_p1_bank1;

    assign chain_shift[0] = cmd_shift;
    assign chain_row[6:0] = cmd_row;
    assign chain_col[6:0] = cmd_col;

    genvar f;
    generate
        for (f = 0; f < 8; f = f + 1) begin : feeder
            pixel_feeder #(.ROW(f)) u_feeder (
                .clk (clk), .rst_n (rst_n),
                .cmd_shift  (chain_shift[f]),
                .cmd_row    (chain_row[7*f +: 7]),
                .cmd_col    (chain_col[7*f +: 7]),
                .next_shift (chain_shift[f+1]),
                .next_row   (chain_row[7*(f+1) +: 7]),
                .next_col   (chain_col[7*(f+1) +: 7]),
                .rd_en (px_rd_en[f]), .rd_bank (px_rd_bank[f]),
                .rd_addr (px_rd_addr[9*f +: 9]),
                .dout_bank0 ((f < 4) ? img_p0_bank0 : img_p1_bank0),
                .dout_bank1 ((f < 4) ? img_p0_bank1 : img_p1_bank1),
                .pixel (feeder_px[8*f +: 8])
            );
        end
    endgenerate

    image_ram u_img (
        .clk (clk),
        .wa_en (ia_en), .wa_bank (ia_bank), .wa_addr (ia_addr), .wa_data (ia_data),
        .wa_mask (ia_mask),
        .wb_en (ib_en), .wb_bank (ib_bank), .wb_addr (ib_addr), .wb_data (ib_data),
        .wb_mask (ib_mask),
        .rd_en (px_rd_en), .rd_bank (px_rd_bank), .rd_addr (px_rd_addr),
        .p0_dout_bank0 (img_p0_bank0), .p0_dout_bank1 (img_p0_bank1),
        .p1_dout_bank0 (img_p1_bank0), .p1_dout_bank1 (img_p1_bank1),
        .p0_read_busy (img_busy)
    );

    // =========================================================================
    // Weight feeder -> array -> 8 rescalers
    // =========================================================================
    wire        wt_rd_en, wt_rd_bank;
    wire [7:0]  wt_rd_addr;
    wire [31:0] out_p1_bank0, out_p1_bank1;
    wire [7:0]  tok_w;
    wire        tok_shift, tok_mac, tok_first, tok_last;

    weight_feeder u_wfeed (
        .clk (clk), .rst_n (rst_n),
        .cmd_shift (cmd_shift), .cmd_mac (cmd_mac), .cmd_first (cmd_first),
        .cmd_last (cmd_last), .cmd_wi (cmd_wi), .slot (c_slot),
        .rd_en (wt_rd_en), .rd_bank (wt_rd_bank), .rd_addr (wt_rd_addr),
        .dout_bank0 (out_p1_bank0), .dout_bank1 (out_p1_bank1),
        .tok_w (tok_w), .tok_shift (tok_shift), .tok_mac (tok_mac),
        .tok_first (tok_first), .tok_last (tok_last)
    );

    wire [8*24-1:0] top_res;
    wire            top_res_valid;

    pe_array u_array (
        .clk (clk), .rst_n (rst_n),
        .top_w (tok_w), .top_shift (tok_shift), .top_mac (tok_mac),
        .top_first (tok_first), .top_last (tok_last),
        .feeder_px (feeder_px),
        .top_res (top_res), .top_res_valid (top_res_valid)
    );

    wire [7:0]  row_valid_col;
    wire [63:0] row_pixels;

    genvar c;
    generate
        for (c = 0; c < 8; c = c + 1) begin : rescaler
            rescale u_rescale (
                .clk (clk), .rst_n (rst_n),
                .valid_in (top_res_valid), .acc (top_res[24*c +: 24]),
                .scale (tile_scale), .shift (tile_shift),       // the tile's own job
                .valid_out (row_valid_col[c]), .pixel (row_pixels[8*c +: 8])
            );
        end
    endgenerate

    // =========================================================================
    // Output writer -> out_ram (shared ring) -> output side
    // =========================================================================
    wire [7:0]  wa_addr, wb_addr;
    wire [31:0] wa_data, wb_data;
    wire [3:0]  wa_mask, wb_mask;

    output_writer u_writer (
        .clk (clk), .rst_n (rst_n),
        .wout (tile_wout), .total_words (tile_total), .base (tile_base),
        .tile_r0 (tile_r0), .tile_c0 (tile_c0),
        .tile_last_in_band (tile_last_in_band), .tile_last_band (tile_last_band),
        .row_valid (row_valid_col[0]), .row_pixels (row_pixels),
        .wa_en (wa_en), .wa_bank (wa_bank), .wa_addr (wa_addr), .wa_data (wa_data),
        .wa_mask (wa_mask),
        .wb_en (wb_en), .wb_bank (wb_bank), .wb_addr (wb_addr), .wb_data (wb_data),
        .wb_mask (wb_mask),
        .words_ready (words_ready)
    );

    wire        os_rd_en, os_rd_bank;
    wire [7:0]  os_rd_addr;

    out_ram u_out_ram (
        .clk (clk),
        .wa_en (wa_en), .wa_bank (wa_bank), .wa_addr (wa_addr), .wa_data (wa_data),
        .wa_mask (wa_mask),
        .wb_en (wb_en), .wb_bank (wb_bank), .wb_addr (wb_addr), .wb_data (wb_data),
        .wb_mask (wb_mask),
        .kc_en (k_wr_en), .kc_bank (k_wr_bank), .kc_addr (k_wr_addr), .kc_data (k_wr_data),
        .wt_rd_en (wt_rd_en), .wt_rd_bank (wt_rd_bank), .wt_rd_addr (wt_rd_addr),
        .os_rd_en (os_rd_en), .os_rd_bank (os_rd_bank), .os_rd_addr (os_rd_addr),
        .p1_dout_bank0 (out_p1_bank0), .p1_dout_bank1 (out_p1_bank1)
    );

    output_side u_out (
        .clk (clk), .rst_n (rst_n),
        .q_push (q_push), .q_end (q_end), .q_last_bytes (q_last_bytes),
        .words_ready (words_ready),
        .weight_rd_en (wt_rd_en), .weight_rd_bank (wt_rd_bank),
        .rd_en (os_rd_en), .rd_bank (os_rd_bank), .rd_addr (os_rd_addr),
        .dout_bank0 (out_p1_bank0), .dout_bank1 (out_p1_bank1),
        .out_data (out_data), .out_valid (out_valid), .out_ready (out_ready),
        .sent_abs (sent_abs), .done (done)
    );

endmodule
