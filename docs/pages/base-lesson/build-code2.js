// node build-code2.js <scratch rtl folder with pipeline/ and base-optimized/>  ->  code2.js
// Code pieces of the modules that differ from the base. Same format as build-code.js,
// but the last field is an event name of the simulation (its first occurrence is shown).
const fs = require('fs'), path = require('path'), dir = process.argv[2];
const D = {
pipe: ['pipeline', [
['controller.v', 'Controller: three stages', 'The base has one state machine for one job. Here LOAD, COMPUTE and OUTPUT each have their own state, so three jobs can be in flight.', [
 ["localparam F_IDLE = 2'd0", "localparam C_IDLE = 2'd0", 'Two state machines instead of one', ['<b>fstate</b> belongs to LOAD: idle, kernel, image, then wait until COMPUTE takes the job. <b>cstate</b> belongs to COMPUTE: idle, run, then flush.', 'The base has a single sequence IDLE, LOAD_KERNEL, LOAD_IMAGE, COMPUTE, FINISH, DONE.'], '', 'accept'],
 ['wire take = (fstate == F_WAIT)', 'wire take = (fstate == F_WAIT)', 'take: the hand-over from LOAD to COMPUTE', ['A loaded job moves on only when COMPUTE is idle and the output queue holds fewer than 2 jobs. In that cycle LOAD becomes free and can accept the next job.'], '', 'take'],
 ['l_slot <= ~l_slot;', 'l_slot <= ~l_slot;', 'Jobs alternate kernel slots', ['Every accepted job flips the slot bit, so job n and job n + 1 never share a kernel slot. While job n computes from slot 0, job n + 1 is written into slot 1.'], '', 'kSlot1'],
 ['wire [12:0] band_end_px', 'wire        room_ok', 'Room in the ring, counted in absolute words', ['<b>band_end_w</b> is the absolute number of the word after the band: the job\'s first word (c_base) plus the band\'s pixels / 4. The band may start only if at most 256 words would then be unsent.', 'The base checks the same thing in pixels of one job: end of band ≤ pixels sent + 1024. Absolute words make the check work across jobs.'], '', 'bandStart'],
 ['wire issue      = (cstate == C_RUN)', "(!band_start || (room_ok && phase == 2'd0));", 'When a command is issued', ['As in the base: a band starts only with room in the ring and on phase 0, so every feeder keeps its 4-cycle rhythm.'], '', 'bandStart'],
 ['if (issue && band_start)', 'img_rel_row <= rel_pending;', 'Releasing image rows', ['At the start of a band with top row r0, rows below r0 are no longer needed by this job. 16 cycles later (when the previous band\'s last reads have left the feeders) img_rel_row becomes r0. The next job\'s image may then overwrite those rows.'], '', 'iWaitsRow'],
 ['C_FLUSH: begin', "if (flush == 5'd15)", 'FLUSH: 16 cycles after the last command', ['The last commands still travel through the feeders and the array. COMPUTE waits 16 cycles before it is idle, so the next job\'s reads cannot overtake them.'], '', 'flush'],
 ['tile_base         <= c_base;', 'tile_shift        <= c_shift;', 'Each tile carries its own job numbers', ['When the last MAC of a tile is issued, the controller copies that job\'s Wout, word count, first word and M, s. The writer and rescalers use these, so they stay right even when the next job has already started.'], '', 'take']]],
['input_side.v', 'Input side: writes that step aside', 'The base loads while nothing else uses the RAMs. Here loading overlaps computing, so every write first checks that its port is free.', [
 ["wire   k_busy   = k_count[0]", "wire   k_busy   = k_count[0]", 'Kernel writes wait for the output writer', ['Kernel word k goes to port 0 of output-RAM bank k mod 2. If the output writer uses that port in this cycle, the kernel word waits.'], '', 'kWord'],
 ['wire   row_free   = img_free_all', 'wire   pend_write = pend_en', 'Image writes wait for released rows and free ports', ['<b>row_free</b>: row R may be written if COMPUTE is idle or R is below the released row. <b>bank_busy</b>: feeders 0 to 3 read port 0 of that bank now. The tail (channel B) waits in the same way.'], '', 'iWaitsBank'],
 ["assign k_wr_addr = 8'd128", "assign k_wr_addr = 8'd128", 'The kernel slot address', ['Slot 0 starts at 128, slot 1 at 160: {slot, 5\'d0} is slot × 32. Kernel word k then goes to address 128 + 32 × slot + k / 2.'], '', 'kSlot1']]],
['image_ram.v', 'Image RAM: telling the input side about busy ports', 'The layout is the same as in the base. One output is new.', [
 ["reg [1:0] busy;", "assign p0_read_busy = busy;", 'p0_read_busy', ['Bit b is 1 when one of feeders 0 to 3 reads bank b in this cycle. The input side uses it to stay off port 0 of that bank.'], '', 'iWaitsBank']]],
['weight_feeder.v', 'Weight feeder: one line changes', 'The rest is the base weight feeder.', [
 ["wire [5:0] kword = cmd_wi[7:2];", "assign rd_addr = 8'd128", 'Read from the computing job\'s slot', ['The address adds slot × 32, where slot is the kernel slot of the job that computes now.'], '', 'wtSlot1']]],
['out_ram.v', 'Output RAM: a third writer', 'Kernel words of the next job arrive while results are written.', [
 ['if (wa_en && wa_bank == b) begin', "p0_mask[4*b +: 4] = 4'b1111;", 'Port 0: writer first, kernel last', ['The output writer\'s channels A and B come first. The kernel channel kc uses port 0 of a bank only when neither writer channel needs it. The input side already checked that, so kc never really loses.'], '', 'kWord'],
 ['if (wt_rd_en && wt_rd_bank == b) begin', 'p1_csb[b] = 1\'b0;  p1_addr[8*b +: 8] = os_rd_addr;', 'Port 1: weights first', ['Exactly as in the base: the weight read wins, the output side waits a cycle.'], '', 'osYields']]],
['output_writer.v', 'Output writer: absolute word numbers', 'The same 3-word placement as the base, with the job\'s first word added.', [
 ['wire [11:0] q          = r * wout + tile_c0;', 'wire [15:0] w0', 'Word number = job base + q / 4', ['q is the linear index inside the job, as in the base. w0 adds the job\'s first absolute word, so job 2 continues where job 1 ended.'], '', 'tileRow'],
 ['assign wa_bank = row_valid ? w0[0]', 'assign wa_addr = row_valid', 'Ring place from the absolute number', ['Bank = last bit of the word number, address = the next 7 bits. Dropping the upper bits is what makes the ring.'], '', 'tileRow']]],
['output_side.v', 'Output side: a queue of jobs', 'It reads the ring in order of absolute word numbers and knows where each job ends.', [
 ['wire       port_taken = weight_rd_en', 'wire       port_taken = weight_rd_en', 'Yield to the weight read', ['If the weight feeder reads the bank of the next word in this cycle, the output side does not read.'], '', 'osYields'],
 ['assign rd_en   = have && !in_flight', 'assign rd_addr = {1\'b0, next_word[7:1]};', 'One read in flight', ['As in the base: one read at a time, so at most one word every 2 cycles. The ring place comes from the low 8 bits of the absolute word number.'], '', 'osRead'],
 ['wire job_end = transfer', 'wire job_end = transfer', 'A done pulse per job', ['When the last word of the oldest queued job is taken, done goes to 1 for one cycle and that job leaves the queue.'], '', 'sent']]]]],
bopt: ['base-optimized', [
['pe.v', 'PE: shadow register and drain', 'The multiply-add is the same. Two things are new: a shadow pixel and sums that leave through acc.', [
 ['reg  [7:0]  s_q;', 'reg  [7:0]  s_q;', 'The shadow pixel', ['s_q holds the pixel this PE needs first in the next kernel row: the pixel of the PE below, captured in advance.'], '', 'shadowLoad'],
 ['if (load_in)', 'x_q <= x_in;', 'load or shift', ['On load, x takes the shadow: the next kernel row starts with the right pixels at once. Otherwise a shift takes the right neighbour\'s pixel, as in the base.', 'In the base, every kernel row needs 7 fill commands to bring pixels in again.'], '', 'shadowLoad'],
 ['if (cap_q)', 's_q <= x_dn;', 'cap: copy from the PE below', ['The PE below holds the right pixel at this moment (one row lower is one kernel row further). cap copies it into the shadow.'], '', 'shadowLoad'],
 ['if (mac_q)', 'acc_q <= acc_dn;', 'MAC, or drain', ['After the last MAC, drain tokens follow. On drain, acc takes the sum of the PE below. So finished sums move up through acc itself.', 'The base has a separate res register and res_valid chain for this.'], '', 'tileRow']]],
['image_ram.v', 'Image RAM: ring, kernel copies and a weight arbiter', 'Two 1 KB macros. Addresses 0 to 191 hold 12 row slots per bank, 192 to 255 a copy of the kernel in each bank.', [
 ['for (b = 0; b < 2; b = b + 1) begin', 'end', 'Which ports do the feeders use?', ['p0_rd[b] and p1_rd[b] say whether a pixel or bottom feeder reads port 0 or port 1 of bank b in this cycle. Feeders 0 to 3 use port 0, feeders 4 to 7 port 1, as in the base.'], '', 'fRead'],
 ["wt_gnt = wt_req;  wt_bank = 1'b0;", "else                      wt_gnt  = 1'b0;", 'The weight read takes the first free port', ['Order: bank 0 port 1, bank 1 port 1, bank 0 port 0, bank 1 port 0. Because both banks hold the kernel, any free port will do. Only if all four are busy is the read refused.'], '', 'wtRead'],
 ["wire [7:0] wt_addr = {2'b11, wt_word};", "wire [7:0] wt_addr = {2'b11, wt_word};", 'Kernel address 192 + k', ["{2'b11, word} puts 11 in front of the 6-bit word number: 192 + k."], '', 'wtRead'],
 ['if (!p0_rd[b]) begin', 'end else if (wb_en && wb_bank == b) begin', 'Port 0 after the reads: weight, then kernel, then image writes', ['Writes use port 0 only when no feeder and no weight read needs it. The input side already waited for such a cycle (p0_busy).'], '', 'iWaitsBank']]],
['pixel_feeder.v', 'Pixel feeder: ring slots', 'The same three stages as the base. The address uses the ring slot instead of the row.', [
 ['wire [5:0] slot_sum', 'wire [4:0] slot      =', 'Slot of row r0 + u + ROW', ['The controller sends the slot of row r0 + u. Each feeder adds its ROW and wraps at 24.'], '', 'fRead'],
 ["assign rd_en   = cmd_shift && (lane == 2'd0);", 'assign rd_addr = {slot[4:1], cmd_col[5:2]};', 'Bank and address', ['Bank = last bit of the slot (24 is even, so it is also R mod 2). Address = slot / 2 × 16 + C / 4.'], '', 'fRead']]],
['bottom_feeder.v', 'Bottom feeder', 'Array row 7 has no PE below it. This 9th feeder shows it the 8 pixels of image row r0 + u + 8, so its shadows can be filled.', [
 ["wire [5:0] slot_sum  = {1'b0, cmd_slot} + 6'd8;", "wire [3:0] word0", 'Which row and which two words', ['Row r0 + u + 8, slot wrapped at 24. Columns c0 to c0 + 7 are two aligned words, because c0 is a multiple of 8.'], '', 'btRead'],
 ['assign rd0_en   = cmd_bot && !small_k;', 'assign rd1_addr', 'Two words: one cycle or two', ['For K ≥ 5 it reads both words in one cycle, on port 1 and port 0. For K ≤ 4 the kernel rows are so short that port 0 is needed by others, so it reads word 1 one cycle later, again on port 1.'], '', 'btRead']]],
['weight_feeder.v', 'Weight feeder: a prefetch queue', 'The base reads exactly when weight wi mod 4 = 0 is needed. Here two words are kept ready.', [
 ['wire [1:0] after', "assign wt_req  = active && (after <= 2'd1);", 'Ask whenever there is room', ['after = words in the queue after this cycle. If at most 1, ask for the next kernel word.'], '', 'wtRead'],
 ['fetch <= (fetch == kernel_words', 'fetch <= (fetch == kernel_words', 'Fetch the kernel round and round', ['After the last kernel word comes word 0 again: the next tile needs the whole kernel again.'], '', 'wtRead'],
 ['if (pop) begin', 'else               next <= wt_dout;', 'head and next', ['pop: the head gave its last weight. Then next (or the word that just arrived) becomes the head.'], '', 'headFromSram']]],
['out_ram.v', 'Output RAM: one macro', 'Port 0 writes, port 1 reads. No second bank, no kernel.', [
 ['sky130_sram_1kbyte_1rw1r_32x256_8 u_bank0', '.clk1  (clk),  .csb1 (!rd_en)', 'Writer on port 0, output side on port 1', ['Each port has exactly one user, so no priority is needed.'], '', 'osRead']]],
['output_writer.v', 'Output writer: row slots', 'Each output row has its own slot of 16 words, so a tile row is always two aligned words.', [
 ["wire [7:0]  addr_a = {r[3:0], tile_c0[5:2]};", "wire [7:0]  addr_a = {r[3:0], tile_c0[5:2]};", 'Address = (r mod 16) × 16 + c0 / 4', ['r[3:0] is r mod 16. c0 is a multiple of 8, so c0 / 4 is even and word B is simply addr_a + 1.'], '', 'tileRow'],
 ['assign wr_en   = row_valid', 'assign wr_mask = row_valid', 'Word A now, word B next cycle', ['One write port, so the second word waits one cycle in pend. Rows come at most every 2 cycles, so this always fits.'], '', 'tileRow']]],
['output_side.v', 'Output side: packing rows into a stream', 'The host wants the pixels in order with no gaps, but each row starts a new slot. The output side joins them.', [
 ['wire       can_read  = active', 'wire       do_flush', 'Read whenever a row is complete and there is room', ['room: out_data, skid and the word in flight together hold fewer than 2 words. So it can read every cycle, unlike the base.'], '', 'osRead'],
 ['wire [55:0] combined', 'wire        emit', 'Joining bytes', ['hold keeps up to 3 bytes from the end of the previous row. The new bytes go behind them. When 4 or more are together, a word is emitted.'], '', 'mixedWord'],
 ['if (emit && !head_free)', 'skid_valid <= 1\'b0;', 'The skid register', ['If a word is emitted while out_data still waits for the host, it goes into skid instead of being lost.'], '', 'skid']]],
['input_side.v', 'Input side: loading during compute', 'The row realigner is the same as in the base. It now also waits for free ring slots and free ports.', [
 ['wire   ring_room', 'assign image_ok', 'When an image word may be taken', ['ring_room: row R may be written when row R − 24 is no longer read. !p0_busy: port 0 of that bank is free in this cycle.'], '', 'ringFull'],
 ['wire [7:0]  word_addr = {slot[4:1], col[5:2]};', 'wire [7:0]  word_addr = {slot[4:1], col[5:2]};', 'Address in the ring', ['slot / 2 × 16 + C / 4, as in the pixel feeder.'], '', 'iWord']]]]]
};
let n = 0;
const res = {};
for (const [d, [br, mods]] of Object.entries(D)) {
  res[d] = mods.map(([f, name, about, ch]) => {
    const L = fs.readFileSync(path.join(dir, br, 'rtl', f), 'utf8').split(/\r?\n/); let pos = 0;
    return { f, name, about, ch: ch.map(([a, b, h, t, ex, ev]) => {
      let s = L.findIndex((l, i) => i >= pos && l.includes(a) && !l.trim().startsWith('//')); if (s < 0) throw Error(d + ' ' + f + ': ' + a);
      let e = a === b ? s : L.findIndex((l, i) => i > s && (b === 'end' ? /^        end$/.test(l) : l.includes(b))); if (e < 0) throw Error(d + ' ' + f + ': ' + b);
      pos = s; const x = L.slice(s, e + 1), ind = Math.min(...x.filter(l => l.trim()).map(l => l.match(/^ */)[0].length)); n++;
      return { l: s + 1, code: x.map(l => l.slice(ind)).join('\n'), h, t, ex, ev };
    }) };
  });
}
fs.writeFileSync(path.join(__dirname, 'code2.js'), 'window.CODE2 = ' + JSON.stringify(res, null, 1) + ';\n');
console.log(n, 'pieces'); for (const d in res) res[d].forEach(o => o.ch.forEach(c => console.log(d, o.f, c.l + '-' + (c.l + c.code.split('\n').length - 1), c.h)));
