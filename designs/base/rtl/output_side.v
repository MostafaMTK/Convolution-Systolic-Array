`timescale 1ns/1ps
// =============================================================================
// output_side.v  -  sends the output words, in order, on the output stream
// =============================================================================
//
// Words 0, 1, 2, ... are read from the output buffer (port 1 of the output RAM)
// as soon as they are complete (word index < words_ready), and offered on
// out_data / out_valid. The valid/ready rules of the handout:
//   * out_valid stays 1 and out_data stays unchanged until the word is taken;
//   * a word is transferred on a rising edge with out_valid = out_ready = 1.
//
// ONE READ IN FLIGHT
//   cycle t   : read word n           (only if the output register will be free)
//   cycle t+1 : SRAM answers; on the edge at the end of t+1, out_data <= dout
//   cycle t+2 : out_valid = 1 ... until out_ready takes it
//   So a word can be sent every 2 cycles. That is enough here: the outputs
//   stream out while the array computes the next band (see the design notes
//   for a full-speed variant).
//
// SHARING PORT 1
//   The weight feeder also reads port 1 and has priority: if it reads the
//   same bank in this cycle, the output side just waits one cycle.
//
// LAST WORD
//   The handout wants the unused bytes of the last word to be 0. The buffer
//   may hold old bytes there, so they are cleared here.
// =============================================================================
module output_side (
    input             clk,
    input             rst_n,
    input             job_accept,           // clears the per-job counters
    input             active,               // the job is computing or finishing

    // ---- job constants -------------------------------------------------------
    input      [9:0]  total_words,          // ceil(Wout^2 / 4)
    input      [1:0]  last_word_bytes,      // Wout^2 mod 4 (0 means a full word)

    // ---- how far the buffer is complete (from the output writer) ------------
    input      [9:0]  words_ready,

    // ---- port 1 of the output RAM --------------------------------------------
    input             weight_rd_en,         // the weight feeder reads this cycle ...
    input             weight_rd_bank,       // ... from this bank
    output            rd_en,
    output            rd_bank,
    output     [7:0]  rd_addr,
    input      [31:0] dout_bank0,
    input      [31:0] dout_bank1,

    // ---- the output stream ----------------------------------------------------
    output reg [31:0] out_data,
    output reg        out_valid,
    input             out_ready,

    // ---- progress -------------------------------------------------------------
    output reg [9:0]  words_sent,
    output            all_sent
);

    reg  [9:0] next_word;                   // next word to read
    reg        in_flight;                   // a read was started last cycle
    reg        in_flight_bank;
    reg        in_flight_last;              // it is the job's last word

    wire       transfer    = out_valid && out_ready;
    wire       reg_free    = !out_valid || transfer;     // free by the end of this cycle
    wire       port_taken  = weight_rd_en && (weight_rd_bank == next_word[0]);

    // start a read when: there is a complete word, nothing in flight,
    // the output register will be free, and the weight feeder leaves the bank
    assign rd_en   = active && (next_word < words_ready) && !in_flight
                     && reg_free && !port_taken;
    assign rd_bank = next_word[0];                       // circular buffer: 256 words,
    assign rd_addr = {1'b0, next_word[7:1]};             //   word w at bank w[0], addr w[7:1]

    // the word coming back from the SRAM, with unused bytes cleared if last
    wire [31:0] dout     = in_flight_bank ? dout_bank1 : dout_bank0;
    wire [31:0] keep     = (!in_flight_last || last_word_bytes == 2'd0) ? 32'hFFFF_FFFF :
                           (last_word_bytes == 2'd1) ? 32'h0000_00FF :
                           (last_word_bytes == 2'd2) ? 32'h0000_FFFF : 32'h00FF_FFFF;

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            next_word  <= 10'd0;
            in_flight  <= 1'b0;
            out_valid  <= 1'b0;
            words_sent <= 10'd0;
        end else if (job_accept) begin
            next_word  <= 10'd0;
            in_flight  <= 1'b0;
            out_valid  <= 1'b0;
            words_sent <= 10'd0;
        end else begin
            // a read starts
            in_flight <= rd_en;
            if (rd_en)
                next_word <= next_word + 10'd1;

            // the word arrives: it lands in the (free) output register
            if (in_flight)
                out_valid <= 1'b1;
            else if (transfer)
                out_valid <= 1'b0;

            if (transfer)
                words_sent <= words_sent + 10'd1;
        end
    end

    // data registers (no reset needed)
    always @(posedge clk) begin
        if (rd_en) begin
            in_flight_bank <= rd_bank;
            in_flight_last <= (next_word == total_words - 10'd1);
        end
        if (in_flight)
            out_data <= dout & keep;
    end

    assign all_sent = (words_sent == total_words);

endmodule
