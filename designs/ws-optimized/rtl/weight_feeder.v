`timescale 1ns/1ps
// =============================================================================
// weight_feeder.v  -  loads one 8x8 kernel chunk into the shadow weights
// =============================================================================
//
// CHUNKS
//   K <= 8 : one chunk (u0, v0) = (0, 0), zero-padded to 8 x 8.
//   K >  8 : four chunks, ci = 0..3:  u0 = 8*ci[1], v0 = 8*ci[0].
//   split mode (K <= 4): both halves of the snake (rows 0..3 and 4..7) get
//            the kernel: array row i holds kernel row i mod 4.
//   PE at snake position s = 8i + p needs W[u0+i][v0+p] (0 outside the kernel).
//
// THE KERNEL IN THE IMAGE RAM (written row-aligned by input_side.v; A4)
//   kernel row u, word j (weights 4j..4j+3):  bank u mod 2,
//   address 224 + (u/2)*4 + j.   So the 8 weights of chunk row i are exactly
//   2 words: j = v0/4 and v0/4 + 1.
//
// TOKENS
//   Word n = 0..15 of the chunk (i = n/2, j = v0/4 + n mod 2) gives 4 tokens,
//   one per cycle: the weight of lane l for snake position s = 4n + l. The
//   tokens leave in order s = 0, 1, ..., 63 (gaps do not matter) and each PE
//   keeps the first one that reaches it while its shadow register is free
//   (pe.v), so PE s keeps token s. No tag travels (ws-optimized B2).
//
// PIPELINE
//   Reads go through port 0 of the image RAM, which the input side also
//   writes while the image streams in. A row-tail write ('pend', which cannot
//   wait) has priority: the read waits for a free cycle of its bank. Any other
//   image word waits for the read instead (input_side.v).
//   Read in cycle t -> data in t+1 -> registered next to the macro at the end
//   of t+1 (image_ram.v) -> into the 2-word buffer at the end of t+2.
// =============================================================================
module weight_feeder (
    input             clk,
    input             rst_n,
    input      [4:0]  k,                    // K
    input             split,                // K <= 4: rows 4..7 repeat rows 0..3

    // ---- load command (one-cycle pulse) ----------------------------------------
    input             start,
    input      [1:0]  ci,                   // chunk index
    output            busy,                 // tokens still to come

    // ---- port 0 of the image RAM -------------------------------------------------
    input             wr_busy,              // the input side writes a row tail ...
    input             wr_busy_bank,         // ... into this bank (priority)
    output            rd_en,
    output            rd_bank,
    output     [7:0]  rd_addr,
    input      [31:0] dout,                 // registered: the read of 2 cycles ago

    // ---- weight token for the snake entry ----------------------------------
    output reg [7:0]  tok_w,
    output reg        tok_v
);

    reg  [3:0]  u0;                         // 0 or 8
    reg  [1:0]  v0w;                        // v0 / 4: 0 or 2
    reg  [4:0]  rd_n;                       // next word to read (16 = all read)
    reg  [1:0]  lane;
    reg  [1:0]  cnt;                        // words in the buffer
    reg  [31:0] b0, b1;                     // b0 = head
    reg         s1_v, s2_v;
    reg  [3:0]  s1_n, s2_n;

    // ---- read request --------------------------------------------------------
    wire [3:0] rd_u  = u0 + {1'b0, rd_n[3] & ~split, rd_n[2:1]};
    wire [1:0] rd_j  = v0w + {1'b0, rd_n[0]};
    wire       want  = !rd_n[4] && ({1'b0, cnt} + {2'd0, s1_v} + {2'd0, s2_v} < 3'd2);

    assign rd_bank = rd_u[0];
    assign rd_addr = 8'd224 + {3'd0, rd_u[3:1], rd_j};
    assign rd_en   = want && !(wr_busy && wr_busy_bank == rd_u[0]);

    // ---- the word read 2 cycles ago, weights outside the kernel set to 0 ----
    wire [3:0]  s2_u = u0 + {1'b0, s2_n[3] & ~split, s2_n[2:1]};
    wire [4:0]  s2_v0 = {v0w, 2'b00} + {2'd0, s2_n[0], 2'b00};   // column of lane 0
    reg  [31:0] masked;
    integer l;
    always @* begin
        for (l = 0; l < 4; l = l + 1)
            masked[8*l +: 8] = ({1'b0, s2_u} < k && s2_v0 + l < k) ? dout[8*l +: 8] : 8'd0;
    end

    wire push = s2_v;
    wire pop  = (cnt != 2'd0) && (lane == 2'd3);

    assign busy = !rd_n[4] || s1_v || s2_v || (cnt != 2'd0);

    always @(posedge clk or negedge rst_n) begin
        if (!rst_n) begin
            rd_n  <= 5'd16;
            lane  <= 2'd0;
            cnt   <= 2'd0;
            s1_v  <= 1'b0;
            s2_v  <= 1'b0;
            tok_v <= 1'b0;
        end else if (start) begin
            rd_n  <= 5'd0;
            lane  <= 2'd0;
            cnt   <= 2'd0;
            s1_v  <= 1'b0;
            s2_v  <= 1'b0;
            tok_v <= 1'b0;
        end else begin
            s1_v <= rd_en;
            s2_v <= s1_v;
            if (rd_en) rd_n <= rd_n + 5'd1;
            cnt <= cnt + {1'b0, push} - {1'b0, pop};
            tok_v <= (cnt != 2'd0);
            if (cnt != 2'd0)
                lane <= lane + 2'd1;
        end
    end

    always @(posedge clk) begin
        if (start) begin
            u0  <= {ci[1], 3'b000};
            v0w <= {ci[0], 1'b0};
        end
        s1_n <= rd_n[3:0];
        s2_n <= s1_n;

        // token out
        tok_w   <= b0[8*lane +: 8];

        // the 2-word buffer
        if (pop) begin
            b0 <= (cnt == 2'd2) ? b1 : masked;
            if (push && cnt == 2'd2) b1 <= masked;
        end else if (push) begin
            if (cnt == 2'd0) b0 <= masked;
            else             b1 <= masked;
        end
    end

endmodule
