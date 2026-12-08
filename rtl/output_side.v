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
// FULL SPEED: ONE WORD PER CYCLE
//   cycle t   : read word n
//   cycle t+1 : SRAM answers; on the edge at the end of t+1 the word lands in
//               out_data (if it is free by then) or in the skid register
//   A read starts whenever the two slots (out_data, skid) cannot overflow:
//   words held + read in flight - word leaving now < 2. With out_ready = 1
//   a word leaves every cycle; under back-pressure at most two words wait.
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
    reg [31:0] skid_data;                   // second slot: a word that arrived
    reg        skid_valid;                  //   while out_data was still waiting

    wire       transfer    = out_valid && out_ready;
    wire       port_taken  = weight_rd_en && (weight_rd_bank == next_word[0]);

    // words that will occupy the two slots (out_data, skid) at the end of this
    // cycle if no new read starts: at most one more read may be in flight
    wire [1:0] occupied    = {1'b0, out_valid} + {1'b0, skid_valid} + {1'b0, in_flight}
                             - {1'b0, transfer};

    // start a read when: there is a complete word, a slot will be free for it,
    // and the weight feeder leaves the bank. One read per cycle at most.
    assign rd_en   = active && (next_word < words_ready) && (occupied < 2'd2) && !port_taken;
    assign rd_bank = next_word[0];                       // circular buffer: 256 words,
    assign rd_addr = {1'b0, next_word[7:1]};             //   word w at bank w[0], addr w[7:1]

    // the word coming back from the SRAM, with unused bytes cleared if last
    wire [31:0] dout     = in_flight_bank ? dout_bank1 : dout_bank0;
    wire [31:0] keep     = (!in_flight_last || last_word_bytes == 2'd0) ? 32'hFFFF_FFFF :
                           (last_word_bytes == 2'd1) ? 32'h0000_00FF :
                           (last_word_bytes == 2'd2) ? 32'h0000_FFFF : 32'h00FF_FFFF;
    wire [31:0] arriving = dout & keep;

    // where the arriving word goes: out_data if it is (or becomes) free, else skid
    wire        head_free = !out_valid || (transfer && !skid_valid);

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            next_word  <= 10'd0;
            in_flight  <= 1'b0;
            out_valid  <= 1'b0;
            skid_valid <= 1'b0;
            words_sent <= 10'd0;
        end else if (job_accept) begin
            next_word  <= 10'd0;
            in_flight  <= 1'b0;
            out_valid  <= 1'b0;
            skid_valid <= 1'b0;
            words_sent <= 10'd0;
        end else begin
            in_flight <= rd_en;
            if (rd_en)
                next_word <= next_word + 10'd1;

            // out_data: stays until taken; refilled from skid, or from the SRAM
            if (transfer)
                out_valid <= skid_valid || in_flight;
            else if (in_flight)
                out_valid <= 1'b1;

            // skid: filled when a word arrives while out_data is still busy
            if (in_flight && !head_free)
                skid_valid <= 1'b1;
            else if (transfer)
                skid_valid <= 1'b0;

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
        if (transfer && skid_valid)
            out_data <= skid_data;                      // the older word moves up
        else if (in_flight && head_free)
            out_data <= arriving;
        if (in_flight && !(head_free && !(transfer && skid_valid)))
            skid_data <= arriving;
    end

    assign all_sent = (words_sent == total_words);

endmodule
