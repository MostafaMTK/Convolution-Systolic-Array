`timescale 1ns/1ps
// =============================================================================
// weight_feeder.v  -  turns controller commands into tokens for the array top
// =============================================================================
//
// A token = { weight, shift, mac, first, load, cap, drain } (+ emit, which
// does not enter the array: it marks the cycles the top row shows a result).
// The controller knows the control bits and where the weight sits in its
// kernel word (lane = wi mod 4, and 'pop' after the word's last weight); the
// control bits are delayed two cycles (S0 -> S1 -> S2) like a pixel feeder.
//
// WEIGHTS: A SMALL PREFETCH QUEUE
//   The kernel sits in both image RAM banks (image_ram.v). The weights of a
//   tile are used in order 0, 1, ..., K*K-1 and then again for the next tile,
//   so the kernel words are simply fetched in a circle (0, 1, .., last, 0, ..)
//   into a 2-word queue (head, next) whenever a port is free:
//     * a read is asked for when the queue (+ a read in flight) has room;
//     * the image RAM grants it on a free port (all but about 1 cycle in 4);
//     * the word arrives one cycle later and is appended to the queue.
//   A word lasts 4 MACs, at most one MAC per cycle, so the queue never runs
//   dry: the next word is in place long before the head's last weight is used.
//   The token's weight is byte 'lane' of the head; the head is dropped after
//   its last weight (pop).
// =============================================================================
module weight_feeder (
    input             clk,
    input             rst_n,
    input             job_accept,           // empties the queue
    input             active,               // the kernel is loaded (COMPUTE)
    input      [6:0]  kernel_words,         // ceil(K*K/4)

    // ---- command from the controller (stage S0) -----------------------------
    input             cmd_shift,
    input             cmd_mac,
    input             cmd_first,
    input             cmd_drain,
    input             cmd_load,
    input             cmd_cap,
    input             cmd_emit,             // not for the array: top-row sums are valid
    input      [1:0]  cmd_lane,             // weight wi sits in byte wi mod 4 ...
    input             cmd_pop,              // ... and is the last one used from its word

    // ---- kernel word reads from the image RAM ---------------------------------
    output            wt_req,
    output     [5:0]  wt_word,
    input             wt_gnt,
    input      [31:0] wt_dout,              // the cycle after the grant

    // ---- token for the top row of the array (stage S2) ----------------------
    output     [7:0]  tok_w,
    output reg        tok_shift,
    output reg        tok_mac,
    output reg        tok_first,
    output reg        tok_drain,
    output reg        tok_load,
    output reg        tok_cap,
    output reg        tok_emit
);

    // -------------------------------------------------------------------------
    // S0 -> S1 -> S2: the control bits (and lane/pop) travel two cycles
    // -------------------------------------------------------------------------
    reg        s1_shift, s1_mac, s1_first, s1_drain, s1_load, s1_cap, s1_emit, s1_pop;
    reg        s2_pop;
    reg [1:0]  s1_lane, s2_lane;

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            s1_shift  <= 1'b0;  s1_mac  <= 1'b0;  s1_first  <= 1'b0;  s1_drain <= 1'b0;
            s1_load   <= 1'b0;  s1_cap  <= 1'b0;  s1_emit   <= 1'b0;  s1_pop   <= 1'b0;
            tok_shift <= 1'b0;  tok_mac <= 1'b0;  tok_first <= 1'b0;  tok_drain <= 1'b0;
            tok_load  <= 1'b0;  tok_cap <= 1'b0;  tok_emit  <= 1'b0;  s2_pop    <= 1'b0;
        end else begin
            s1_shift  <= cmd_shift;   tok_shift <= s1_shift;
            s1_mac    <= cmd_mac;     tok_mac   <= s1_mac;
            s1_first  <= cmd_first;   tok_first <= s1_first;
            s1_drain  <= cmd_drain;   tok_drain <= s1_drain;
            s1_load   <= cmd_load;    tok_load  <= s1_load;
            s1_cap    <= cmd_cap;     tok_cap   <= s1_cap;
            s1_emit   <= cmd_emit;    tok_emit  <= s1_emit;
            s1_pop    <= cmd_pop;     s2_pop    <= s1_pop;
        end
    end

    always @(posedge clk) begin
        s1_lane <= cmd_lane;
        s2_lane <= s1_lane;
    end

    // -------------------------------------------------------------------------
    // The prefetch queue: head (in use) and next
    // -------------------------------------------------------------------------
    reg [31:0] head, next;
    reg [1:0]  count;                       // words in the queue (0..2)
    reg        in_flight;                   // a granted read arrives this cycle
    reg [5:0]  fetch;                       // next kernel word to read

    wire pop  = s2_pop;                     // the head's last weight leaves now
    // words in the queue after this cycle, without a new read: must be <= 1
    wire [1:0] after = count + {1'b0, in_flight} - {1'b0, pop};
    assign wt_req  = active && (after <= 2'd1);
    assign wt_word = fetch;

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            count     <= 2'd0;
            in_flight <= 1'b0;
            fetch     <= 6'd0;
        end else if (job_accept) begin
            count     <= 2'd0;
            in_flight <= 1'b0;
            fetch     <= 6'd0;
        end else begin
            count     <= after;
            in_flight <= wt_req && wt_gnt;
            if (wt_req && wt_gnt)
                fetch <= (fetch == kernel_words[5:0] - 6'd1) ? 6'd0 : fetch + 6'd1;
        end
    end

    always @(posedge clk) begin
        if (pop) begin
            head <= (count == 2'd2) ? next : wt_dout;       // count 1: the arriving word
            if (in_flight) next <= wt_dout;
        end else if (in_flight) begin
            if (count == 2'd0) head <= wt_dout;
            else               next <= wt_dout;
        end
    end

    assign tok_w = head[8*s2_lane +: 8];

endmodule
