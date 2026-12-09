// =============================================================================
// probes.ts - the base-optimized RTL lines that "run" in a cycle (debugger view)
// =============================================================================
import type { Focus, Probe } from '../../explain/probes'
import { hex, num } from '../../ui/format'
import { PROBES as BASE } from '../base/probes'
import { unPosTag } from '../base/tags'
import { S_COMPUTE, S_FINISH, S_IDLE, S_LOAD_KERNEL, type Snap as Snapshot } from './state'

type P = Omit<Probe, 'active' | 'values'> & {
  active: (s: Snapshot, f: Focus) => boolean
  values?: (s: Snapshot, f: Focus) => string
}
const row = (f: Focus) => f.pe >> 3
const px = (t: number) => { if (t < 0) return '?'; const p = unPosTag(t); return `I[${p.r}][${p.c}]` }
const is = (st: number) => (s: Snapshot) => s.st.ctrl.state === st
const lastrow = (s: Snapshot) => s.st.ctrl.u === s.st.ctrl.km1
const goImg = (s: Snapshot) => !!(s.sig.take_i && !s.st.inp.finished)
const seqOn = (s: Snapshot) => s.st.ctrl.state === S_COMPUTE && !s.st.ctrl.seq_done

const OWN: P[] = [
  // ------------------------------------------------------------------ controller.v
  { file: 'controller.v', anchor: 'assign job_accept  = (state == S_IDLE) && ready && start;', kind: 'comb',
    active: (s) => is(S_IDLE)(s) && !!s.st.ctrl.ready, values: (s) => `ready = 1, start = ${s.inp.start}`,
    why: 'A job is accepted on the edge where start and ready are both 1.' },
  { file: 'controller.v', anchor: 'S_LOAD_KERNEL: if (kernel_done) next_state = S_COMPUTE;', kind: 'comb', active: is(S_LOAD_KERNEL),
    values: (s) => `kernel words ${s.st.inp.k_count}/${s.sig.kernel_words}`, why: 'After the kernel, the job goes straight to COMPUTE: the image loads while computing.' },
  { file: 'controller.v', anchor: 'S_COMPUTE:     if (seq_done)    next_state = S_FINISH;', kind: 'comb', active: is(S_COMPUTE),
    values: (s) => `image rows in: ${s.sig.rows_done}`, why: 'Image words keep coming in while the array computes.' },
  { file: 'controller.v', anchor: 'S_FINISH:      if (all_sent)    next_state = S_DONE;', kind: 'comb', active: is(S_FINISH),
    values: (s) => `words sent ${s.sig.words_sent}/${s.sig.total_words}`, why: 'Wait until the host has every output word.' },
  { file: 'controller.v', anchor: "wire        rows_ok     = image_done || ({1'b0, rows_done} >= rows_needed);", kind: 'comb',
    active: (s) => seqOn(s) && !!s.sig.row_start,
    values: (s) => (s.sig.image_done ? 'the whole image is in' : `rows in ${s.sig.rows_done} ≥ needed ${s.sig.rows_needed}? ${s.sig.rows_ok ? 'yes' : 'no, wait'}`),
    why: 'A kernel row starts only when the image rows it reads (and the row below, for the next window) are in the ring.' },
  { file: 'controller.v', anchor: "wire        room_ok  = ({1'b0, r0} <= {1'b0, rows_read} + 8'd8);", kind: 'comb',
    active: (s) => seqOn(s) && !!s.sig.band_start,
    values: (s) => `r0 ${s.st.ctrl.r0} ≤ rows read ${s.sig.rows_read} + 8? ${s.sig.room_ok ? 'yes' : 'no, wait'}`,
    why: 'The output buffer holds two bands: a band starts when the band two before it has been read out.' },
  { file: 'controller.v', anchor: 'cmd_shift <= issue && is_shift;', kind: 'edge', active: (s) => !!s.sig.issue,
    values: (s) => `u ${s.st.ctrl.u}, idx ${s.st.ctrl.idx}: shift ${s.sig.is_shift}, mac ${s.sig.is_mac}${s.sig.is_first ? ', first' : ''}${s.sig.is_last ? ', last' : ''}`,
    why: 'One command per cycle.' },
  { file: 'controller.v', anchor: 'cmd_load  <= issue && is_load;', kind: 'edge', active: (s) => !!(s.sig.issue && s.sig.is_load),
    values: (s) => `kernel row ${s.st.ctrl.u} starts with the shadow window`, why: 'Kernel rows 1..K-1 do not refill: every PE loads the window it captured.' },
  { file: 'controller.v', anchor: 'cmd_cap   <= issue && is_cap;', kind: 'edge', active: (s) => !!(s.sig.issue && s.sig.is_cap),
    values: () => 'every PE captures the window of the PE below', why: 'The pixels of the next kernel row are already one row lower in the array.' },
  { file: 'controller.v', anchor: 'cmd_bot   <= issue && is_bot;', kind: 'edge', active: (s) => !!(s.sig.issue && s.sig.is_bot),
    values: (s) => `bottom feeder: image row ${s.st.ctrl.r0 + s.st.ctrl.u + 8}`, why: 'Row 7 has no PE below: the bottom feeder reads that row.' },
  { file: 'controller.v', anchor: "drain_cnt <= 4'd1;", kind: 'edge', active: (s) => !!(s.sig.issue && s.sig.is_last),
    values: () => 'the last MAC of the tile: start draining', why: 'After the last MAC, 15 cycles of drain/emit commands move the sums out.' },
  { file: 'controller.v', anchor: 'cmd_emit  <= drain_cnt[0];', kind: 'edge', active: (s) => s.st.ctrl.drain_cnt !== 0,
    values: (s) => `drain_cnt ${s.st.ctrl.drain_cnt}: ${s.st.ctrl.drain_cnt & 1 ? 'emit (top row is a result)' : 'drain (sums move up)'}`,
    why: 'Odd counts: the top row shows a finished tile row; even counts: every sum moves up one row.' },
  { file: 'controller.v', anchor: "idx <= idx + 6'd1;", kind: 'edge', active: (s) => !!s.sig.issue && !s.sig.row_end,
    values: (s) => `idx ${s.st.ctrl.idx} → ${s.st.ctrl.idx + 1}`, why: 'Next step of the kernel-row stream.' },
  { file: 'controller.v', anchor: "u <= u + 5'd1;", kind: 'edge', active: (s) => !!s.sig.issue && !!s.sig.row_end && !lastrow(s),
    values: (s) => `kernel row ${s.st.ctrl.u} → ${s.st.ctrl.u + 1}`, why: 'Next kernel row.' },
  { file: 'controller.v', anchor: "c0 <= c0 + 7'd8;", kind: 'edge', active: (s) => !!s.sig.issue && !!s.sig.row_end && lastrow(s) && !s.sig.last_tile_in_band,
    values: (s) => `c0 ${s.st.ctrl.c0} → ${s.st.ctrl.c0 + 8}`, why: 'The next tile to the right.' },
  { file: 'controller.v', anchor: "r0 <= r0 + 7'd8;", kind: 'edge', active: (s) => !!s.sig.issue && !!s.sig.row_end && lastrow(s) && !!s.sig.last_tile_in_band,
    values: (s) => `r0 ${s.st.ctrl.r0} → ${s.st.ctrl.r0 + 8}`, why: 'The next band, 8 output rows down.' },
  { file: 'controller.v', anchor: "seq_done <= 1'b1;", kind: 'edge',
    active: (s) => !!s.sig.issue && !!s.sig.row_end && lastrow(s) && !!s.sig.last_tile_in_band && !!s.sig.last_band,
    values: () => 'the last command of the job', why: 'Every command of the job has been issued.' },
  { file: 'controller.v', anchor: 'free_row <= r0;', kind: 'edge', active: (s) => s.st.ctrl.free_wait === 1 && !s.sig.job_accept && !!s.inp.rst_n,
    values: (s) => `image rows below ${s.st.ctrl.r0} may be overwritten`, why: 'The ring slots of rows the computing band no longer reads are freed.' },
  // ------------------------------------------------------------------ input_side.v
  { file: 'input_side.v', anchor: 'assign in_ready   = (load_kernel && !kernel_done) || image_ok;', kind: 'comb',
    active: (s) => !!(s.sig.load_kernel || (s.sig.load_image && !s.sig.image_in)),
    values: (s) => (s.sig.in_ready ? `in_ready = 1, in_valid = ${s.inp.in_valid}` : !s.sig.ring_room ? 'wait: the ring is full' : 'wait: port 0 of that bank is busy'),
    why: 'Image words are taken while computing, whenever their write can happen in this cycle.' },
  { file: 'input_side.v', anchor: "wire   ring_room  = ((row - free_row) < 7'd24);", kind: 'comb', active: (s) => !!s.sig.load_image && !s.sig.image_in,
    values: (s) => `row ${s.st.inp.row} - free ${s.sig.free_row} = ${(s.st.inp.row - s.sig.free_row) & 127} < 24? ${s.sig.ring_room ? 'yes' : 'no'}`,
    why: 'The ring holds 24 rows: row R replaces row R - 24, which must be free.' },
  { file: 'input_side.v', anchor: 'assign k_wr_word = k_count[5:0];', kind: 'comb', active: (s) => !!s.sig.take_k,
    values: (s) => `kernel word ${s.sig.k_wr_word} → address ${192 + s.sig.k_wr_word}, both banks`, why: 'The kernel lives in the image macros, above the ring.' },
  { file: 'input_side.v', anchor: 'assign ia_en   = take_i && !finished;', kind: 'comb', active: (s) => !!s.sig.ia_en,
    values: (s) => `slot ${s.st.inp.slot} (row ${s.st.inp.row}): bank ${s.sig.ia_bank}, addr ${s.sig.ia_addr}, data ${hex(s.sig.ia_data)}`,
    why: 'Write A: the realigned word of the current row, in its ring slot.' },
  { file: 'input_side.v', anchor: 'assign ib_en   = pend_en && !pend_blocked;', kind: 'comb', active: (s) => !!s.sig.ib_en,
    values: (s) => `bank ${s.sig.ib_bank}, addr ${s.sig.ib_addr}`, why: 'Write B: the tail of a row, in a cycle when its bank is free.' },
  { file: 'input_side.v', anchor: "slot <= (slot == 5'd23) ? 5'd0 : slot + 5'd1;", kind: 'edge',
    active: (s) => goImg(s) && !!s.sig.row_ends && s.st.inp.row !== ((s.sig.n - 1) & 127),
    values: (s) => `row ${s.st.inp.row} → ${s.st.inp.row + 1}, slot ${s.st.inp.slot} → ${s.st.inp.slot === 23 ? 0 : s.st.inp.slot + 1}`, why: 'The next row goes into the next ring slot.' },
  { file: 'input_side.v', anchor: "col <= col + 7'd4;", kind: 'edge', active: (s) => goImg(s) && !s.sig.row_ends,
    values: (s) => `col ${s.st.inp.col} → ${s.st.inp.col + 4}`, why: 'All 4 pixels belong to the current row.' },
  // ------------------------------------------------------------------ pixel_feeder.v / bottom_feeder.v
  { file: 'pixel_feeder.v', anchor: "assign rd_en   = cmd_shift && (lane == 2'd0);", kind: 'comb', active: (s, f) => !!s.sig.fd_cmd_shift[row(f)],
    values: (s, f) => `feeder ${row(f)} asks ${px(s.sig.fd_ptag[row(f)])}: ${s.sig.px_rd_en[row(f)] ? 'read a new word' : 'the word is already here'}`,
    why: 'A new SRAM read every 4 pixels.' },
  { file: 'pixel_feeder.v', anchor: 'assign rd_addr = {slot[4:1], cmd_col[5:2]};', kind: 'comb', active: (s, f) => !!s.sig.px_rd_en[row(f)],
    values: (s, f) => `slot ${s.sig.fd_slot[row(f)]}: bank ${s.sig.px_rd_bank[row(f)]}, addr ${s.sig.px_rd_addr[row(f)]}`, why: 'Image row R is in ring slot R mod 24.' },
  { file: 'pixel_feeder.v', anchor: 'word_q <= s1_bank ? dout_bank1 : dout_bank0;', kind: 'edge', active: (s, f) => !!s.st.fd.s1_read[row(f)],
    values: (s, f) => `bank ${s.st.fd.s1_bank[row(f)]}`, why: 'Catch the SRAM word one cycle after the read.' },
  { file: 'pixel_feeder.v', anchor: 'assign pixel = word_q[8*s2_lane +: 8];', kind: 'comb', active: (s, f) => !!s.sig.pe_shift_in[8 * row(f) + 7],
    values: (s, f) => `pixel = ${s.sig.feeder_px[row(f)]} = ${px(s.sig.feeder_ptag[row(f)])}`, why: 'The pixel entering PE(row, 7).' },
  { file: 'bottom_feeder.v', anchor: 'assign rd1_en   = cmd_bot || (cmd_cap && small_k);', kind: 'comb', active: (s) => !!s.sig.bt_rd1_en,
    values: (s) => `bank ${s.sig.bt_rd_bank}, addr ${s.sig.bt_rd1_addr}`, why: 'Read the first word of the row below the array (and, for K ≤ 4, the second one a cycle later).' },
  { file: 'bottom_feeder.v', anchor: 'assign rd0_en   = cmd_bot && !small_k;', kind: 'comb', active: (s) => !!s.sig.bt_rd0_en,
    values: (s) => `bank ${s.sig.bt_rd_bank}, addr ${s.sig.bt_rd0_addr}`, why: 'For K ≥ 5, read both words at once through the two ports.' },
  { file: 'bottom_feeder.v', anchor: 'if (s1_lo)  lo_q <= s1_bank ? p1_dout_bank1 : p1_dout_bank0;', kind: 'edge', active: (s) => !!s.st.bt.s1_lo,
    values: () => 'pixels 0..3 of the row below', why: 'Catch the first word.' },
  // ------------------------------------------------------------------ weight_feeder.v / image_ram.v
  { file: 'weight_feeder.v', anchor: "assign wt_req  = active && (after <= 2'd1);", kind: 'comb', active: (s) => !!s.sig.wt_req,
    values: (s) => `queue ${s.st.wf.count} word(s): ask for kernel word ${s.sig.wt_word}${s.sig.wt_gnt ? ', granted' : ', no free port'}`,
    why: 'Keep up to two kernel words queued; fetch from whichever image-RAM port is free.' },
  { file: 'weight_feeder.v', anchor: 'assign tok_w = head[8*s2_lane +: 8];', kind: 'comb', active: (s) => !!s.sig.tok_mac,
    values: (s) => `w = ${s.sig.tok_w}`, why: 'The weight of the token entering the top row.' },
  { file: 'weight_feeder.v', anchor: "fetch <= (fetch == kernel_words[5:0] - 6'd1) ? 6'd0 : fetch + 6'd1;", kind: 'edge',
    active: (s) => !!(s.sig.wt_req && s.sig.wt_gnt && !s.sig.job_accept),
    values: (s) => `next kernel word ${s.st.wf.fetch === ((s.sig.kernel_words - 1) & 63) ? 0 : s.st.wf.fetch + 1}`, why: 'The kernel is read again for every tile.' },
  { file: 'image_ram.v', anchor: "wt_gnt = wt_req;  wt_bank = 1'b0;  wt_port = 1'b1;", kind: 'comb', active: (s) => !!s.sig.wt_req,
    values: (s) => (s.sig.wt_gnt ? `granted: bank ${s.sig.wt_bank}, port ${s.sig.wt_port}` : 'every port is used by the feeders'),
    why: 'The weight read takes a port the pixel feeders do not use this cycle.' },
  { file: 'image_ram.v', anchor: "p0_addr[8*b +: 8] = {2'b11, kw_word};", kind: 'comb', active: (s) => !!s.sig.k_wr_en,
    values: (s) => `address ${192 + s.sig.k_wr_word}`, why: 'Kernel words are written into both banks.' },
  // ------------------------------------------------------------------ pe.v
  { file: 'pe.v', anchor: "wire [23:0] acc_next = (first_q ? 24'd0 : acc_q) + {8'd0, product};", kind: 'comb', active: (s, f) => !!s.st.pe.mac_q[f.pe],
    values: (s, f) => `${s.st.pe.first_q[f.pe] ? '0 (first)' : num(s.st.pe.acc[f.pe])} + ${s.st.pe.x_q[f.pe]} × ${s.st.pe.w_q[f.pe]} = ${num(s.sig.pe_acc_next[f.pe])}`,
    why: 'The new running sum.' },
  { file: 'pe.v', anchor: 'x_q <= s_q;', kind: 'edge', active: (s, f) => !!s.sig.pe_load_in[f.pe],
    values: (s, f) => `x ← shadow ${s.st.pe.s_q[f.pe]} = ${px(s.st.pe.s_tag[f.pe])}`, why: 'Load: the next kernel row\'s window appears in one cycle.' },
  { file: 'pe.v', anchor: 'x_q <= x_in;', kind: 'edge', active: (s, f) => !!s.sig.pe_shift_in[f.pe] && !s.sig.pe_load_in[f.pe],
    values: (s, f) => `x ← ${s.sig.pe_x_in[f.pe]} = ${px(s.sig.pe_xtag_in[f.pe])}`, why: 'Shift: take the right neighbour\'s pixel.' },
  { file: 'pe.v', anchor: 's_q <= x_dn;', kind: 'edge', active: (s, f) => !!s.st.pe.cap_q[f.pe],
    values: (s, f) => `s ← ${s.sig.pe_x_dn[f.pe]} = ${px(s.sig.pe_xdn_tag[f.pe])} from ${row(f) === 7 ? 'the bottom feeder' : 'the PE below'}`,
    why: 'Capture: the PE below shows exactly the pixel this PE needs for the next kernel row.' },
  { file: 'pe.v', anchor: 'acc_q <= acc_next;', kind: 'edge', active: (s, f) => !!s.st.pe.mac_q[f.pe],
    values: (s, f) => `acc ${num(s.st.pe.acc[f.pe])} → ${num(s.sig.pe_acc_next[f.pe])}`, why: 'MAC: the sum stays in the PE.' },
  { file: 'pe.v', anchor: 'acc_q <= acc_dn;', kind: 'edge', active: (s, f) => !s.st.pe.mac_q[f.pe] && !!s.st.pe.drain_q[f.pe],
    values: (s, f) => `acc ← ${num(s.sig.pe_acc_dn[f.pe])} from below`, why: 'Drain: finished sums move up one row through acc.' },
  // ------------------------------------------------------------------ output_writer.v / out_ram.v / output_side.v / conv_accel.v
  { file: 'output_writer.v', anchor: 'assign wr_addr = row_valid ? addr_a                : pend_addr;', kind: 'comb', active: (s) => !!s.sig.wr_en,
    values: (s) => `${s.sig.row_valid ? `output row ${s.sig.wr_r}, first word` : 'second word'}: addr ${s.sig.wr_addr}`,
    why: 'Output row r is in slot r mod 16; the 8 pixels of a tile row are 2 words.' },
  { file: 'output_writer.v', anchor: "tile_c0 <= tile_c0 + 7'd8;", kind: 'edge',
    active: (s) => !!s.sig.row_valid && s.st.wr.row_idx === 7 && !s.sig.wr_tile_last_in_band && !s.sig.job_accept,
    values: (s) => `next tile at column ${s.st.wr.tile_c0 + 8}`, why: 'The writer follows the tiles on its own.' },
  { file: 'output_writer.v', anchor: 'rows_ready <= new_ready;', kind: 'edge', active: (s) => !!s.st.wr.ready_update && !s.sig.job_accept,
    values: (s) => `rows_ready ${s.sig.rows_ready} → ${s.st.wr.new_ready}`, why: 'A band is complete: its rows may be sent.' },
  { file: 'out_ram.v', anchor: '.clk0  (clk),  .csb0 (!wr_en), .web0 (!wr_en), .wmask0 (wr_mask),', kind: 'comb', active: (s) => !!s.sig.wr_en,
    values: (s) => `write addr ${s.sig.wr_addr}, mask ${s.sig.wr_mask.toString(2).padStart(4, '0')}`, why: 'Port 0 only writes.' },
  { file: 'output_side.v', anchor: 'wire       can_read  = active && room && !rows_done && (rows_read < rows_ready);', kind: 'comb', active: (s) => !!s.sig.os_can_read,
    values: (s) => `read row ${s.sig.rows_read}, word ${s.st.os.rd_w}`, why: 'Read ahead while there is room in out_data and the skid buffer.' },
  { file: 'output_side.v', anchor: "wire        emit     = in_flight && (in_flush || total >= 4'd4);", kind: 'comb', active: (s) => !!s.st.os.in_flight,
    values: (s) => `${s.st.os.h} held + ${s.st.os.in_flush ? 0 : s.st.os.in_n} new = ${s.sig.os_total}: ${s.sig.os_emit ? 'a full word goes out' : 'keep them'}`,
    why: 'Rows do not end on word boundaries: bytes wait in hold until 4 are there.' },
  { file: 'output_side.v', anchor: "words_sent <= words_sent + 10'd1;", kind: 'edge', active: (s) => !!s.sig.os_transfer && !s.sig.job_accept,
    values: (s) => `word ${s.sig.words_sent} taken`, why: 'out_valid and out_ready are both 1.' },
  { file: 'conv_accel.v', anchor: 'else        top_res_valid <= tok_emit;', kind: 'edge', active: (s) => !!s.sig.tok_emit,
    values: () => 'the top row holds a finished tile row next cycle', why: 'The emit command tells the rescalers when to take the top row.' },
]

export const PROBES: Probe[] = [...BASE.filter((p) => p.file === 'rescale.v'), ...(OWN as Probe[])]
