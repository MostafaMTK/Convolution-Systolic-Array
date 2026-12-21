window.CODE = [
 {
  "f": "pixel_feeder.v",
  "name": "Pixel feeder",
  "about": "One module, placed 8 times. Its job: receive “row, column”, fetch the right word from the image RAM, and hand over the right byte two cycles later.",
  "ch": [
   {
    "l": 37,
    "code": "    parameter ROW = 0                      // which array row this feeder serves\n) (",
    "h": "Which row am I?",
    "t": [
     "ROW is a <b>parameter</b>: a constant chosen when the block is built, not a signal. The top level places this module 8 times with ROW = 0 to 7. That is the only difference between the 8 feeders."
    ],
    "ex": "",
    "c": null
   },
   {
    "l": 43,
    "code": "input             cmd_shift,\ninput      [6:0]  cmd_row,              // r0 + u   (this feeder adds ROW)\ninput      [6:0]  cmd_col,              // c0 + idx\n\n// ---- the same command, one cycle later, for the next feeder -------------\noutput reg        next_shift,\noutput reg [6:0]  next_row,\noutput reg [6:0]  next_col,",
    "h": "The command comes in and goes on",
    "t": [
     "<code>cmd_shift</code> = 1 means “a pixel is needed”. <code>cmd_row</code> and <code>cmd_col</code> say which one. They have 7 bits, so they count to 127. That is more than 63 because a tile may reach past the image.",
     "<code>next_…</code> is the same command for the feeder below, one cycle later."
    ],
    "ex": "Cycle 76: feeder 0 sees row 0, column 0. Cycle 77: feeder 1 sees it. Cycle 80: feeder 4.",
    "c": 77
   },
   {
    "l": 68,
    "code": "wire [6:0] image_row = cmd_row + ROW;           // R = r0 + u + i\nwire [1:0] lane      = cmd_col[1:0];            // byte inside the word",
    "h": "Which row, which lane?",
    "t": [
     "The controller sends the same row number to all feeders. Each adds its own ROW, so 8 feeders ask for 8 neighbouring rows.",
     "<code>cmd_col[1:0]</code> takes the last 2 bits of the column. That is the column mod 4: the lane."
    ],
    "ex": "Cycle 80, feeder 4: cmd_row = 0, so image_row = 0 + 4 = 4. cmd_col = 0, so lane = 0.",
    "c": 80
   },
   {
    "l": 75,
    "code": "assign rd_en   = cmd_shift && (lane == 2'd0);   // a new word is needed\nassign rd_bank = image_row[0];\nassign rd_addr = {image_row[6:1], 4'b0000} + cmd_col[6:2];",
    "h": "S0: is a read needed, and where?",
    "t": [
     "<b>rd_en</b>: read only if a pixel is wanted and it is lane 0. Lanes 1 to 3 are in the word that was already fetched.",
     "<b>rd_bank</b>: the last bit of the row. Even rows give 0, odd rows give 1.",
     "<b>rd_addr</b>: <code>image_row[6:1]</code> is the row without its last bit, so row / 2. Putting four zeros behind it multiplies by 16. Then column / 4 is added. This is (R / 2) × 16 + C / 4.",
     "The result is cut to 9 bits. For rows above 63 the address simply starts again at a low row. That is harmless, because those pixels are never used."
    ],
    "ex": "Cycle 80, feeder 4: row 4 = 0000100. Bank = 0. Address = 000010 followed by 0000 = 32, plus 0 = 32.",
    "c": 80
   },
   {
    "l": 82,
    "code": "reg        s1_read;                             // a read was started in S0\nreg        s1_bank;\nreg [1:0]  s1_lane;\nreg [1:0]  s2_lane;\nreg [31:0] word_q;                              // the 4 pixels being fed",
    "h": "The memory of the feeder",
    "t": [
     "These are registers: they keep a value from one cycle to the next. <code>s1_…</code> remembers what was asked one cycle ago, <code>s2_lane</code> what was asked two cycles ago. <code>word_q</code> holds the 4 pixels being fed."
    ],
    "ex": "",
    "c": null
   },
   {
    "l": 88,
    "code": "always @(posedge clk or negedge rst_n) begin\n    if (!rst_n) begin\n        s1_read    <= 1'b0;\n        next_shift <= 1'b0;\n    end else begin\n        s1_read    <= rd_en;\n        next_shift <= cmd_shift;\n    end\nend",
    "h": "Registers that need a reset",
    "t": [
     "On every clock edge, <code>s1_read</code> remembers whether a read was started, and <code>next_shift</code> passes the shift bit on.",
     "Only these two are reset. They decide <i>whether</i> something happens, so they must be 0 after power-on. The row, column and data registers may hold anything until one of these bits is 1. Fewer resets means less wiring."
    ],
    "ex": "",
    "c": null
   },
   {
    "l": 100,
    "code": "next_row <= cmd_row;\nnext_col <= cmd_col;\n\n// S0 -> S1\ns1_bank  <= rd_bank;\ns1_lane  <= lane;\n\n// S1 -> S2: catch the SRAM word on the only edge where it is valid\nif (s1_read)\n    word_q <= s1_bank ? dout_bank1 : dout_bank0;\ns2_lane <= s1_lane;",
    "h": "S1 to S2: catch the word",
    "t": [
     "<code>s1_bank</code> and <code>s1_lane</code> keep the bank and lane for one cycle, because the answer comes one cycle after the question.",
     "<code>if (s1_read)</code>: only if a read was started last cycle is there a valid word on dout now. It is copied into <code>word_q</code>. The bank remembered in <code>s1_bank</code> chooses which of the two macros to listen to.",
     "In all other cycles <code>word_q</code> keeps its old value. That is what makes one read last for 4 pixels."
    ],
    "ex": "Cycle 76: rd_en = 1. Cycle 77: s1_read = 1 and dout carries C0 to C3. Cycle 78: they are in word_q.",
    "c": 77
   },
   {
    "l": 114,
    "code": "assign pixel = word_q[8*s2_lane +: 8];",
    "h": "S2: choose one byte",
    "t": [
     "<code>[8*s2_lane +: 8]</code> means “8 bits, starting at bit 8 × lane”. Lane 0 is bits 7 to 0, lane 1 is bits 15 to 8, lane 2 is bits 23 to 16, lane 3 is bits 31 to 24. In hardware this is a 4-to-1 selector."
    ],
    "ex": "Cycle 80, feeder 0: s2_lane = 2, so pixel = word_q[23:16] = R0 C2.",
    "c": 80
   }
  ]
 },
 {
  "f": "image_ram.v",
  "name": "Image RAM",
  "about": "Two SRAM macros and the selectors in front of their doors. It contains no counters and no decisions about time: it only connects each request to the port it needs.",
  "ch": [
   {
    "l": 28,
    "code": "input              wa_en,\ninput              wa_bank,\ninput      [8:0]   wa_addr,\ninput      [31:0]  wa_data,\ninput      [3:0]   wa_mask,\ninput              wb_en,\ninput              wb_bank,\ninput      [8:0]   wb_addr,\ninput      [31:0]  wb_data,\ninput      [3:0]   wb_mask,",
    "h": "Two write channels",
    "t": [
     "Channel A (<code>wa_…</code>) and channel B (<code>wb_…</code>) come from the input side. Each has enable, bank, a 9-bit address (512 words), 32 bits of data and 4 mask bits.",
     "B is only used for the tail of a row when N is not a multiple of 4. In our job it stays silent."
    ],
    "ex": "Cycle 17: wa_en = 1, wa_bank = 0, wa_addr = 16, wa_mask = 1111.",
    "c": 17
   },
   {
    "l": 40,
    "code": "input      [7:0]   rd_en,               // feeder f at bit f\ninput      [7:0]   rd_bank,\ninput      [8*9-1:0] rd_addr,           // feeder f at [9*f +: 9]",
    "h": "Eight read requests in one bundle",
    "t": [
     "Instead of 8 separate ports there are packed buses: bit f of <code>rd_en</code> belongs to feeder f, and <code>rd_addr[9*f +: 9]</code> are the 9 address bits of feeder f."
    ],
    "ex": "Cycle 80: rd_en = 00010001. Feeders 0 and 4 ask.",
    "c": 80
   },
   {
    "l": 45,
    "code": "output     [31:0]  p0_dout_bank0,       // -> feeders 0..3\noutput     [31:0]  p0_dout_bank1,\noutput     [31:0]  p1_dout_bank0,       // -> feeders 4..7\noutput     [31:0]  p1_dout_bank1",
    "h": "Four answers",
    "t": [
     "Every port of every bank has its own 32 output wires. Feeders 0 to 3 listen to port 0 and feeders 4 to 7 to port 1. Each feeder picks the bank itself."
    ],
    "ex": "",
    "c": null
   },
   {
    "l": 62,
    "code": "for (b = 0; b < 2; b = b + 1) begin\n    // defaults: port idle\n    p0_csb[b]  = 1'b1;   p0_web[b] = 1'b1;   p0_mask[4*b +: 4] = 4'b0000;\n    p0_addr[9*b +: 9] = 9'd0;   p0_din[32*b +: 32] = 32'd0;\n    p1_csb[b]  = 1'b1;   p1_addr[9*b +: 9] = 9'd0;",
    "h": "Start from “do nothing”",
    "t": [
     "This <code>always @*</code> block is pure logic, with no memory. The loop is not executed over time: it describes the same hardware twice, once per bank.",
     "First every pin gets its idle value. csb is <b>active low</b>, so 1 means “port not used”. web = 1 means “not writing”. The lines below overwrite these values if there is a request.",
     "Without such defaults the tool would build unwanted storage (latches)."
    ],
    "ex": "",
    "c": null
   },
   {
    "l": 69,
    "code": "if (wa_en && wa_bank == b) begin\n    p0_csb[b] = 1'b0;  p0_web[b] = 1'b0;\n    p0_addr[9*b +: 9] = wa_addr;  p0_din[32*b +: 32] = wa_data;  p0_mask[4*b +: 4] = wa_mask;\nend else if (wb_en && wb_bank == b) begin\n    p0_csb[b] = 1'b0;  p0_web[b] = 1'b0;\n    p0_addr[9*b +: 9] = wb_addr;  p0_din[32*b +: 32] = wb_data;  p0_mask[4*b +: 4] = wb_mask;\nend else begin",
    "h": "Port 0: a write goes first",
    "t": [
     "Does channel A want this bank? Then csb = 0 (use the port), web = 0 (write), and its address, data and mask are connected. Otherwise the same question for channel B.",
     "A and B never want the same bank in the same cycle, so the order between them does not matter."
    ],
    "ex": "Cycle 13: wa_bank = 1, so bank 1 gets csb = 0 and web = 0. Bank 0 stays idle.",
    "c": 13
   },
   {
    "l": 77,
    "code": "for (f = 0; f < 4; f = f + 1)\n    if (rd_en[f] && rd_bank[f] == b) begin\n        p0_csb[b]  = 1'b0;\n        p0_addr[9*b +: 9] = rd_addr[9*f +: 9];",
    "h": "Port 0: otherwise a read by feeders 0 to 3",
    "t": [
     "If feeder f asks for this bank, the port is switched on with its address. web keeps its default 1, so it is a read.",
     "There is no arbiter. If two of these feeders asked together, the later one in the loop would win and the other would get a wrong word. The timing guarantees that this never happens: these four feeders ask in four different cycles."
    ],
    "ex": "Cycle 80: feeder 0, bank 0, address 1.",
    "c": 80
   },
   {
    "l": 85,
    "code": "for (f = 4; f < 8; f = f + 1)\n    if (rd_en[f] && rd_bank[f] == b) begin\n        p1_csb[b]  = 1'b0;\n        p1_addr[9*b +: 9] = rd_addr[9*f +: 9];",
    "h": "Port 1: a read by feeders 4 to 7",
    "t": [
     "The same for the other door. Port 1 cannot write, so there is no web and no mask."
    ],
    "ex": "Cycle 80: feeder 4, bank 0, address 32. Both doors of bank 0 are in use, both doors of bank 1 are free.",
    "c": 80
   },
   {
    "l": 98,
    "code": "sky130_sram_2kbyte_1rw1r_32x512_8 u_bank0 (\n    .clk0  (clk),  .csb0 (p0_csb[0]), .web0 (p0_web[0]), .wmask0 (p0_mask[3:0]),\n    .addr0 (p0_addr[8:0]), .din0 (p0_din[31:0]), .dout0 (p0_dout_bank0),\n    .clk1  (clk),  .csb1 (p1_csb[0]), .addr1 (p1_addr[8:0]), .dout1 (p1_dout_bank0)\n);",
    "h": "The macro itself",
    "t": [
     "The name says it all: <b>2kbyte</b>; <b>1rw1r</b> = one read/write port and one read port; <b>32x512</b> = 32 bits wide, 512 words deep; <b>8</b> = the mask works in steps of 8 bits.",
     "Names ending in 0 belong to port 0, names ending in 1 to port 1. Both ports use the same clock here. Bank 1 is connected the same way, with the upper half of each bus."
    ],
    "ex": "",
    "c": null
   }
  ]
 },
 {
  "f": "weight_feeder.v",
  "name": "Weight feeder",
  "about": "The same three stages as a pixel feeder, but it also carries the control bits. A weight and its bits leave together: that is a token.",
  "ch": [
   {
    "l": 28,
    "code": "input             cmd_shift,\ninput             cmd_mac,\ninput             cmd_first,\ninput             cmd_last,\ninput      [7:0]  cmd_wi,               // weight index u*K + v (0..255)",
    "h": "The command",
    "t": [
     "<code>shift</code>: move the pixels. <code>mac</code>: multiply and add. <code>first</code>: start a new sum. <code>last</code>: the sum is complete. <code>cmd_wi</code> is the weight index, 0 to 255, enough for 16 × 16 weights."
    ],
    "ex": "Cycle 83: shift = 1, mac = 1, first = 1, wi = 0.",
    "c": 83
   },
   {
    "l": 54,
    "code": "wire [5:0] kword = cmd_wi[7:2];                  // wi / 4   (0..63)\n\nassign rd_en   = cmd_mac && (cmd_wi[1:0] == 2'd0);\nassign rd_bank = kword[0];\nassign rd_addr = 8'd128 + kword[5:1];            // kernel area: 128..159",
    "h": "S0: which kernel word?",
    "t": [
     "<code>cmd_wi[7:2]</code> is wi / 4: the kernel word. Its last bit is the bank, the other bits are the address.",
     "A read is needed only for a MAC (not for fill) and only for lane 0.",
     "<code>8'd128 + …</code> moves the address into the kernel area."
    ],
    "ex": "Cycle 96: wi = 4 = 00000100. kword = 1, so bank 1, address 128 + 0 = 128. Cycle 109: wi = 8, kword = 2, bank 0, address 129.",
    "c": 96
   },
   {
    "l": 75,
    "code": "s1_read   <= rd_en;\ns1_shift  <= cmd_shift;\ns1_mac    <= cmd_mac;\ns1_first  <= cmd_first;\ns1_last   <= cmd_last;\n// S1 -> S2\ntok_shift <= s1_shift;\ntok_mac   <= s1_mac;\ntok_first <= s1_first;\ntok_last  <= s1_last;",
    "h": "The bits wait for their weight",
    "t": [
     "Reading a weight takes 2 cycles. If the control bits went straight to the array they would arrive 2 cycles too early. So they walk through two registers: cmd to s1, s1 to tok.",
     "All these bits are reset, because a stray “mac” after power-on would do damage."
    ],
    "ex": "Cycle 83: cmd_mac = 1. Cycle 84: s1_mac = 1. Cycle 85: tok_mac = 1, together with W[0][0].",
    "c": 85
   },
   {
    "l": 89,
    "code": "s1_bank <= rd_bank;\ns1_lane <= cmd_wi[1:0];\ns2_lane <= s1_lane;\nif (s1_read)                                 // catch the kernel word\n    word_q <= s1_bank ? dout_bank1 : dout_bank0;",
    "h": "Catch the kernel word",
    "t": [
     "Exactly as in the pixel feeder. Note that <code>word_q</code> changes only after a read. With K = 3, weight 3 is fetched with word 0 but used much later. It simply waits here."
    ],
    "ex": "W[1][0] is caught at the end of cycle 84 and leaves in cycle 97.",
    "c": 97
   },
   {
    "l": 96,
    "code": "assign tok_w = word_q[8*s2_lane +: 8];",
    "h": "S2: the weight leaves",
    "t": [
     "One of the 4 bytes is chosen by the lane from two cycles ago. During fill, tok_w shows some old weight. Nobody uses it, because tok_mac is 0."
    ],
    "ex": "Cycle 86: s2_lane = 1, so tok_w = W[0][1].",
    "c": 86
   }
  ]
 },
 {
  "f": "out_ram.v",
  "name": "Output RAM",
  "about": "Built like the image RAM, with 1 KB macros. Port 0 only writes, port 1 only reads, and two readers share port 1.",
  "ch": [
   {
    "l": 25,
    "code": "input              wa_en,\ninput              wa_bank,\ninput      [7:0]   wa_addr,\ninput      [31:0]  wa_data,\ninput      [3:0]   wa_mask,\ninput              wb_en,\ninput              wb_bank,\ninput      [7:0]   wb_addr,\ninput      [31:0]  wb_data,\ninput      [3:0]   wb_mask,",
    "h": "Two write channels",
    "t": [
     "Addresses have 8 bits now, because a macro has 256 words. Channel A carries kernel words while loading and result words while computing. Channel B carries result words only."
    ],
    "ex": "Cycle 115: channel A writes word 0 into bank 0 and channel B writes word 1 into bank 1.",
    "c": 115
   },
   {
    "l": 37,
    "code": "input              wt_rd_en,            // weight feeder\ninput              wt_rd_bank,\ninput      [7:0]   wt_rd_addr,\ninput              os_rd_en,            // output side\ninput              os_rd_bank,\ninput      [7:0]   os_rd_addr,",
    "h": "Two readers",
    "t": [
     "<code>wt_…</code> is the weight feeder, <code>os_…</code> is the output side, which sends results to the host."
    ],
    "ex": "",
    "c": null
   },
   {
    "l": 64,
    "code": "if (wa_en && wa_bank == b) begin\n    p0_csb[b] = 1'b0;  p0_web[b] = 1'b0;\n    p0_addr[8*b +: 8] = wa_addr;  p0_din[32*b +: 32] = wa_data;\n    p0_mask[4*b +: 4] = wa_mask;\nend else if (wb_en && wb_bank == b) begin\n    p0_csb[b] = 1'b0;  p0_web[b] = 1'b0;\n    p0_addr[8*b +: 8] = wb_addr;  p0_din[32*b +: 32] = wb_data;\n    p0_mask[4*b +: 4] = wb_mask;",
    "h": "Port 0: the channel that wants this bank",
    "t": [
     "For each bank: does A want it? If not, does B? Output words w0 and w0 + 1 are neighbours, so one is even and one is odd. They always go to different banks, and no channel is ever ignored."
    ],
    "ex": "Cycle 117: A goes to bank 1, address 1, mask 1100. B goes to bank 0, address 2, mask 1111.",
    "c": 117
   },
   {
    "l": 75,
    "code": "if (wt_rd_en && wt_rd_bank == b) begin\n    p1_csb[b] = 1'b0;  p1_addr[8*b +: 8] = wt_rd_addr;\nend else if (os_rd_en && os_rd_bank == b) begin\n    p1_csb[b] = 1'b0;  p1_addr[8*b +: 8] = os_rd_addr;",
    "h": "Port 1: the weight goes first",
    "t": [
     "The order of <code>if</code> and <code>else if</code> is the priority. A weight cannot wait, because 64 PEs run in step with it. The output side can: being one cycle late only delays one word.",
     "The priority is per bank. If the two readers want different banks, both are served."
    ],
    "ex": "Cycle 191: both want bank 0. The weight read (address 128) wins. The output side does not even ask, see output_side.v below.",
    "c": 191
   },
   {
    "l": 84,
    "code": "wire [31:0] unused_dout0_bank0, unused_dout0_bank1;",
    "h": "An output nobody uses",
    "t": [
     "Port 0 could also read, but here it never does. Its data wires still need a name, so they get one that says so."
    ],
    "ex": "",
    "c": null
   }
  ]
 },
 {
  "f": "input_side.v",
  "name": "Who fills the RAMs: input side",
  "about": "Not one of the four parts, but these lines decide where the kernel and the image are stored.",
  "ch": [
   {
    "l": 102,
    "code": "assign k_wr_en   = take_k;\nassign k_wr_bank = k_count[0];\nassign k_wr_addr = 8'd128 + k_count[6:1];\nassign k_wr_data = in_data;",
    "h": "Kernel words",
    "t": [
     "<code>k_count</code> counts the kernel words that have arrived. Its last bit is the bank, the rest is the address inside the kernel area. The data goes in unchanged."
    ],
    "ex": "Cycles 5, 6, 7: k_count = 0, 1, 2 gives bank 0 @128, bank 1 @128, bank 0 @129.",
    "c": 6
   },
   {
    "l": 123,
    "code": "wire [55:0] combined = ({24'd0, in_data} << (8 * held)) | {32'd0, hold};\n\n// where row R, word col/4 lives\nwire [8:0]  word_addr = {row[6:1], 4'b0000} + col[6:2];\n\n// write A: the first (full or final partial) word of row R\nassign ia_en   = take_i && !finished;\nassign ia_bank = row[0];\nassign ia_addr = word_addr;\nassign ia_data = combined[31:0];",
    "h": "Image words",
    "t": [
     "<code>word_addr</code> is the same formula as in the pixel feeder: (R / 2) × 16 + C / 4. Writer and reader must agree on it.",
     "<code>combined</code> puts the new word behind the bytes still waiting in <code>hold</code>. It matters only if N is not a multiple of 4. With N = 16 nothing ever waits, so combined is simply the incoming word."
    ],
    "ex": "Cycle 17: row = 2, col = 0. Address = 1 followed by 0000 = 16, bank 0.",
    "c": 17
   }
  ]
 },
 {
  "f": "output_writer.v",
  "name": "Who fills the RAMs: output writer",
  "about": "Eight finished pixels arrive at once. These lines find their place.",
  "ch": [
   {
    "l": 94,
    "code": "wire [11:0] q      = r * wout + tile_c0;            // linear index of pixel j = 0\nwire [1:0]  first_byte = q[1:0];\nwire [9:0]  w0     = q[11:2];                       // first word touched\n\nwire [95:0] placed      = {32'd0, row_pixels} << (8 * first_byte);\nwire [11:0] placed_mask = {4'd0,  col_ok}     << first_byte;\n\nwire [9:0]  w1 = w0 + 10'd1;\nwire [9:0]  w2 = w0 + 10'd2;",
    "h": "From row and column to word and lane",
    "t": [
     "<code>q</code> is the position of the first of the 8 pixels in the output stream. q mod 4 is its lane, q / 4 its word.",
     "<code>placed</code> shifts the 8 pixels to that lane inside a space of 3 words (96 bits). <code>placed_mask</code> is shifted in the same way and marks the real bytes. Pixels outside the output have mask 0."
    ],
    "ex": "Cycle 117: r = 1, so q = 14, lane 2, w0 = 3. The mask 11111111 shifted by 2 is 0011 1111 1100: word 5 gets 0011, word 4 gets 1111, word 3 gets 1100.",
    "c": 117
   },
   {
    "l": 114,
    "code": "assign wa_en   = row_valid ? (placed_mask[3:0] != 4'd0) : pend_en;\nassign wa_bank = row_valid ? w0[0]         : pend_word[0];\nassign wa_addr = row_valid ? {1'b0, w0[7:1]} : {1'b0, pend_word[7:1]};\nassign wa_data = row_valid ? placed[31:0]  : pend_data;\nassign wa_mask = row_valid ? placed_mask[3:0] : pend_mask;\n\n// channel B: word w0+1 in cycle A (always the other bank)\nassign wb_en   = row_valid && (placed_mask[7:4] != 4'd0);\nassign wb_bank = w1[0];\nassign wb_addr = {1'b0, w1[7:1]};\nassign wb_data = placed[63:32];\nassign wb_mask = placed_mask[7:4];",
    "h": "Three words over two channels",
    "t": [
     "When a row arrives, A takes w0 and B takes w0 + 1. If there is a third word, it waits in the <code>pend_…</code> registers and A writes it in the next cycle.",
     "The address is <code>{1'b0, w0[7:1]}</code>: the leading 0 keeps results in addresses 0 to 127, away from the kernel. Using only 8 bits of the word number makes the ring."
    ],
    "ex": "Cycle 118: row_valid = 0 and pend_en = 1, so A writes word 5.",
    "c": 118
   }
  ]
 },
 {
  "f": "output_side.v",
  "name": "The other reader: output side",
  "about": "It shares port 1 with the weight feeder, so it has to be polite.",
  "ch": [
   {
    "l": 66,
    "code": "wire       reg_free    = !out_valid || transfer;     // free by the end of this cycle\nwire       port_taken  = weight_rd_en && (weight_rd_bank == next_word[0]);\n\n// start a read when: there is a complete word, nothing in flight,\n// the output register will be free, and the weight feeder leaves the bank\nassign rd_en   = active && (next_word < words_ready) && !in_flight\n                 && reg_free && !port_taken;",
    "h": "Ask only when it is safe",
    "t": [
     "<code>port_taken</code> looks at the request of the weight feeder in this same cycle. If it uses the bank we need, we do not ask.",
     "A read starts only if a finished word exists, no other read is on its way, and the output register will be free."
    ],
    "ex": "Cycle 191: next_word = 12 is in bank 0, and the weight feeder reads bank 0. port_taken = 1, so no read. Cycle 192: the read of word 12 starts.",
    "c": 191
   }
  ]
 },
 {
  "f": "conv_accel.v",
  "name": "How it is all connected",
  "about": "The top level. It contains only wires, plus one selector.",
  "ch": [
   {
    "l": 124,
    "code": "assign chain_shift[0] = cmd_shift;\nassign chain_row[6:0] = cmd_row;\nassign chain_col[6:0] = cmd_col;",
    "h": "The start of the chain",
    "t": [
     "The chain has 9 places. Place 0 is the command from the controller. Feeder f reads place f and writes place f + 1."
    ],
    "ex": "",
    "c": null
   },
   {
    "l": 130,
    "code": "    for (f = 0; f < 8; f = f + 1) begin : feeder\n        pixel_feeder #(.ROW(f)) u_feeder (\n            .clk (clk), .rst_n (rst_n),\n            .cmd_shift  (chain_shift[f]),\n            .cmd_row    (chain_row[7*f +: 7]),\n            .cmd_col    (chain_col[7*f +: 7]),\n            .next_shift (chain_shift[f+1]),\n            .next_row   (chain_row[7*(f+1) +: 7]),\n            .next_col   (chain_col[7*(f+1) +: 7]),\n            .rd_en (px_rd_en[f]), .rd_bank (px_rd_bank[f]),\n            .rd_addr (px_rd_addr[9*f +: 9]),\n            // feeders 0..3 read through port 0, feeders 4..7 through port 1\n            .dout_bank0 ((f < 4) ? img_p0_bank0 : img_p1_bank0),\n            .dout_bank1 ((f < 4) ? img_p0_bank1 : img_p1_bank1),\n            .pixel (feeder_px[8*f +: 8])\n        );\n    end\nendgenerate",
    "h": "Eight feeders from one description",
    "t": [
     "<code>generate for</code> places the module 8 times, with ROW = f.",
     "The two <code>(f < 4) ? … : …</code> lines decide which port a feeder listens to. This must match image_ram.v, where feeders 0 to 3 are connected to port 0. Since f is a constant, no hardware is needed: it is just a choice of wires."
    ],
    "ex": "Cycle 81: feeder 4 listens to port 1 of bank 0 and gets R4 C0 to C3.",
    "c": 81
   },
   {
    "l": 237,
    "code": ".wa_en   (k_wr_en ? 1'b1      : wa_en),\n.wa_bank (k_wr_en ? k_wr_bank : wa_bank),\n.wa_addr (k_wr_en ? k_wr_addr : wa_addr),\n.wa_data (k_wr_en ? k_wr_data : wa_data),\n.wa_mask (k_wr_en ? 4'b1111   : wa_mask),",
    "h": "Channel A has two users",
    "t": [
     "While loading, k_wr_en is 1 and channel A carries a kernel word with mask 1111. While computing, it carries result words. The job never does both at once, so one selector is enough."
    ],
    "ex": "Cycle 5: kernel word. Cycle 115: result word.",
    "c": 5
   }
  ]
 }
];
