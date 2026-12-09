`timescale 1ns/1ps
// =============================================================================
// output_side.v  -  sends the output words, in order, on the output stream
//                   (OVERLAPPED version: a small queue of jobs, one done each)
// =============================================================================
//
// Words are read from the shared output ring (port 1 of the output RAM) as
// soon as they are complete (absolute word number < words_ready) and offered
// on out_data / out_valid. The valid/ready rules of the handout:
//   * out_valid stays 1 and out_data stays unchanged until the word is taken;
//   * a word is transferred on a rising edge with out_valid = out_ready = 1.
//
// ABSOLUTE WORD NUMBERS
//   Jobs follow each other in the ring without gaps: job n's words are
//   base(n) .. end(n)-1 and base(n+1) = end(n). So this block just sends
//   words 0, 1, 2, ... (16-bit counters that may wrap) and only needs to know
//   where each job ends: for the zeroed bytes of a job's last word and for the
//   job's done pulse.
//
// JOB QUEUE (2 entries)
//   The controller pushes a job {end word, Wout^2 mod 4} when the job starts
//   computing. Entry 0 is the job being sent. After its last word is
//   transferred, done = 1 for one cycle and the entry is removed.
//
// ONE READ IN FLIGHT
//   cycle t   : read word n           (only if the output register will be free)
//   cycle t+1 : SRAM answers; on the edge at the end of t+1, out_data <= dout
//   cycle t+2 : out_valid = 1 ... until out_ready takes it
//   So a word is sent every 2 cycles at most; done pulses never touch.
//
// SHARING PORT 1
//   The weight feeder also reads port 1 and has priority: if it reads the
//   same bank in this cycle, the output side just waits one cycle.
// =============================================================================
module output_side (
    input             clk,
    input             rst_n,
    // ---- job queue (from the controller) ----------------------------------------
    input             q_push,               // a job starts computing
    input      [15:0] q_end,                // its end word (absolute, exclusive)
    input      [1:0]  q_last_bytes,         // Wout^2 mod 4 (0 means a full last word)
    // ---- how far the ring is complete (from the output writer) --------------
    input      [15:0] words_ready,          // absolute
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
    output reg [15:0] sent_abs,             // words transferred so far (absolute)
    output reg        done                  // one cycle after a job's last word
);
    // ---- the queue ------------------------------------------------------------
    reg  [1:0]  q_count;
    reg  [15:0] e0_end, e1_end;
    reg  [1:0]  e0_lb,  e1_lb;

    reg  [15:0] next_word;                  // next word to read (absolute)
    reg         in_flight;                  // a read was started last cycle
    reg         in_flight_bank;
    reg         in_flight_last;             // it is the last word of its job
    reg  [1:0]  in_flight_lb;               // that job's Wout^2 mod 4

    wire       transfer   = out_valid && out_ready;
    wire       reg_free   = !out_valid || transfer;      // free by the end of this cycle
    wire       port_taken = weight_rd_en && (weight_rd_bank == next_word[0]);

    // differences of wrapping counters: "a is ahead of b" = 0 < a - b < 2^15
    wire [15:0] avail   = words_ready - next_word;
    wire        have    = (avail != 16'd0) && !avail[15];
    wire [15:0] to_e0   = e0_end - next_word;
    wire        in_e0   = (to_e0 != 16'd0) && !to_e0[15];   // word belongs to entry 0
    wire [15:0] cur_end = in_e0 ? e0_end : e1_end;
    wire [1:0]  cur_lb  = in_e0 ? e0_lb  : e1_lb;

    // start a read when: there is a complete word, nothing in flight,
    // the output register will be free, and the weight feeder leaves the bank
    assign rd_en   = have && !in_flight && reg_free && !port_taken;
    assign rd_bank = next_word[0];                       // ring: 256 words,
    assign rd_addr = {1'b0, next_word[7:1]};             //   word w at bank w[0], addr w[7:1]

    // the word coming back from the SRAM, with unused bytes cleared if last
    wire [31:0] dout = in_flight_bank ? dout_bank1 : dout_bank0;
    wire [31:0] keep = (!in_flight_last || in_flight_lb == 2'd0) ? 32'hFFFF_FFFF :
                       (in_flight_lb == 2'd1) ? 32'h0000_00FF :
                       (in_flight_lb == 2'd2) ? 32'h0000_FFFF : 32'h00FF_FFFF;

    wire job_end = transfer && (sent_abs + 16'd1 == e0_end);   // entry 0's last word goes

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            next_word <= 16'd0;
            in_flight <= 1'b0;
            out_valid <= 1'b0;
            sent_abs  <= 16'd0;
            done      <= 1'b0;
            q_count   <= 2'd0;
        end else begin
            // a read starts
            in_flight <= rd_en;
            if (rd_en)
                next_word <= next_word + 16'd1;
            // the word arrives: it lands in the (free) output register
            if (in_flight)
                out_valid <= 1'b1;
            else if (transfer)
                out_valid <= 1'b0;
            if (transfer)
                sent_abs <= sent_abs + 16'd1;
            // done: the cycle after the job's last word was transferred
            done <= job_end;
            // queue: remove entry 0 at its done, add pushed jobs at the end
            q_count <= q_count + {1'b0, q_push} - {1'b0, done};
        end
    end

    // queue entries and read bookkeeping (data, no reset needed)
    always @(posedge clk) begin
        if (done) begin                             // pop: entry 1 moves up
            e0_end <= e1_end;  e0_lb <= e1_lb;
        end
        if (q_push) begin
            if (q_count - {1'b0, done} == 2'd0) begin
                e0_end <= q_end;  e0_lb <= q_last_bytes;
            end else begin
                e1_end <= q_end;  e1_lb <= q_last_bytes;
            end
        end
        if (rd_en) begin
            in_flight_bank <= rd_bank;
            in_flight_last <= (next_word + 16'd1 == cur_end);
            in_flight_lb   <= cur_lb;
        end
        if (in_flight)
            out_data <= dout & keep;
    end
endmodule
