`timescale 1ns/1ps
// =============================================================================
// input_side.v  -  accepts the input stream: kernel words, then image words
// =============================================================================
//
// KERNEL  (ceil(K*K/4) words)
//   Written as they come into the kernel area of the output RAM:
//   kernel word k -> bank k mod 2, address 128 + k/2.
//   The weight feeder later reads weight wi from byte wi mod 4 of word wi/4.
//
// IMAGE  (ceil(N*N/4) words)  -  the ROW REALIGNER
//   The image arrives packed continuously: pixel p = R*N + C sits in word p/4.
//   When N is not a multiple of 4, a word can hold the end of one row and the
//   start of the next. The feeders want every row to START on a word, so each
//   row is stored at its own slot of 16 words (64 pixels):
//
//       image RAM word of pixel (R, C) = bank R mod 2, address (R/2)*16 + C/4
//
//   The realigner keeps up to 3 bytes ('hold') that do not yet fill a word of
//   the current row, and joins them with the next 4 incoming bytes:
//
//       combined = new word shifted up by 'held' bytes  |  hold
//       -> bytes 0..3 form one full row-aligned word to write
//       -> what is left (still 'held' bytes) becomes the new hold
//
//   Worked example, N = 17 (rows of 17 pixels; row 0 = p0..p16):
//     word 4 = [p16 p17 p18 p19]: p16 is the LAST pixel of row 0 (column 16),
//     p17..p19 are columns 0..2 of row 1.
//       -> write p16 alone (mask 0001) at row 0, word 4      (bank 0)
//       -> hold p17 p18 p19 for row 1 (held = 3)
//     word 5 = [p20 p21 p22 p23]:
//       combined = [p17 p18 p19 p20 | p21 p22 p23]
//       -> write [p17 p18 p19 p20] at row 1, word 0          (bank 1)
//       -> hold  [p21 p22 p23]                               (held = 3)
//
//   END OF A ROW can produce TWO words for the same row (a full word plus a
//   short tail). Both would need the same bank in the same cycle, so the tail
//   is written one cycle later ('pend'). By then the realigner already writes
//   the NEXT row, which lives in the other bank: no conflict, no stall.
//
//   Bytes after the last image pixel (padding of the last word) are dropped.
// =============================================================================
module input_side (
    input             clk,
    input             rst_n,
    input             job_accept,           // clears the per-job counters

    // ---- what the controller is doing ---------------------------------------
    input             load_kernel,          // state LOAD_KERNEL
    input             load_image,           // state LOAD_IMAGE

    // ---- job constants -------------------------------------------------------
    input      [6:0]  n,                    // N
    input      [6:0]  kernel_words,         // ceil(K*K/4)
    input      [10:0] image_words,          // ceil(N*N/4)
    input             slot,                 // kernel slot of this job (overlapped jobs)
    // ---- when may a word be written? (overlapped jobs) -----------------------
    input             k_bank0_busy,         // the output writer uses port 0 of
    input             k_bank1_busy,         //   that output-RAM bank this cycle
    input             img_free_all,         // no job reads the image RAM
    input      [6:0]  img_rel_row,          // rows below this one are free
    input             img_bank0_busy,       // pixel feeders 0-3 read port 0 of
    input             img_bank1_busy,       //   that image-RAM bank this cycle

    // ---- the input stream -----------------------------------------------------
    input      [31:0] in_data,
    input             in_valid,
    output            in_ready,

    // ---- kernel write -> port 0 of the output RAM ---------------------------
    output            k_wr_en,
    output            k_wr_bank,
    output     [7:0]  k_wr_addr,
    output     [31:0] k_wr_data,

    // ---- image writes -> port 0 of the image RAM (A: current, B: pending tail)
    output            ia_en,
    output            ia_bank,
    output     [8:0]  ia_addr,
    output     [31:0] ia_data,
    output     [3:0]  ia_mask,
    output            ib_en,
    output            ib_bank,
    output     [8:0]  ib_addr,
    output     [31:0] ib_data,
    output     [3:0]  ib_mask,

    // ---- progress ---------------------------------------------------------------
    output            kernel_done,
    output            image_done            // all image words in AND written
);

    // -------------------------------------------------------------------------
    // Word counters and the handshake
    // -------------------------------------------------------------------------
    reg  [6:0]  k_count;                    // kernel words received
    reg  [10:0] i_count;                    // image  words received

    assign kernel_done = (k_count == kernel_words);
    wire   image_in    = (i_count == image_words);

    // OVERLAPPED JOBS: the previous job may still be computing.
    //  * kernel word: waits while the output writer uses its bank's port 0;
    //  * image word : goes to row R; waits until the previous job no longer
    //    reads row R (R below its current band, or no job computing).
    reg  [6:0]  row;                        // R: the row being written (see below)
    wire   k_busy   = k_count[0] ? k_bank1_busy : k_bank0_busy;
    //  * every image write also needs port 0 of its bank to be free of
    //    feeder reads (the feeders cannot wait); the row tail ('pend') waits
    //    for a free cycle, and no new word is taken while it still waits.
    reg         pend_en;
    reg         pend_bank;
    wire   row_free   = img_free_all || (row < img_rel_row);
    wire   bank_busy  = row[0]    ? img_bank1_busy : img_bank0_busy;
    wire   pend_busy  = pend_bank ? img_bank1_busy : img_bank0_busy;
    wire   pend_write = pend_en && !pend_busy;           // the tail is written now
    assign in_ready = (load_kernel && !kernel_done && !k_busy) ||
                      (load_image  && !image_in    && row_free && !bank_busy &&
                       (!pend_en || pend_write));
    wire   take     = in_valid && in_ready;             // a word is transferred
    wire   take_k   = take && load_kernel;
    wire   take_i   = take && load_image;

    // -------------------------------------------------------------------------
    // Kernel: straight into the kernel area
    // -------------------------------------------------------------------------
    assign k_wr_en   = take_k;
    assign k_wr_bank = k_count[0];
    assign k_wr_addr = 8'd128 + {2'b00, slot, 5'd0} + k_count[6:1];   // slot 0: 128.., slot 1: 160..
    assign k_wr_data = in_data;

    // -------------------------------------------------------------------------
    // Image: the row realigner
    // -------------------------------------------------------------------------
    reg  [6:0]  col;                        // C: next column of that row
    reg  [23:0] hold;                       // bytes of row R not yet written
    reg         finished;                   // the last row is complete
    wire [1:0]  held = col[1:0];            // how many bytes are in 'hold'

    // pixels of this word that belong to row R (the rest start row R+1)
    wire [6:0]  left_in_row = n - col;                      // 1 .. N
    wire        row_ends    = (left_in_row <= 7'd4);
    wire [2:0]  m           = row_ends ? left_in_row[2:0] : 3'd4;
    wire [3:0]  bytes_now   = held + m;                     // bytes for row R: 1..7

    // hold | new word shifted up by 'held' bytes (56 bits = 7 bytes)
    wire [55:0] combined = ({24'd0, in_data} << (8 * held)) | {32'd0, hold};

    // where row R, word col/4 lives
    wire [8:0]  word_addr = {row[6:1], 4'b0000} + col[6:2];

    // write A: the first (full or final partial) word of row R
    assign ia_en   = take_i && !finished;
    assign ia_bank = row[0];
    assign ia_addr = word_addr;
    assign ia_data = combined[31:0];
    assign ia_mask = (bytes_now >= 4'd4) ? 4'b1111 :        // full word
                     (bytes_now == 4'd3) ? 4'b0111 :
                     (bytes_now == 4'd2) ? 4'b0011 : 4'b0001;

    // write B: the tail of a row (written one cycle later, other bank busy-free)
    reg  [8:0]  pend_addr;
    reg  [31:0] pend_data;
    reg  [3:0]  pend_mask;

    assign ib_en   = pend_write;
    assign ib_bank = pend_bank;
    assign ib_addr = pend_addr;
    assign ib_data = pend_data;
    assign ib_mask = pend_mask;

    assign image_done = image_in && !pend_en;

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            k_count  <= 7'd0;
            i_count  <= 11'd0;
            row      <= 7'd0;
            col      <= 7'd0;
            finished <= 1'b0;
            pend_en  <= 1'b0;
            hold     <= 24'd0;
        end else if (job_accept) begin
            k_count  <= 7'd0;
            i_count  <= 11'd0;
            row      <= 7'd0;
            col      <= 7'd0;
            finished <= 1'b0;
            pend_en  <= 1'b0;
            hold     <= 24'd0;              // 'combined' ORs hold in: it must start at 0
        end else begin
            if (take_k) k_count <= k_count + 7'd1;
            if (take_i) i_count <= i_count + 11'd1;

            // the pending tail is written in the cycle after it was made
            if (take_i && !finished && row_ends && (bytes_now > 4'd4))
                pend_en <= 1'b1;                    // a new tail to write
            else if (pend_write)
                pend_en <= 1'b0;                    // the old tail was written

            if (take_i && !finished) begin
                // bytes of row R that do not fill a word wait in 'hold'
                hold <= row_ends ? (in_data >> (8 * m))       // first 4-m pixels of row R+1
                                 : combined[55:32];            // 'held' bytes stay behind

                if (!row_ends) begin
                    // all 4 pixels stay in row R
                    col <= col + 7'd4;
                end else if (row == n - 7'd1) begin
                    // last pixel of the image: drop the padding bytes
                    finished <= 1'b1;
                end else begin
                    // row R ends here: the remaining 4-m pixels start row R+1
                    row <= row + 7'd1;
                    col <= {4'd0, 3'd4 - m};
                end
            end
        end
    end

    // data registers (no reset needed)
    always @(posedge clk) begin
        if (take_i && !finished) begin
            // tail of row R: bytes 4 .. bytes_now-1 of 'combined'
            pend_bank <= row[0];
            pend_addr <= word_addr + 9'd1;
            pend_data <= {8'd0, combined[55:32]};       // bytes 4..6, moved to lanes 0..2
            pend_mask <= (bytes_now == 4'd7) ? 4'b0111 :
                         (bytes_now == 4'd6) ? 4'b0011 : 4'b0001;
        end
    end

endmodule
