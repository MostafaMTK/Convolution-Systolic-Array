`timescale 1ns/1ps
// =============================================================================
// conv_accel.v  -  top module (WEIGHT-STATIONARY variant): wires the blocks
// =============================================================================
//
//                 +---------------- controller ----------------+
//                 | job FSM + segment sequencer                |
//                 +--------------------------------------------+
//                    | segment start      | psum cmds     | chunk load
//                    v                    v               v
//  in_data -> input_side          psum_feeder      weight_feeder
//              |   |                   | psum           | weight tokens
//              |   |                   v                v
//              |   |              +--------- pe_array 8 x 8 ---------+
//              |   |  pixels ---> |  weights stay, pixels and psums  |
//              |   |  (8 feeders) |  move (snake of 64 PEs)          |
//              |   |              +-----------------------------------+
//              |   |                   | psum out (PE(7,7))
//              |   |                   v
//              |   +--kernel--> out_ram <---- output_writer (psums / rescaled pixels)
//              +--image--> image_ram     |
//                              |         +--> output_side --> out_data
//                              +--> pixel_feeder x 8
//
// MEMORY (6 KB of the 8 KB allowed, same macros as the base design)
//   image_ram : 2 x sky130_sram_2kbyte_1rw1r_32x512_8  (the image, row-aligned)
//   out_ram   : 2 x sky130_sram_1kbyte_1rw1r_32x256_8  (output ring, kernel, psums)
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
    wire [10:0] image_words;
    wire [9:0]  total_words, words_sent, words_ready;
    wire [1:0]  last_word_bytes;
    wire        kernel_done, image_done, all_sent;

    wire        wl_start, wl_busy;
    wire [1:0]  wl_ci;
    wire        fd_start;
    wire [6:0]  fd_ra;
    wire [1:0]  fd_v0w;
    wire        cmd_b, cmd_rd, cmd_sw;
    wire [5:0]  cmd_m;
    wire        parity, split, big;

    controller u_ctrl (
        .clk (clk), .rst_n (rst_n),
        .cfg_image_size (cfg_image_size), .cfg_kernel_size (cfg_kernel_size),
        .cfg_scale (cfg_scale), .cfg_shift (cfg_shift),
        .start (start), .ready (ready), .done (done),
        .job_accept (job_accept),
        .n (n), .k (k), .scale (scale), .shift (shift),
        .wout (wout), .kernel_words (kernel_words), .image_words (image_words),
        .total_words (total_words), .last_word_bytes (last_word_bytes),
        .load_kernel (load_kernel), .load_image (load_image), .out_active (out_active),
        .kernel_done (kernel_done), .image_done (image_done),
        .words_sent (words_sent), .all_sent (all_sent),
        .wl_start (wl_start), .wl_ci (wl_ci), .wl_busy (wl_busy),
        .fd_start (fd_start), .fd_ra (fd_ra), .fd_v0w (fd_v0w),
        .cmd_b (cmd_b), .cmd_m (cmd_m), .cmd_rd (cmd_rd), .cmd_sw (cmd_sw),
        .parity (parity), .split (split), .big (big)
    );

    // =========================================================================
    // Input side: kernel rows -> out_ram (kernel area), image rows -> image_ram
    // =========================================================================
    wire        ia_en, ia_bank, ib_en, ib_bank;
    wire [8:0]  ia_addr, ib_addr;
    wire [31:0] ia_data, ib_data;
    wire [3:0]  ia_mask, ib_mask;

    input_side u_in (
        .clk (clk), .rst_n (rst_n), .job_accept (job_accept),
        .load_kernel (load_kernel), .load_image (load_image),
        .n (n), .k (k), .kernel_words (kernel_words), .image_words (image_words),
        .in_data (in_data), .in_valid (in_valid), .in_ready (in_ready),
        .ia_en (ia_en), .ia_bank (ia_bank), .ia_addr (ia_addr), .ia_data (ia_data),
        .ia_mask (ia_mask),
        .ib_en (ib_en), .ib_bank (ib_bank), .ib_addr (ib_addr), .ib_data (ib_data),
        .ib_mask (ib_mask),
        .kernel_done (kernel_done), .image_done (image_done)
    );

    // =========================================================================
    // Pixel feeders: a chain of 8, each 8 cycles later than the one above
    // =========================================================================
    wire [8:0]      ch_start;
    wire [9*7-1:0]  ch_ra;
    wire [9*2-1:0]  ch_v0w;
    wire [9:0]      px_rd_en, px_rd_bank;     // 0..7: stream B of feeder f, 8/9: stream A of feeder 0/4
    wire [10*9-1:0] px_rd_addr;
    wire [8*8-1:0]  feeder_px;
    wire [9*32-1:0] ch_word;                  // vertical reuse: cur_b of feeder f-1
    wire [31:0]     img_p1_bank0, img_p1_bank1;

    assign ch_word[31:0] = 32'd0;

    assign ch_start[0]  = fd_start;
    assign ch_ra[6:0]   = fd_ra;
    assign ch_v0w[1:0]  = fd_v0w;

    // split mode (K <= 4): feeders 4..7 serve the second half of the snake,
    // rows r+2.., and start together with feeder 0 (feeder 4 adds ROW = 4,
    // so it gets r - 2). Feeder 4 then heads its own chain (reads stream A).
    genvar f;
    generate
        for (f = 0; f < 8; f = f + 1) begin : feeder
            wire       st_in  = (f == 4 && split) ? fd_start     : ch_start[f];
            wire [6:0] ra_in  = (f == 4 && split) ? fd_ra - 7'd2 : ch_ra[7*f +: 7];
            wire [1:0] v0w_in = (f == 4 && split) ? fd_v0w       : ch_v0w[2*f +: 2];
            wire       rda_en, rda_bank;
            wire [8:0] rda_addr;
            pixel_feeder #(.ROW(f)) u_feeder (
                .clk (clk), .rst_n (rst_n), .n (n),
                .head ((f == 0) ? 1'b1 : (f == 4) ? split : 1'b0),
                .start_in (st_in), .ra_in (ra_in), .v0w_in (v0w_in),
                .start_out (ch_start[f+1]), .ra_q (ch_ra[7*(f+1) +: 7]),
                .v0w_q (ch_v0w[2*(f+1) +: 2]),
                .chain_in (ch_word[32*f +: 32]), .cur_b (ch_word[32*(f+1) +: 32]),
                .rdb_en (px_rd_en[f]), .rdb_bank (px_rd_bank[f]),
                .rdb_addr (px_rd_addr[9*f +: 9]),
                .rda_en (rda_en), .rda_bank (rda_bank), .rda_addr (rda_addr),
                .dout_bank0 (img_p1_bank0), .dout_bank1 (img_p1_bank1),
                .pixel (feeder_px[8*f +: 8])
            );
            if (f == 0) begin : a0
                assign px_rd_en[8] = rda_en;  assign px_rd_bank[8] = rda_bank;
                assign px_rd_addr[9*8 +: 9] = rda_addr;
            end
            if (f == 4) begin : a4
                assign px_rd_en[9] = rda_en;  assign px_rd_bank[9] = rda_bank;
                assign px_rd_addr[9*9 +: 9] = rda_addr;
            end
        end
    endgenerate

    image_ram u_img (
        .clk (clk),
        .wa_en (ia_en && load_image), .wa_bank (ia_bank), .wa_addr (ia_addr),
        .wa_data (ia_data), .wa_mask (ia_mask),
        .wb_en (ib_en && load_image), .wb_bank (ib_bank), .wb_addr (ib_addr),
        .wb_data (ib_data), .wb_mask (ib_mask),
        .rd_en (px_rd_en), .rd_bank (px_rd_bank), .rd_addr (px_rd_addr),
        .p1_dout_bank0 (img_p1_bank0), .p1_dout_bank1 (img_p1_bank1)
    );

    // =========================================================================
    // Psum feeder and weight feeder (both read port 1 of the output RAM)
    // =========================================================================
    wire [31:0] out_p1_bank0, out_p1_bank1;
    wire        ps_rd_en, ps_rd_bank, wt_rd_en, wt_rd_bank;
    wire [7:0]  ps_rd_addr, wt_rd_addr;
    wire [23:0] in_p;
    wire        in_sw;
    wire [7:0]  tok_w;
    wire        tok_v;

    psum_feeder u_pfeed (
        .clk (clk), .rst_n (rst_n),
        .cmd_b (cmd_b), .cmd_m (cmd_m), .cmd_rd (cmd_rd), .cmd_sw (cmd_sw),
        .rd_en (ps_rd_en), .rd_bank (ps_rd_bank), .rd_addr (ps_rd_addr),
        .dout_bank0 (out_p1_bank0), .dout_bank1 (out_p1_bank1),
        .p (in_p), .sw (in_sw)
    );

    weight_feeder u_wfeed (
        .clk (clk), .rst_n (rst_n), .k (k), .split (split),
        .start (wl_start), .ci (wl_ci), .busy (wl_busy),
        .psum_rd_en (ps_rd_en), .psum_rd_bank (ps_rd_bank),
        .rd_en (wt_rd_en), .rd_bank (wt_rd_bank), .rd_addr (wt_rd_addr),
        .dout_bank0 (out_p1_bank0), .dout_bank1 (out_p1_bank1),
        .tok_w (tok_w), .tok_v (tok_v)
    );

    // =========================================================================
    // The 8 x 8 array
    // =========================================================================
    wire [23:0] out_p, mid_p;
    wire        out_sw;

    pe_array u_array (
        .clk (clk), .rst_n (rst_n),
        .feeder_px (feeder_px),
        .in_p (in_p), .in_sw (in_sw), .split (split),
        .mid_p (mid_p),
        .in_wt (tok_w), .in_wv (tok_v),
        .out_p (out_p), .out_sw (out_sw)
    );

    // =========================================================================
    // Output writer: psums for the next chunk, or rescaled output pixels
    // =========================================================================
    wire        c0_en, c1_en;
    wire [7:0]  c0_addr, c1_addr;
    wire [31:0] c0_data, c1_data;
    wire [3:0]  c0_mask, c1_mask;

    output_writer u_writer (
        .clk (clk), .rst_n (rst_n), .init (load_kernel || load_image),
        .job_accept (job_accept), .split (split), .big (big),
        .wout (wout), .total_words (total_words), .scale (scale), .shift (shift),
        .p0 (mid_p), .p1 (out_p), .sw_exit (out_sw), .parity (parity),
        .c0_en (c0_en), .c0_addr (c0_addr), .c0_data (c0_data), .c0_mask (c0_mask),
        .c1_en (c1_en), .c1_addr (c1_addr), .c1_data (c1_data), .c1_mask (c1_mask),
        .words_ready (words_ready)
    );

    // =========================================================================
    // Output RAM: port 0 = kernel rows (loading) or writer (computing)
    // =========================================================================
    wire        os_rd_en, os_rd_bank;
    wire [7:0]  os_rd_addr;

    out_ram u_out_ram (
        .clk (clk),
        .wa_en   (load_kernel ? ia_en        : c0_en),
        .wa_bank (load_kernel ? ia_bank      : 1'b0),
        .wa_addr (load_kernel ? ia_addr[7:0] : c0_addr),
        .wa_data (load_kernel ? ia_data      : c0_data),
        .wa_mask (load_kernel ? ia_mask      : c0_mask),
        .wb_en   (load_kernel ? ib_en        : c1_en),
        .wb_bank (load_kernel ? ib_bank      : 1'b1),
        .wb_addr (load_kernel ? ib_addr[7:0] : c1_addr),
        .wb_data (load_kernel ? ib_data      : c1_data),
        .wb_mask (load_kernel ? ib_mask      : c1_mask),
        .ps_rd_en (ps_rd_en), .ps_rd_bank (ps_rd_bank), .ps_rd_addr (ps_rd_addr),
        .wt_rd_en (wt_rd_en), .wt_rd_bank (wt_rd_bank), .wt_rd_addr (wt_rd_addr),
        .os_rd_en (os_rd_en), .os_rd_bank (os_rd_bank), .os_rd_addr (os_rd_addr),
        .p1_dout_bank0 (out_p1_bank0), .p1_dout_bank1 (out_p1_bank1)
    );

    // =========================================================================
    // Output side: words in order -> out_data / out_valid
    // =========================================================================
    wire [1:0] port_busy;
    assign port_busy[0] = (ps_rd_en && !ps_rd_bank) || (wt_rd_en && !wt_rd_bank);
    assign port_busy[1] = (ps_rd_en &&  ps_rd_bank) || (wt_rd_en &&  wt_rd_bank);

    output_side u_out (
        .clk (clk), .rst_n (rst_n), .job_accept (job_accept), .active (out_active),
        .total_words (total_words), .last_word_bytes (last_word_bytes),
        .words_ready (words_ready),
        .port_busy (port_busy),
        .rd_en (os_rd_en), .rd_bank (os_rd_bank), .rd_addr (os_rd_addr),
        .dout_bank0 (out_p1_bank0), .dout_bank1 (out_p1_bank1),
        .out_data (out_data), .out_valid (out_valid), .out_ready (out_ready),
        .words_sent (words_sent), .all_sent (all_sent)
    );

endmodule
