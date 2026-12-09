`timescale 1ns/1ps
// =============================================================================
// input_side.v  -  accepts the input stream: kernel words, then image words
// =============================================================================
//
// KERNEL  (ceil(K*K/4) words)
//   Written as they come into the kernel area of BOTH image RAM banks:
//   kernel word k -> address 192 + k (image_ram.v).
//   The weight feeder later reads weight wi from byte wi mod 4 of word wi/4.
//
// IMAGE  (ceil(N*N/4) words)  -  the ROW REALIGNER
//   The image arrives packed continuously: pixel p = R*N + C sits in word p/4.
//   When N is not a multiple of 4, a word can hold the end of one row and the
//   start of the next. The feeders want every row to START on a word, so each
//   row is stored at its own slot of 16 words (64 pixels), in a ring of 24:
//
//       image RAM word of pixel (R, C) = bank R mod 2, address (R mod 24)/2*16 + C/4
//
//   Row R is written only when row R-24 is no longer read (free_row) and only
//   in cycles where no feeder reads port 0 of its bank (p0_busy): the image
//   arrives while the array computes.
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
    input             load_image,           // image phase (overlaps the compute)
    input      [6:0]  free_row,             // rows below this are no longer read
    input      [1:0]  p0_busy,              // image RAM port 0 of bank b is read now

    // ---- job constants -------------------------------------------------------
    input      [6:0]  n,                    // N
    input      [6:0]  kernel_words,         // ceil(K*K/4)

    // ---- the input stream -----------------------------------------------------
    input      [31:0] in_data,
    input             in_valid,
    output            in_ready,

    // ---- kernel write -> kernel area of both image RAM banks ---------------
    output            k_wr_en,
    output     [5:0]  k_wr_word,
    output     [31:0] k_wr_data,

    // ---- image writes -> port 0 of the image RAM (A: current, B: pending tail)
    output            ia_en,
    output            ia_bank,
    output     [7:0]  ia_addr,
    output     [31:0] ia_data,
    output     [3:0]  ia_mask,
    output            ib_en,
    output            ib_bank,
    output     [7:0]  ib_addr,
    output     [31:0] ib_data,
    output     [3:0]  ib_mask,

    // ---- progress ---------------------------------------------------------------
    output            kernel_done,
    output            image_done,           // all image words in AND written
    output     [6:0]  rows_done             // image rows 0 .. rows_done-1 are written
);

    // -------------------------------------------------------------------------
    // Word counters and the handshake
    // -------------------------------------------------------------------------
    reg  [6:0]  k_count;                    // kernel words received

    assign kernel_done = (k_count == kernel_words);
    wire   image_in;                        // the word with the last pixel is in

    wire   image_ok;                        // an image word can be taken now (below)
    assign in_ready   = (load_kernel && !kernel_done) || image_ok;
    wire   take     = in_valid && in_ready;             // a word is transferred
    wire   take_k   = take && load_kernel;
    wire   take_i   = take && load_image;

    // -------------------------------------------------------------------------
    // Kernel: straight into the kernel area
    // -------------------------------------------------------------------------
    assign k_wr_en   = take_k;
    assign k_wr_word = k_count[5:0];
    assign k_wr_data = in_data;

    // -------------------------------------------------------------------------
    // Image: the row realigner
    // -------------------------------------------------------------------------
    reg  [6:0]  row;                        // R: the row being written
    reg  [6:0]  col;                        // C: next column of that row
    reg  [23:0] hold;                       // bytes of row R not yet written
    reg         finished;                   // the last row is complete
    wire [1:0]  held = col[1:0];            // how many bytes are in 'hold'

    // An image word is taken only when it can be written in this cycle:
    //   * its row has a free slot in the ring (row R - 24 is no longer read),
    //   * port 0 of its bank is not read by a feeder in this cycle,
    //   * a pending tail (of the previous row, other bank) is not blocked.
    wire   pend_blocked;
    wire   ring_room  = ((row - free_row) < 7'd24);
    assign image_ok   = load_image && !image_in && ring_room && !p0_busy[row[0]] && !pend_blocked;


    // pixels of this word that belong to row R (the rest start row R+1)
    wire [6:0]  left_in_row = n - col;                      // 1 .. N
    wire        row_ends    = (left_in_row <= 7'd4);
    wire [2:0]  m           = row_ends ? left_in_row[2:0] : 3'd4;
    wire [3:0]  bytes_now   = held + m;                     // bytes for row R: 1..7

    // hold | new word shifted up by 'held' bytes (56 bits = 7 bytes)
    wire [55:0] combined = ({24'd0, in_data} << (8 * held)) | {32'd0, hold};

    // where row R, word col/4 lives
    reg  [4:0]  slot;                                       // R mod 24 (ring slot)
    wire [7:0]  word_addr = {slot[4:1], col[5:2]};

    // write A: the first (full or final partial) word of row R
    assign ia_en   = take_i && !finished;
    assign ia_bank = row[0];                                // = slot[0] (24 is even)
    assign ia_addr = word_addr;
    assign ia_data = combined[31:0];
    assign ia_mask = (bytes_now >= 4'd4) ? 4'b1111 :        // full word
                     (bytes_now == 4'd3) ? 4'b0111 :
                     (bytes_now == 4'd2) ? 4'b0011 : 4'b0001;

    // write B: the tail of a row (written one cycle later, other bank busy-free)
    reg         pend_en;
    reg         pend_bank;
    reg  [7:0]  pend_addr;
    reg  [31:0] pend_data;
    reg  [3:0]  pend_mask;

    assign pend_blocked = pend_en && p0_busy[pend_bank];   // wait for a free cycle
    assign ib_en   = pend_en && !pend_blocked;
    assign ib_bank = pend_bank;
    assign ib_addr = pend_addr;
    assign ib_data = pend_data;
    assign ib_mask = pend_mask;

    assign image_in   = finished;
    assign image_done = image_in && !pend_en;
    // a pending tail belongs to the row before 'row'
    assign rows_done  = image_done ? n : (pend_en ? row - 7'd1 : row);

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            k_count  <= 7'd0;
            row      <= 7'd0;
            slot     <= 5'd0;
            col      <= 7'd0;
            finished <= 1'b0;
            pend_en  <= 1'b0;
            hold     <= 24'd0;
        end else if (job_accept) begin
            k_count  <= 7'd0;
            row      <= 7'd0;
            slot     <= 5'd0;
            col      <= 7'd0;
            finished <= 1'b0;
            pend_en  <= 1'b0;
            hold     <= 24'd0;              // 'combined' ORs hold in: it must start at 0
        end else begin
            if (take_k) k_count <= k_count + 7'd1;

            // the pending tail is written in the cycle after it was made
            // (or later, if a feeder reads its bank in that cycle)
            if (take_i && !finished && row_ends && (bytes_now > 4'd4))
                pend_en <= 1'b1;
            else if (!pend_blocked)
                pend_en <= 1'b0;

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
                    row  <= row + 7'd1;
                    slot <= (slot == 5'd23) ? 5'd0 : slot + 5'd1;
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
            pend_addr <= word_addr + 8'd1;                  // same row, next word
            pend_data <= {8'd0, combined[55:32]};       // bytes 4..6, moved to lanes 0..2
            pend_mask <= (bytes_now == 4'd7) ? 4'b0111 :
                         (bytes_now == 4'd6) ? 4'b0011 : 4'b0001;
        end
    end

endmodule
