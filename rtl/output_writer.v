`timescale 1ns/1ps
// =============================================================================
// output_writer.v  -  puts each finished tile row into the output buffer
// =============================================================================
//
// INPUT: one tile row = 8 output pixels  out[r][c0 .. c0+7]  (r = r0 + i),
//        arriving every 2 cycles (rows i = 0..7 of the tile, in order).
//
// WHERE THEY GO
//   The output buffer keeps the pixels in their FINAL stream order, so the
//   output side only has to read words 0, 1, 2, ... and send them:
//
//       linear index      q = r * Wout + c          (Wout = N - K + 1)
//       word, byte        q / 4,  q mod 4
//
//   The 8 pixels of a tile row are 8 consecutive q's, so they touch at most
//   3 words. Example: q = 4*w0 + 2  ->
//
//       word w0  : [ .  .  p0 p1 ]     (bytes 0,1 belong to another tile)
//       word w0+1: [ p2 p3 p4 p5 ]
//       word w0+2: [ p6 p7 .  .  ]
//
//   The SRAM macro has a byte mask (wmask), so each word is written with only
//   its own bytes enabled: neighbouring tiles never overwrite each other.
//
// TWO BANKS, TWO CYCLES
//   Words alternate between two banks (bank = word mod 2), so words w0 and
//   w0+1 are written together in the first cycle and w0+2 in the second -
//   exactly the 2 cycles before the next tile row arrives.
//
// CIRCULAR BUFFER
//   The buffer holds 256 words (1024 pixels). Word w lives at bank w[0],
//   address w[7:1]: older words are overwritten once the output side has sent
//   them (the controller checks there is room before starting a band).
//
// BAND COMPLETE
//   After the last row of the last tile of a band (8 output rows), every word
//   below (r0+8)*Wout/4 is complete: 'words_ready' moves up so the output side
//   may send them. After the last band it becomes the total word count.
// =============================================================================
module output_writer (
    input             clk,
    input             rst_n,
    input             job_accept,           // clears the per-job state

    // ---- job constants -------------------------------------------------------
    input      [6:0]  wout,                 // Wout = N - K + 1
    input      [9:0]  total_words,          // ceil(Wout^2 / 4)

    // ---- one tile row from the rescalers ------------------------------------
    input             row_valid,
    input      [63:0] row_pixels,           // column j at [8*j +: 8]

    // ---- two write channels into port 0 of the output RAM -------------------
    output            wa_en,
    output            wa_bank,
    output     [7:0]  wa_addr,
    output     [31:0] wa_data,
    output     [3:0]  wa_mask,
    output            wb_en,
    output            wb_bank,
    output     [7:0]  wb_addr,
    output     [31:0] wb_data,
    output     [3:0]  wb_mask,

    // ---- how many output words are complete (for the output side) -----------
    output reg [9:0]  words_ready
);

    // -------------------------------------------------------------------------
    // Which output row is this? The writer follows the tile order itself
    // (tiles left to right, bands top to bottom; rows of a tile in order 0..7),
    // so it needs nothing from the controller and no multiplier:
    //   q_row = (tile_r0 + row_idx) * Wout + tile_c0   kept as a running sum
    // -------------------------------------------------------------------------
    reg  [6:0]  tile_r0, tile_c0;
    reg  [2:0]  row_idx;
    reg  [11:0] band_q;                                 // tile_r0 * Wout
    reg  [11:0] q;                                      // linear index of pixel j = 0
    wire [6:0]  r      = tile_r0 + row_idx;
    wire        row_in = (r < wout);                    // row 7 of the last band may be outside
    wire        tile_last_in_band = (tile_c0 + 7'd8 >= wout);
    wire        tile_last_band    = (tile_r0 + 7'd8 >= wout);
    wire [11:0] band_end_q        = band_q + {2'd0, wout, 3'b000};   // first q of the next band

    // pixel j is real only if its column and row are inside the output image
    reg  [7:0]  col_ok;
    integer j;
    always @* begin
        for (j = 0; j < 8; j = j + 1)
            col_ok[j] = row_in && ((tile_c0 + j) < wout);
    end

    // -------------------------------------------------------------------------
    // Place the 8 bytes at their byte position inside 3 consecutive words
    // -------------------------------------------------------------------------
    wire [1:0]  first_byte = q[1:0];
    wire [9:0]  w0     = q[11:2];                       // first word touched

    wire [95:0] placed      = {32'd0, row_pixels} << (8 * first_byte);
    wire [11:0] placed_mask = {4'd0,  col_ok}     << first_byte;

    wire [9:0]  w1 = w0 + 10'd1;
    wire [9:0]  w2 = w0 + 10'd2;

    // -------------------------------------------------------------------------
    // Cycle A (row arrives): words w0 and w0+1, one per bank
    // Cycle B (next cycle):  word  w0+2, kept in registers until then
    // -------------------------------------------------------------------------
    reg        pend_en;
    reg [9:0]  pend_word;
    reg [31:0] pend_data;
    reg [3:0]  pend_mask;

    // channel A: word w0 in cycle A, word w0+2 in cycle B
    assign wa_en   = row_valid ? (placed_mask[3:0] != 4'd0) : pend_en;
    assign wa_bank = row_valid ? w0[0]         : pend_word[0];
    assign wa_addr = row_valid ? {1'b0, w0[7:1]} : {1'b0, pend_word[7:1]};
    assign wa_data = row_valid ? placed[31:0]  : pend_data;
    assign wa_mask = row_valid ? placed_mask[3:0] : pend_mask;

    // channel B: word w0+1 in cycle A (always the other bank)
    assign wb_en   = row_valid && (placed_mask[7:4] != 4'd0);
    assign wb_bank = w1[0];
    assign wb_addr = {1'b0, w1[7:1]};
    assign wb_data = placed[63:32];
    assign wb_mask = placed_mask[7:4];

    // -------------------------------------------------------------------------
    // Row counter, the pending third word, and words_ready
    // -------------------------------------------------------------------------
    reg        ready_update;                    // apply new_ready next cycle
    reg [9:0]  new_ready;

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            row_idx      <= 3'd0;
            pend_en      <= 1'b0;
            ready_update <= 1'b0;
            words_ready  <= 10'd0;
        end else if (job_accept) begin
            row_idx      <= 3'd0;
            pend_en      <= 1'b0;
            ready_update <= 1'b0;
            words_ready  <= 10'd0;
        end else begin
            pend_en <= row_valid && (placed_mask[11:8] != 4'd0);

            if (row_valid) begin
                row_idx <= row_idx + 3'd1;      // wraps 7 -> 0 for the next tile
                // last row of the last tile of a band: the band is complete
                ready_update <= (row_idx == 3'd7) && tile_last_in_band;
                new_ready    <= tile_last_band ? total_words : band_end_q[11:2];
            end else begin
                ready_update <= 1'b0;
            end

            // one cycle later, so the third word (cycle B) is written first
            if (ready_update)
                words_ready <= new_ready;
        end
    end

    // tile position and running linear index (data, set at acceptance)
    always @(posedge clk) begin
        if (job_accept) begin
            tile_r0 <= 7'd0;  tile_c0 <= 7'd0;  band_q <= 12'd0;  q <= 12'd0;
        end else if (row_valid) begin
            if (row_idx != 3'd7) begin
                q <= q + {5'd0, wout};                          // next row of the tile
            end else if (tile_last_in_band) begin
                tile_c0 <= 7'd0;                                // next band
                tile_r0 <= tile_r0 + 7'd8;
                band_q  <= band_end_q;
                q       <= band_end_q;
            end else begin
                tile_c0 <= tile_c0 + 7'd8;                      // next tile of the band
                q       <= band_q + {5'd0, tile_c0} + 12'd8;
            end
        end
    end

    always @(posedge clk) begin
        pend_word <= w2;
        pend_data <= placed[95:64];
        pend_mask <= placed_mask[11:8];
    end

endmodule
