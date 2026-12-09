`timescale 1ns/1ps
// =============================================================================
// output_writer.v  -  puts each finished tile row into the output buffer
// =============================================================================
//
// INPUT: one tile row = 8 output pixels  out[r][c0 .. c0+7]  (r = r0 + i),
//        arriving every 2 cycles (rows i = 0..7 of the tile, in order).
//
// WHERE THEY GO (row-aligned, see out_ram.v)
//   word A = pixels 0..3 -> address (r mod 16)*16 + c0/4      (cycle of arrival)
//   word B = pixels 4..7 -> address (r mod 16)*16 + c0/4 + 1  (next cycle)
//   Pixels outside the output image (last tile column / last band) are not
//   written (byte mask). One write per cycle: one SRAM write port suffices.
//
// TILE ORDER
//   The writer follows the tile order itself (tiles left to right, bands top
//   to bottom), so it needs nothing from the controller.
//
// BAND COMPLETE
//   After the last row of the last tile of a band, rows r0 .. r0+7 are
//   complete: rows_ready moves up so the output side may read them.
// =============================================================================
module output_writer (
    input             clk,
    input             rst_n,
    input             job_accept,           // clears the per-job state

    // ---- job constants -------------------------------------------------------
    input      [6:0]  wout,                 // Wout = N - K + 1

    // ---- one tile row from the rescalers ------------------------------------
    input             row_valid,
    input      [63:0] row_pixels,           // column j at [8*j +: 8]

    // ---- one write channel into port 0 of the output RAM --------------------
    output            wr_en,
    output     [7:0]  wr_addr,
    output     [31:0] wr_data,
    output     [3:0]  wr_mask,

    // ---- output rows 0 .. rows_ready-1 are complete (for the output side) ---
    output reg [6:0]  rows_ready
);

    // -------------------------------------------------------------------------
    // Which output row is this?
    // -------------------------------------------------------------------------
    reg  [6:0]  tile_r0, tile_c0;
    reg  [2:0]  row_idx;
    wire [6:0]  r      = tile_r0 + {4'd0, row_idx};
    wire        row_in = (r < wout);                    // row 7 of the last band may be outside
    wire        tile_last_in_band = (tile_c0 + 7'd8 >= wout);
    wire        tile_last_band    = (tile_r0 + 7'd8 >= wout);

    // pixel j is real only if its column and row are inside the output image
    reg  [7:0]  col_ok;
    integer j;
    always @* begin
        for (j = 0; j < 8; j = j + 1)
            col_ok[j] = row_in && ((tile_c0 + j) < wout);
    end

    wire [7:0]  addr_a = {r[3:0], tile_c0[5:2]};       // c0/4 is even: word B = addr_a + 1

    // -------------------------------------------------------------------------
    // Cycle A: word A; cycle B: word B (kept in registers until then)
    // -------------------------------------------------------------------------
    reg        pend_en;
    reg [7:0]  pend_addr;
    reg [31:0] pend_data;
    reg [3:0]  pend_mask;

    assign wr_en   = row_valid ? (col_ok[3:0] != 4'd0) : pend_en;
    assign wr_addr = row_valid ? addr_a                : pend_addr;
    assign wr_data = row_valid ? row_pixels[31:0]      : pend_data;
    assign wr_mask = row_valid ? col_ok[3:0]           : pend_mask;

    reg        ready_update;                    // apply new_ready next cycle
    reg [6:0]  new_ready;

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            row_idx      <= 3'd0;
            pend_en      <= 1'b0;
            ready_update <= 1'b0;
            rows_ready   <= 7'd0;
        end else if (job_accept) begin
            row_idx      <= 3'd0;
            pend_en      <= 1'b0;
            ready_update <= 1'b0;
            rows_ready   <= 7'd0;
        end else begin
            pend_en <= row_valid && (col_ok[7:4] != 4'd0);

            if (row_valid) begin
                row_idx <= row_idx + 3'd1;      // wraps 7 -> 0 for the next tile
                // last row of the last tile of a band: the band is complete
                ready_update <= (row_idx == 3'd7) && tile_last_in_band;
                new_ready    <= tile_last_band ? wout : tile_r0 + 7'd8;
            end else begin
                ready_update <= 1'b0;
            end

            // one cycle later, so word B of the last row is written first
            if (ready_update)
                rows_ready <= new_ready;
        end
    end

    // tile position (data, set at acceptance) and the pending word B
    always @(posedge clk) begin
        if (job_accept) begin
            tile_r0 <= 7'd0;  tile_c0 <= 7'd0;
        end else if (row_valid && row_idx == 3'd7) begin
            if (tile_last_in_band) begin
                tile_c0 <= 7'd0;                            // next band
                tile_r0 <= tile_r0 + 7'd8;
            end else begin
                tile_c0 <= tile_c0 + 7'd8;                  // next tile of the band
            end
        end
        pend_addr <= addr_a + 8'd1;
        pend_data <= row_pixels[63:32];
        pend_mask <= col_ok[7:4];
    end

endmodule
