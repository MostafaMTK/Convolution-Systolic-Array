window.CODE2 = {
 "pipe": [
  {
   "f": "controller.v",
   "name": "Controller: three stages",
   "about": "The base has one state machine for one job. Here LOAD, COMPUTE and OUTPUT each have their own state, so three jobs can be in flight.",
   "ch": [
    {
     "l": 108,
     "code": "localparam F_IDLE = 2'd0, F_KERNEL = 2'd1, F_IMAGE = 2'd2, F_WAIT = 2'd3;\nlocalparam C_IDLE = 2'd0, C_RUN    = 2'd1, C_FLUSH = 2'd2;",
     "h": "Two state machines instead of one",
     "t": [
      "<b>fstate</b> belongs to LOAD: idle, kernel, image, then wait until COMPUTE takes the job. <b>cstate</b> belongs to COMPUTE: idle, run, then flush.",
      "The base has a single sequence IDLE, LOAD_KERNEL, LOAD_IMAGE, COMPUTE, FINISH, DONE."
     ],
     "ex": "",
     "ev": "accept"
    },
    {
     "l": 120,
     "code": "wire take = (fstate == F_WAIT) && (cstate == C_IDLE) && (o_count != 2'd2);",
     "h": "take: the hand-over from LOAD to COMPUTE",
     "t": [
      "A loaded job moves on only when COMPUTE is idle and the output queue holds fewer than 2 jobs. In that cycle LOAD becomes free and can accept the next job."
     ],
     "ex": "",
     "ev": "take"
    },
    {
     "l": 146,
     "code": "l_slot <= ~l_slot;          // jobs alternate between the two slots",
     "h": "Jobs alternate kernel slots",
     "t": [
      "Every accepted job flips the slot bit, so job n and job n + 1 never share a kernel slot. While job n computes from slot 0, job n + 1 is written into slot 1."
     ],
     "ex": "",
     "ev": "kSlot1"
    },
    {
     "l": 210,
     "code": "wire [12:0] band_end_px = ((r0 + 7'd8) * c_wout > c_out_pixels) ? c_out_pixels\n                                                                : (r0 + 7'd8) * c_wout;\nwire [15:0] band_end_w  = c_base + {5'd0, band_end_px[12:2]} + {15'd0, band_end_px[1:0] != 2'd0};\nwire [15:0] ahead       = band_end_w - sent_abs;           // words the ring must hold\nwire        room_ok     = (ahead <= 16'd256);",
     "h": "Room in the ring, counted in absolute words",
     "t": [
      "<b>band_end_w</b> is the absolute number of the word after the band: the job's first word (c_base) plus the band's pixels / 4. The band may start only if at most 256 words would then be unsent.",
      "The base checks the same thing in pixels of one job: end of band ≤ pixels sent + 1024. Absolute words make the check work across jobs."
     ],
     "ex": "",
     "ev": "bandStart"
    },
    {
     "l": 217,
     "code": "wire issue      = (cstate == C_RUN) && !seq_done &&\n                  (!band_start || (room_ok && phase == 2'd0));",
     "h": "When a command is issued",
     "t": [
      "As in the base: a band starts only with room in the ring and on phase 0, so every feeder keeps its 4-cycle rhythm."
     ],
     "ex": "",
     "ev": "bandStart"
    },
    {
     "l": 279,
     "code": "if (issue && band_start)\n    rel_wait <= 5'd16;\nelse if (rel_wait != 5'd0) begin\n    rel_wait <= rel_wait - 5'd1;\n    if (rel_wait == 5'd1)\n        img_rel_row <= rel_pending;",
     "h": "Releasing image rows",
     "t": [
      "At the start of a band with top row r0, rows below r0 are no longer needed by this job. 16 cycles later (when the previous band's last reads have left the feeders) img_rel_row becomes r0. The next job's image may then overwrite those rows."
     ],
     "ex": "",
     "ev": "iWaitsRow"
    },
    {
     "l": 287,
     "code": "C_FLUSH: begin\n    flush <= flush + 5'd1;\n    if (flush == 5'd15)",
     "h": "FLUSH: 16 cycles after the last command",
     "t": [
      "The last commands still travel through the feeders and the array. COMPUTE waits 16 cycles before it is idle, so the next job's reads cannot overtake them."
     ],
     "ex": "",
     "ev": "flush"
    },
    {
     "l": 318,
     "code": "tile_base         <= c_base;\ntile_scale        <= c_scale;\ntile_shift        <= c_shift;",
     "h": "Each tile carries its own job numbers",
     "t": [
      "When the last MAC of a tile is issued, the controller copies that job's Wout, word count, first word and M, s. The writer and rescalers use these, so they stay right even when the next job has already started."
     ],
     "ex": "",
     "ev": "take"
    }
   ]
  },
  {
   "f": "input_side.v",
   "name": "Input side: writes that step aside",
   "about": "The base loads while nothing else uses the RAMs. Here loading overlaps computing, so every write first checks that its port is free.",
   "ch": [
    {
     "l": 107,
     "code": "wire   k_busy   = k_count[0] ? k_bank1_busy : k_bank0_busy;",
     "h": "Kernel writes wait for the output writer",
     "t": [
      "Kernel word k goes to port 0 of output-RAM bank k mod 2. If the output writer uses that port in this cycle, the kernel word waits."
     ],
     "ex": "",
     "ev": "kWord"
    },
    {
     "l": 113,
     "code": "wire   row_free   = img_free_all || (row < img_rel_row);\nwire   bank_busy  = row[0]    ? img_bank1_busy : img_bank0_busy;\nwire   pend_busy  = pend_bank ? img_bank1_busy : img_bank0_busy;\nwire   pend_write = pend_en && !pend_busy;           // the tail is written now",
     "h": "Image writes wait for released rows and free ports",
     "t": [
      "<b>row_free</b>: row R may be written if COMPUTE is idle or R is below the released row. <b>bank_busy</b>: feeders 0 to 3 read port 0 of that bank now. The tail (channel B) waits in the same way."
     ],
     "ex": "",
     "ev": "iWaitsBank"
    },
    {
     "l": 129,
     "code": "assign k_wr_addr = 8'd128 + {2'b00, slot, 5'd0} + k_count[6:1];   // slot 0: 128.., slot 1: 160..",
     "h": "The kernel slot address",
     "t": [
      "Slot 0 starts at 128, slot 1 at 160: {slot, 5'd0} is slot × 32. Kernel word k then goes to address 128 + 32 × slot + k / 2."
     ],
     "ex": "",
     "ev": "kSlot1"
    }
   ]
  },
  {
   "f": "image_ram.v",
   "name": "Image RAM: telling the input side about busy ports",
   "about": "The layout is the same as in the base. One output is new.",
   "ch": [
    {
     "l": 101,
     "code": "reg [1:0] busy;\nalways @* begin\n    busy = 2'b00;\n    for (f = 0; f < 4; f = f + 1)\n        if (rd_en[f]) busy[rd_bank[f]] = 1'b1;\nend\nassign p0_read_busy = busy;",
     "h": "p0_read_busy",
     "t": [
      "Bit b is 1 when one of feeders 0 to 3 reads bank b in this cycle. The input side uses it to stay off port 0 of that bank."
     ],
     "ex": "",
     "ev": "iWaitsBank"
    }
   ]
  },
  {
   "f": "weight_feeder.v",
   "name": "Weight feeder: one line changes",
   "about": "The rest is the base weight feeder.",
   "ch": [
    {
     "l": 55,
     "code": "wire [5:0] kword = cmd_wi[7:2];                  // wi / 4   (0..63)\n\nassign rd_en   = cmd_mac && (cmd_wi[1:0] == 2'd0);\nassign rd_bank = kword[0];\nassign rd_addr = 8'd128 + {2'b00, slot, 5'd0} + kword[5:1];  // slot 0: 128..159, slot 1: 160..191",
     "h": "Read from the computing job's slot",
     "t": [
      "The address adds slot × 32, where slot is the kernel slot of the job that computes now."
     ],
     "ex": "",
     "ev": "wtSlot1"
    }
   ]
  },
  {
   "f": "out_ram.v",
   "name": "Output RAM: a third writer",
   "about": "Kernel words of the next job arrive while results are written.",
   "ch": [
    {
     "l": 68,
     "code": "if (wa_en && wa_bank == b) begin\n    p0_csb[b] = 1'b0;  p0_web[b] = 1'b0;\n    p0_addr[8*b +: 8] = wa_addr;  p0_din[32*b +: 32] = wa_data;\n    p0_mask[4*b +: 4] = wa_mask;\nend else if (wb_en && wb_bank == b) begin\n    p0_csb[b] = 1'b0;  p0_web[b] = 1'b0;\n    p0_addr[8*b +: 8] = wb_addr;  p0_din[32*b +: 32] = wb_data;\n    p0_mask[4*b +: 4] = wb_mask;\nend else if (kc_en && kc_bank == b) begin\n    p0_csb[b] = 1'b0;  p0_web[b] = 1'b0;\n    p0_addr[8*b +: 8] = kc_addr;  p0_din[32*b +: 32] = kc_data;\n    p0_mask[4*b +: 4] = 4'b1111;",
     "h": "Port 0: writer first, kernel last",
     "t": [
      "The output writer's channels A and B come first. The kernel channel kc uses port 0 of a bank only when neither writer channel needs it. The input side already checked that, so kc never really loses."
     ],
     "ex": "",
     "ev": "kWord"
    },
    {
     "l": 83,
     "code": "if (wt_rd_en && wt_rd_bank == b) begin\n    p1_csb[b] = 1'b0;  p1_addr[8*b +: 8] = wt_rd_addr;\nend else if (os_rd_en && os_rd_bank == b) begin\n    p1_csb[b] = 1'b0;  p1_addr[8*b +: 8] = os_rd_addr;",
     "h": "Port 1: weights first",
     "t": [
      "Exactly as in the base: the weight read wins, the output side waits a cycle."
     ],
     "ex": "",
     "ev": "osYields"
    }
   ]
  },
  {
   "f": "output_writer.v",
   "name": "Output writer: absolute word numbers",
   "about": "The same 3-word placement as the base, with the job's first word added.",
   "ch": [
    {
     "l": 96,
     "code": "wire [11:0] q          = r * wout + tile_c0;        // linear index of pixel j = 0\nwire [1:0]  first_byte = q[1:0];\nwire [15:0] w0         = base + {6'd0, q[11:2]};    // first word touched (absolute)",
     "h": "Word number = job base + q / 4",
     "t": [
      "q is the linear index inside the job, as in the base. w0 adds the job's first absolute word, so job 2 continues where job 1 ended."
     ],
     "ex": "",
     "ev": "tileRow"
    },
    {
     "l": 117,
     "code": "assign wa_bank = row_valid ? w0[0]            : pend_word[0];\nassign wa_addr = row_valid ? {1'b0, w0[7:1]}  : {1'b0, pend_word[7:1]};",
     "h": "Ring place from the absolute number",
     "t": [
      "Bank = last bit of the word number, address = the next 7 bits. Dropping the upper bits is what makes the ring."
     ],
     "ex": "",
     "ev": "tileRow"
    }
   ]
  },
  {
   "f": "output_side.v",
   "name": "Output side: a queue of jobs",
   "about": "It reads the ring in order of absolute word numbers and knows where each job ends.",
   "ch": [
    {
     "l": 73,
     "code": "wire       port_taken = weight_rd_en && (weight_rd_bank == next_word[0]);",
     "h": "Yield to the weight read",
     "t": [
      "If the weight feeder reads the bank of the next word in this cycle, the output side does not read."
     ],
     "ex": "",
     "ev": "osYields"
    },
    {
     "l": 85,
     "code": "assign rd_en   = have && !in_flight && reg_free && !port_taken;\nassign rd_bank = next_word[0];                       // ring: 256 words,\nassign rd_addr = {1'b0, next_word[7:1]};             //   word w at bank w[0], addr w[7:1]",
     "h": "One read in flight",
     "t": [
      "As in the base: one read at a time, so at most one word every 2 cycles. The ring place comes from the low 8 bits of the absolute word number."
     ],
     "ex": "",
     "ev": "osRead"
    },
    {
     "l": 95,
     "code": "wire job_end = transfer && (sent_abs + 16'd1 == e0_end);   // entry 0's last word goes",
     "h": "A done pulse per job",
     "t": [
      "When the last word of the oldest queued job is taken, done goes to 1 for one cycle and that job leaves the queue."
     ],
     "ex": "",
     "ev": "sent"
    }
   ]
  }
 ],
 "bopt": [
  {
   "f": "pe.v",
   "name": "PE: shadow register and drain",
   "about": "The multiply-add is the same. Two things are new: a shadow pixel and sums that leave through acc.",
   "ch": [
    {
     "l": 95,
     "code": "reg  [7:0]  s_q;                                    // shadow pixel: next kernel row",
     "h": "The shadow pixel",
     "t": [
      "s_q holds the pixel this PE needs first in the next kernel row: the pixel of the PE below, captured in advance."
     ],
     "ex": "",
     "ev": "shadowLoad"
    },
    {
     "l": 127,
     "code": "if (load_in)                                // incoming token says \"load\":\n    x_q <= s_q;                             //   -> next kernel row's window\nelse if (shift_in)                          // incoming token says \"shift\"\n    x_q <= x_in;                            //   -> take the right neighbour's pixel",
     "h": "load or shift",
     "t": [
      "On load, x takes the shadow: the next kernel row starts with the right pixels at once. Otherwise a shift takes the right neighbour's pixel, as in the base.",
      "In the base, every kernel row needs 7 fill commands to bring pixels in again."
     ],
     "ex": "",
     "ev": "shadowLoad"
    },
    {
     "l": 132,
     "code": "if (cap_q)                                  // token in this PE says \"capture\":\n    s_q <= x_dn;                            //   the PE below shows its window now",
     "h": "cap: copy from the PE below",
     "t": [
      "The PE below holds the right pixel at this moment (one row lower is one kernel row further). cap copies it into the shadow."
     ],
     "ex": "",
     "ev": "shadowLoad"
    },
    {
     "l": 135,
     "code": "if (mac_q)                                  // token in this PE says \"MAC\"\n    acc_q <= acc_next;\nelse if (drain_q)                           // ... or \"drain\": results move up\n    acc_q <= acc_dn;",
     "h": "MAC, or drain",
     "t": [
      "After the last MAC, drain tokens follow. On drain, acc takes the sum of the PE below. So finished sums move up through acc itself.",
      "The base has a separate res register and res_valid chain for this."
     ],
     "ex": "",
     "ev": "tileRow"
    }
   ]
  },
  {
   "f": "image_ram.v",
   "name": "Image RAM: ring, kernel copies and a weight arbiter",
   "about": "Two 1 KB macros. Addresses 0 to 191 hold 12 row slots per bank, 192 to 255 a copy of the kernel in each bank.",
   "ch": [
    {
     "l": 93,
     "code": "for (b = 0; b < 2; b = b + 1) begin\n    p0_rd[b] = bt_rd0_en && (bt_rd_bank == b);\n    p1_rd[b] = bt_rd1_en && (bt_rd_bank == b);\n    for (f = 0; f < 4; f = f + 1)\n        if (rd_en[f] && rd_bank[f] == b) p0_rd[b] = 1'b1;\n    for (f = 4; f < 8; f = f + 1)\n        if (rd_en[f] && rd_bank[f] == b) p1_rd[b] = 1'b1;\nend",
     "h": "Which ports do the feeders use?",
     "t": [
      "p0_rd[b] and p1_rd[b] say whether a pixel or bottom feeder reads port 0 or port 1 of bank b in this cycle. Feeders 0 to 3 use port 0, feeders 4 to 7 port 1, as in the base."
     ],
     "ex": "",
     "ev": "fRead"
    },
    {
     "l": 106,
     "code": "wt_gnt = wt_req;  wt_bank = 1'b0;  wt_port = 1'b1;\nif      (!p1_rd[0]) begin wt_bank = 1'b0; wt_port = 1'b1; end\nelse if (!p1_rd[1]) begin wt_bank = 1'b1; wt_port = 1'b1; end\nelse if (!p0_rd[0]) begin wt_bank = 1'b0; wt_port = 1'b0; end\nelse if (!p0_rd[1]) begin wt_bank = 1'b1; wt_port = 1'b0; end\nelse                      wt_gnt  = 1'b0;",
     "h": "The weight read takes the first free port",
     "t": [
      "Order: bank 0 port 1, bank 1 port 1, bank 0 port 0, bank 1 port 0. Because both banks hold the kernel, any free port will do. Only if all four are busy is the read refused."
     ],
     "ex": "",
     "ev": "wtRead"
    },
    {
     "l": 122,
     "code": "wire [7:0] wt_addr = {2'b11, wt_word};  // kernel area: 192 + word",
     "h": "Kernel address 192 + k",
     "t": [
      "{2'b11, word} puts 11 in front of the 6-bit word number: 192 + k."
     ],
     "ex": "",
     "ev": "wtRead"
    },
    {
     "l": 144,
     "code": "if (!p0_rd[b]) begin\n    if (wt_gnt && !wt_port && wt_bank == b) begin\n        p0_csb[b] = 1'b0;\n        p0_addr[8*b +: 8] = wt_addr;\n    end else if (kw_en) begin\n        p0_csb[b] = 1'b0;  p0_web[b] = 1'b0;\n        p0_addr[8*b +: 8] = {2'b11, kw_word};\n        p0_din[32*b +: 32] = kw_data;  p0_mask[4*b +: 4] = 4'b1111;\n    end else if (wa_en && wa_bank == b) begin\n        p0_csb[b] = 1'b0;  p0_web[b] = 1'b0;\n        p0_addr[8*b +: 8] = wa_addr;  p0_din[32*b +: 32] = wa_data;  p0_mask[4*b +: 4] = wa_mask;\n    end else if (wb_en && wb_bank == b) begin",
     "h": "Port 0 after the reads: weight, then kernel, then image writes",
     "t": [
      "Writes use port 0 only when no feeder and no weight read needs it. The input side already waited for such a cycle (p0_busy)."
     ],
     "ex": "",
     "ev": "iWaitsBank"
    }
   ]
  },
  {
   "f": "pixel_feeder.v",
   "name": "Pixel feeder: ring slots",
   "about": "The same three stages as the base. The address uses the ring slot instead of the row.",
   "ch": [
    {
     "l": 74,
     "code": "wire [5:0] slot_sum  = {1'b0, cmd_slot} + ROW;\nwire [4:0] slot      = (slot_sum >= 6'd24) ? slot_sum[4:0] - 5'd24 : slot_sum[4:0];",
     "h": "Slot of row r0 + u + ROW",
     "t": [
      "The controller sends the slot of row r0 + u. Each feeder adds its ROW and wraps at 24."
     ],
     "ex": "",
     "ev": "fRead"
    },
    {
     "l": 82,
     "code": "assign rd_en   = cmd_shift && (lane == 2'd0);   // a new word is needed\nassign rd_bank = slot[0];                       // = R mod 2 (24 is even)\nassign rd_addr = {slot[4:1], cmd_col[5:2]};",
     "h": "Bank and address",
     "t": [
      "Bank = last bit of the slot (24 is even, so it is also R mod 2). Address = slot / 2 × 16 + C / 4."
     ],
     "ex": "",
     "ev": "fRead"
    }
   ]
  },
  {
   "f": "bottom_feeder.v",
   "name": "Bottom feeder",
   "about": "Array row 7 has no PE below it. This 9th feeder shows it the 8 pixels of image row r0 + u + 8, so its shadows can be filled.",
   "ch": [
    {
     "l": 55,
     "code": "wire [5:0] slot_sum  = {1'b0, cmd_slot} + 6'd8;\nwire [4:0] slot      = (slot_sum >= 6'd24) ? slot_sum[4:0] - 5'd24 : slot_sum[4:0];\nwire [6:0] c7        = cmd_bot ? cmd_col : cmd_col - 7'd1;   // c0 + 7 in both cases\nwire [3:0] word0     = {c7[6:3], 1'b0};         // c0 / 4      (c0 = multiple of 8)",
     "h": "Which row and which two words",
     "t": [
      "Row r0 + u + 8, slot wrapped at 24. Columns c0 to c0 + 7 are two aligned words, because c0 is a multiple of 8."
     ],
     "ex": "",
     "ev": "btRead"
    },
    {
     "l": 61,
     "code": "assign rd0_en   = cmd_bot && !small_k;                       // word 1, K >= 5\nassign rd1_en   = cmd_bot || (cmd_cap && small_k);           // word 0 (then word 1)\nassign rd0_addr = {slot[4:1], word0[3:1], 1'b1};          // word 1\nassign rd1_addr = {slot[4:1], word0[3:1], !cmd_bot};      // word 0 (word 1 on cap)",
     "h": "Two words: one cycle or two",
     "t": [
      "For K ≥ 5 it reads both words in one cycle, on port 1 and port 0. For K ≤ 4 the kernel rows are so short that port 0 is needed by others, so it reads word 1 one cycle later, again on port 1."
     ],
     "ex": "",
     "ev": "btRead"
    }
   ]
  },
  {
   "f": "weight_feeder.v",
   "name": "Weight feeder: a prefetch queue",
   "about": "The base reads exactly when weight wi mod 4 = 0 is needed. Here two words are kept ready.",
   "ch": [
    {
     "l": 100,
     "code": "wire [1:0] after = count + {1'b0, in_flight} - {1'b0, pop};\nassign wt_req  = active && (after <= 2'd1);",
     "h": "Ask whenever there is room",
     "t": [
      "after = words in the queue after this cycle. If at most 1, ask for the next kernel word."
     ],
     "ex": "",
     "ev": "wtRead"
    },
    {
     "l": 117,
     "code": "fetch <= (fetch == kernel_words[5:0] - 6'd1) ? 6'd0 : fetch + 6'd1;",
     "h": "Fetch the kernel round and round",
     "t": [
      "After the last kernel word comes word 0 again: the next tile needs the whole kernel again."
     ],
     "ex": "",
     "ev": "wtRead"
    },
    {
     "l": 122,
     "code": "if (pop) begin\n    head <= (count == 2'd2) ? next : wt_dout;       // count 1: the arriving word\n    if (in_flight) next <= wt_dout;\nend else if (in_flight) begin\n    if (count == 2'd0) head <= wt_dout;\n    else               next <= wt_dout;",
     "h": "head and next",
     "t": [
      "pop: the head gave its last weight. Then next (or the word that just arrived) becomes the head."
     ],
     "ex": "",
     "ev": "headFromSram"
    }
   ]
  },
  {
   "f": "out_ram.v",
   "name": "Output RAM: one macro",
   "about": "Port 0 writes, port 1 reads. No second bank, no kernel.",
   "ch": [
    {
     "l": 39,
     "code": "sky130_sram_1kbyte_1rw1r_32x256_8 u_bank0 (\n    .clk0  (clk),  .csb0 (!wr_en), .web0 (!wr_en), .wmask0 (wr_mask),\n    .addr0 (wr_addr), .din0 (wr_data), .dout0 (unused_dout0),\n    .clk1  (clk),  .csb1 (!rd_en), .addr1 (rd_addr), .dout1 (dout)",
     "h": "Writer on port 0, output side on port 1",
     "t": [
      "Each port has exactly one user, so no priority is needed."
     ],
     "ex": "",
     "ev": "osRead"
    }
   ]
  },
  {
   "f": "output_writer.v",
   "name": "Output writer: row slots",
   "about": "Each output row has its own slot of 16 words, so a tile row is always two aligned words.",
   "ch": [
    {
     "l": 63,
     "code": "wire [7:0]  addr_a = {r[3:0], tile_c0[5:2]};       // c0/4 is even: word B = addr_a + 1",
     "h": "Address = (r mod 16) × 16 + c0 / 4",
     "t": [
      "r[3:0] is r mod 16. c0 is a multiple of 8, so c0 / 4 is even and word B is simply addr_a + 1."
     ],
     "ex": "",
     "ev": "tileRow"
    },
    {
     "l": 73,
     "code": "assign wr_en   = row_valid ? (col_ok[3:0] != 4'd0) : pend_en;\nassign wr_addr = row_valid ? addr_a                : pend_addr;\nassign wr_data = row_valid ? row_pixels[31:0]      : pend_data;\nassign wr_mask = row_valid ? col_ok[3:0]           : pend_mask;",
     "h": "Word A now, word B next cycle",
     "t": [
      "One write port, so the second word waits one cycle in pend. Rows come at most every 2 cycles, so this always fits."
     ],
     "ex": "",
     "ev": "tileRow"
    }
   ]
  },
  {
   "f": "output_side.v",
   "name": "Output side: packing rows into a stream",
   "about": "The host wants the pixels in order with no gaps, but each row starts a new slot. The output side joins them.",
   "ch": [
    {
     "l": 87,
     "code": "wire       can_read  = active && room && !rows_done && (rows_read < rows_ready);\nwire       do_flush  = active && room && rows_done && !flushed && !in_flight",
     "h": "Read whenever a row is complete and there is room",
     "t": [
      "room: out_data, skid and the word in flight together hold fewer than 2 words. So it can read every cycle, unlike the base."
     ],
     "ex": "",
     "ev": "osRead"
    },
    {
     "l": 101,
     "code": "wire [55:0] combined = ({24'd0, data_in} << (8 * h)) | {32'd0, hold};\nwire [3:0]  total    = {2'b00, h} + (in_flush ? 4'd0 : {1'b0, in_n});\nwire        emit     = in_flight && (in_flush || total >= 4'd4);",
     "h": "Joining bytes",
     "t": [
      "hold keeps up to 3 bytes from the end of the previous row. The new bytes go behind them. When 4 or more are together, a word is emitted."
     ],
     "ex": "",
     "ev": "mixedWord"
    },
    {
     "l": 151,
     "code": "if (emit && !head_free)\n    skid_valid <= 1'b1;\nelse if (transfer)\n    skid_valid <= 1'b0;",
     "h": "The skid register",
     "t": [
      "If a word is emitted while out_data still waits for the host, it goes into skid instead of being lost."
     ],
     "ex": "",
     "ev": "skid"
    }
   ]
  },
  {
   "f": "input_side.v",
   "name": "Input side: loading during compute",
   "about": "The row realigner is the same as in the base. It now also waits for free ring slots and free ports.",
   "ch": [
    {
     "l": 125,
     "code": "wire   ring_room  = ((row - free_row) < 7'd24);\nassign image_ok   = load_image && !image_in && ring_room && !p0_busy[row[0]] && !pend_blocked;",
     "h": "When an image word may be taken",
     "t": [
      "ring_room: row R may be written when row R − 24 is no longer read. !p0_busy: port 0 of that bank is free in this cycle."
     ],
     "ex": "",
     "ev": "ringFull"
    },
    {
     "l": 140,
     "code": "wire [7:0]  word_addr = {slot[4:1], col[5:2]};",
     "h": "Address in the ring",
     "t": [
      "slot / 2 × 16 + C / 4, as in the pixel feeder."
     ],
     "ex": "",
     "ev": "iWord"
    }
   ]
  }
 ]
};
