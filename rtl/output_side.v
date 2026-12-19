`timescale 1ns/1ps
// =============================================================================
// output_side.v  -  sends the output words, in order, on the output stream
// =============================================================================
//
// The output buffer keeps each output row in its own slot of 16 words
// (out_ram.v). The stream wants the rows packed continuously: pixel
// q = r*Wout + c in word q/4. So this block reads the rows in order and packs
// them back (the reverse of the input side's realigner):
//
//   row r = words 0 .. nw-1 of slot r mod 16    (nw = ceil(Wout/4));
//           all hold 4 pixels except the last one (Wout mod 4, if not 0)
//
//   PACKER:  bytes waiting ('hold', 0..3 of them, count h)
//            + the n bytes of the word just read  (n = 4 or Wout mod 4)
//            -> if h + n >= 4: one output word = the first 4 bytes,
//               the rest (h + n - 4 bytes) waits in hold
//            -> else everything waits in hold
//   After the last row, a non-empty hold is sent as the last word, its
//   unused bytes 0 (the handout's rule).
//
// FULL SPEED: ONE WORD PER CYCLE
//   cycle t   : read a word (or start the final flush)
//   cycle t+1 : SRAM answers; on the edge at the end of t+1 the packed word
//               (if one is complete) lands in out_data (if it is free by then)
//               or in the skid register
//   A read produces at most one output word, so a read starts whenever
//   words held + read in flight - word leaving now < 2.
//   The valid/ready rules of the handout: out_valid stays 1 and out_data
//   stays unchanged until the word is taken.
//
// ROWS
//   A row is read only once it is complete (rows_ready, from the writer).
//   rows_read tells the controller which slots are free again.
// =============================================================================
module output_side (
    input             clk,
    input             rst_n,
    input             job_accept,           // clears the per-job counters
    input             active,               // the job is computing or finishing

    // ---- job constants -------------------------------------------------------
    input      [6:0]  wout,                 // Wout = N - K + 1
    input      [9:0]  total_words,          // ceil(Wout^2 / 4)

    // ---- rows of the output buffer ---------------------------------------------
    input      [6:0]  rows_ready,           // rows 0 .. rows_ready-1 are complete
    output reg [6:0]  rows_read,            // rows 0 .. rows_read-1 are read (slots free)

    // ---- port 1 of the output RAM --------------------------------------------
    output            rd_en,
    output     [7:0]  rd_addr,
    input      [31:0] dout,

    // ---- the output stream ----------------------------------------------------
    output reg [31:0] out_data,
    output reg        out_valid,
    input             out_ready,

    // ---- progress -------------------------------------------------------------
    output reg [9:0]  words_sent,
    output            all_sent
);

    // ---- row shape -------------------------------------------------------------
    wire [3:0] last_w   = wout[5:2] + {3'd0, wout[1:0] != 2'd0} - 4'd1;   // nw - 1
    wire [2:0] tail_n   = (wout[1:0] == 2'd0) ? 3'd4 : {1'b0, wout[1:0]};

    // ---- read position -----------------------------------------------------------
    reg  [3:0] rd_w;                        // word inside the row
    reg        flushed;                     // the final partial word went out

    reg        in_flight;                   // a read (or the flush) answers this cycle
    reg        in_flush;                    //   it is the flush
    reg  [2:0] in_n;                        //   bytes of the word read
    reg [31:0] skid_data;                   // second slot: a word that arrived
    reg        skid_valid;                  //   while out_data was still waiting
    reg [23:0] hold;                        // bytes waiting for the next word
    reg  [1:0] h;                           // how many

    wire       transfer = out_valid && out_ready;
    wire [1:0] occupied = {1'b0, out_valid} + {1'b0, skid_valid} + {1'b0, in_flight}
                          - {1'b0, transfer};
    wire       room     = (occupied < 2'd2);

    wire       rows_done = (rows_read == wout);                 // every row read
    wire       can_read  = active && room && !rows_done && (rows_read < rows_ready);
    wire       do_flush  = active && room && rows_done && !flushed && !in_flight
                           && (h != 2'd0);

    assign rd_en   = can_read;
    assign rd_addr = {rows_read[3:0], rd_w};

    // -------------------------------------------------------------------------
    // The packer (combinational, on the word that arrives this cycle)
    // -------------------------------------------------------------------------
    wire [31:0] keep     = (in_n == 3'd1) ? 32'h0000_00FF :
                           (in_n == 3'd2) ? 32'h0000_FFFF :
                           (in_n == 3'd3) ? 32'h00FF_FFFF : 32'hFFFF_FFFF;
    wire [31:0] data_in  = in_flush ? 32'd0 : (dout & keep);
    wire [55:0] combined = ({24'd0, data_in} << (8 * h)) | {32'd0, hold};
    wire [3:0]  total    = {2'b00, h} + (in_flush ? 4'd0 : {1'b0, in_n});
    wire        emit     = in_flight && (in_flush || total >= 4'd4);

    // where an emitted word goes: out_data if it is (or becomes) free, else skid
    wire        head_free = !out_valid || (transfer && !skid_valid);

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            rows_read  <= 7'd0;
            rd_w       <= 4'd0;
            flushed    <= 1'b0;
            in_flight  <= 1'b0;
            out_valid  <= 1'b0;
            skid_valid <= 1'b0;
            words_sent <= 10'd0;
            h          <= 2'd0;
        end else if (job_accept) begin
            rows_read  <= 7'd0;
            rd_w       <= 4'd0;
            flushed    <= 1'b0;
            in_flight  <= 1'b0;
            out_valid  <= 1'b0;
            skid_valid <= 1'b0;
            words_sent <= 10'd0;
            h          <= 2'd0;
        end else begin
            // ---- issue: the next word of the row, or the final flush ----------
            in_flight <= can_read || do_flush;
            if (can_read) begin
                if (rd_w == last_w) begin
                    rd_w      <= 4'd0;
                    rows_read <= rows_read + 7'd1;
                end else begin
                    rd_w      <= rd_w + 4'd1;
                end
            end
            if (do_flush)
                flushed <= 1'b1;

            // ---- packer: bytes left over ---------------------------------------
            if (in_flight)
                h <= in_flush ? 2'd0 : total[1:0];      // (total - 4 if a word left)

            // ---- out_data / skid --------------------------------------------------
            if (transfer)
                out_valid <= skid_valid || emit;
            else if (emit)
                out_valid <= 1'b1;

            if (emit && !head_free)
                skid_valid <= 1'b1;
            else if (transfer)
                skid_valid <= 1'b0;

            if (transfer)
                words_sent <= words_sent + 10'd1;
        end
    end

    // data registers (no reset needed)
    always @(posedge clk) begin
        if (can_read) begin
            in_n     <= (rd_w == last_w) ? tail_n : 3'd4;
            in_flush <= 1'b0;
        end
        if (do_flush)
            in_flush <= 1'b1;
        if (job_accept)
            hold <= 24'd0;                              // ORed into the next word: must start at 0
        else if (in_flight)
            hold <= emit ? combined[55:32] : combined[23:0];

        if (transfer && skid_valid)
            out_data <= skid_data;                      // the older word moves up
        else if (emit && head_free)
            out_data <= combined[31:0];
        if (emit && !(head_free && !(transfer && skid_valid)))
            skid_data <= combined[31:0];
    end

    assign all_sent = (words_sent == total_words);

endmodule
