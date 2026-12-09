`timescale 1ns/1ps
// =============================================================================
// input_side.v  -  accepts the input stream: kernel words, then image words
// =============================================================================
//
// KERNEL  (ceil(K*K/4) words)  -  through the same row realigner (rows of K)
//   Each kernel row starts on its own word in the kernel area of the image RAM:
//       weight W[u][v] -> bank u mod 2, address 224 + (u/2)*4 + v/4, byte v mod 4
//   so the 8 weights of one row of a kernel chunk are exactly 2 words
//   (weight_feeder.v).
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
    input             load_image,           // the image may stream in (COMPUTE)
    input      [6:0]  free_row,             // rows below this are no longer read
    input             wt_rd_en,             // the weight feeder reads port 0 ...
    input             wt_rd_bank,           // ... of this bank in this cycle

    // ---- job constants -------------------------------------------------------
    input      [6:0]  n,                    // N
    input      [6:0]  kernel_words,         // ceil(K*K/4)
    input      [10:0] image_words,          // ceil(N*N/4)

    // ---- the input stream -----------------------------------------------------
    input      [31:0] in_data,
    input             in_valid,
    output            in_ready,

    input      [4:0]  k,                    // K

    // ---- writes (A: current, B: pending tail): to the output RAM (kernel area)
    //      while load_kernel, to the image RAM while load_image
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
    // ---- the tail write of the next cycle cannot wait: the weight feeder -----
    //      keeps off its bank
    output            pend_busy,
    output            pend_busy_bank,

    // ---- progress ---------------------------------------------------------------
    output            kernel_done,
    output            image_done,           // all image words in AND written
    output     [6:0]  rows_done             // image rows 0 .. rows_done-1 are written
);

    // -------------------------------------------------------------------------
    // Word counters and the handshake
    // -------------------------------------------------------------------------
    reg  [6:0]  k_count;                    // kernel words received
    reg  [10:0] i_count;                    // image  words received

    wire   kernel_in   = (k_count == kernel_words);
    wire   image_in    = (i_count == image_words);

    reg  [6:0]  row;                        // R: the row being written (see below)
    reg  [4:0]  slot;                       // R mod 28: its slot in the ring
    wire [6:0]  ahead   = row - free_row;
    wire        ring_ok = (ahead < 7'd28);
    wire        port_ok = !(wt_rd_en && wt_rd_bank == row[0]);

    assign in_ready = (load_kernel && !kernel_in) ||
                      (load_image && !image_in && ring_ok && port_ok);
    wire   take     = in_valid && in_ready;             // a word is transferred
    wire   take_k   = take && load_kernel;
    wire   take_i   = take && load_image;

    // -------------------------------------------------------------------------
    // Image: the row realigner
    // -------------------------------------------------------------------------
    reg  [6:0]  col;                        // C: next column of that row
    reg  [23:0] hold;                       // bytes of row R not yet written
    reg         finished;                   // the last row is complete
    wire [1:0]  held = col[1:0];            // how many bytes are in 'hold'

    // row length: K for the kernel, N for the image
    wire [6:0]  len         = load_kernel ? {2'b00, k} : n;
    wire        take_r      = take_k || take_i;

    // pixels of this word that belong to row R (the rest start row R+1)
    wire [6:0]  left_in_row = len - col;                      // 1 .. N
    wire        row_ends    = (left_in_row <= 7'd4);
    wire [2:0]  m           = row_ends ? left_in_row[2:0] : 3'd4;
    wire [3:0]  bytes_now   = held + m;                     // bytes for row R: 1..7

    // hold | new word shifted up by 'held' bytes (56 bits = 7 bytes)
    wire [55:0] combined = ({24'd0, in_data} << (8 * held)) | {32'd0, hold};

    // where row R, word col/4 lives
    wire [7:0]  word_addr = load_kernel ? (8'd224 + {3'd0, row[3:1], col[3:2]})
                                        : {slot[4:1], col[5:2]};

    // write A: the first (full or final partial) word of row R
    // K = 2 is the only case where ONE word ends two rows (the whole kernel is
    // [w00 w01 w10 w11]): it is written directly, row 0 on channel A (bank 0)
    // and row 1 on channel B (bank 1), both at address 128.
    wire   k2 = take_k && (k == 5'd2);

    assign ia_en   = take_r && !finished;
    assign ia_bank = k2 ? 1'b0 : row[0];
    assign ia_addr = k2 ? 8'd224 : word_addr;
    assign ia_data = k2 ? in_data : combined[31:0];
    assign ia_mask = k2 ? 4'b0011 :
                     (bytes_now >= 4'd4) ? 4'b1111 :        // full word
                     (bytes_now == 4'd3) ? 4'b0111 :
                     (bytes_now == 4'd2) ? 4'b0011 : 4'b0001;

    // write B: the tail of a row (written one cycle later, other bank busy-free)
    reg         pend_en;
    reg         pend_bank;
    reg  [7:0]  pend_addr;
    reg  [31:0] pend_data;
    reg  [3:0]  pend_mask;

    assign ib_en   = k2 || pend_en;
    assign ib_bank = k2 ? 1'b1 : pend_bank;
    assign ib_addr = k2 ? 8'd224 : pend_addr;
    assign ib_data = k2 ? {16'd0, in_data[31:16]} : pend_data;
    assign ib_mask = k2 ? 4'b0011 : pend_mask;

    assign kernel_done = kernel_in && !pend_en;
    assign image_done  = image_in  && !pend_en;

    assign pend_busy      = pend_en;
    assign pend_busy_bank = pend_bank;

    // complete rows: every row below 'row'; one less while the tail of row-1
    // is still pending; all N rows once the last row is complete
    assign rows_done = finished ? (pend_en ? n - 7'd1 : n)
                                : (pend_en ? row - 7'd1 : row);

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            k_count  <= 7'd0;
            i_count  <= 11'd0;
            row      <= 7'd0;
            slot     <= 5'd0;
            col      <= 7'd0;
            finished <= 1'b0;
            pend_en  <= 1'b0;
            hold     <= 24'd0;
        end else if (job_accept || (load_kernel && kernel_done)) begin
            k_count  <= 7'd0;
            i_count  <= 11'd0;
            row      <= 7'd0;
            slot     <= 5'd0;
            col      <= 7'd0;
            finished <= 1'b0;
            pend_en  <= 1'b0;
            hold     <= 24'd0;              // 'combined' ORs hold in: it must start at 0
        end else begin
            if (take_k) k_count <= k_count + 7'd1;
            if (take_i) i_count <= i_count + 11'd1;

            // the pending tail is written in the cycle after it was made
            pend_en <= take_r && !finished && row_ends && (bytes_now > 4'd4) && !k2;

            if (take_r && !finished) begin
                // bytes of row R that do not fill a word wait in 'hold'
                hold <= row_ends ? (in_data >> (8 * m))       // first 4-m pixels of row R+1
                                 : combined[55:32];            // 'held' bytes stay behind

                if (!row_ends) begin
                    // all 4 pixels stay in row R
                    col <= col + 7'd4;
                end else if (row == len - 7'd1) begin
                    // last pixel of the image: drop the padding bytes
                    finished <= 1'b1;
                end else begin
                    // row R ends here: the remaining 4-m pixels start row R+1
                    row  <= row + 7'd1;
                    slot <= (slot == 5'd27) ? 5'd0 : slot + 5'd1;
                    col  <= {4'd0, 3'd4 - m};
                end
            end
        end
    end

    // data registers (no reset needed)
    always @(posedge clk) begin
        if (take_r && !finished) begin
            // tail of row R: bytes 4 .. bytes_now-1 of 'combined'
            pend_bank <= row[0];
            pend_addr <= word_addr + 9'd1;
            pend_data <= {8'd0, combined[55:32]};       // bytes 4..6, moved to lanes 0..2
            pend_mask <= (bytes_now == 4'd7) ? 4'b0111 :
                         (bytes_now == 4'd6) ? 4'b0011 : 4'b0001;
        end
    end

endmodule
