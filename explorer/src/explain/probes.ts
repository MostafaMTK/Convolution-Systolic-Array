// =============================================================================
// probes.ts - the RTL lines that "run" in a cycle, for the debugger view
// =============================================================================
// A probe ties one line of rtl/*.v (found by a unique text anchor, so it survives edits) to
// the model: is it active in this cycle, and which values does it work with?
//   comb : combinational logic (assign / always @*) that is true NOW, in this cycle
//   edge : a line of an always @(posedge clk) block that executes on the coming rising edge
// For modules with many copies (64 PEs, 8 feeders, 8 rescalers) the probes follow one copy:
// the focused PE, the feeder of its row and the rescaler of its column.
// =============================================================================
import { RTL } from '../data/repo'
import type { Snapshot } from '../sim/engine'
import { S_COMPUTE, S_DONE, S_FINISH, S_IDLE, S_LOAD_IMAGE, S_LOAD_KERNEL, STATE_NAMES } from '../sim/state'
import { unCmdTag, unPosTag } from '../sim/tags'
import { hex, num } from '../ui/format'

export interface Focus { pe: number }
export type ProbeKind = 'comb' | 'edge'

export interface Probe {
  file: string
  anchor: string
  /** which occurrence of the anchor, when it is not unique (1-based) */
  nth?: number
  kind: ProbeKind
  active: (s: Snapshot, f: Focus) => boolean
  /** inline values, as a debugger prints them */
  values?: (s: Snapshot, f: Focus) => string
  /** what this line does, in plain words */
  why: string
}

const row = (f: Focus) => f.pe >> 3
const col = (f: Focus) => f.pe & 7
const px = (t: number) => { if (t < 0) return '?'; const p = unPosTag(t); return `I[${p.r}][${p.c}]` }
const stateIs = (st: number) => (s: Snapshot) => s.st.ctrl.state === st
const lastIdx = (s: Snapshot) => s.st.ctrl.idx === ((s.sig.period - 1) & 63)
const lastU = (s: Snapshot) => s.st.ctrl.u === ((s.sig.k - 1) & 31)
const goImg = (s: Snapshot) => !!(s.sig.take_i && !s.st.inp.finished)

export const PROBES: Probe[] = [
  // ------------------------------------------------------------------ controller.v
  { file: 'controller.v', anchor: 'assign job_accept  = (state == S_IDLE) && ready && start;', kind: 'comb',
    active: (s) => !!s.sig.job_accept, values: () => 'state = IDLE, ready = 1, start = 1',
    why: 'A job is accepted on the edge where the controller is idle and the host asks to start.' },
  { file: 'controller.v', anchor: 'S_IDLE:        if (job_accept)', kind: 'comb', active: stateIs(S_IDLE),
    values: (s) => `job_accept = ${s.sig.job_accept}${s.sig.job_accept ? ' → LOAD_KERNEL' : ', stay'}`,
    why: 'IDLE: wait for a job.' },
  { file: 'controller.v', anchor: 'S_LOAD_KERNEL: if (kernel_done)', kind: 'comb', active: stateIs(S_LOAD_KERNEL),
    values: (s) => `kernel words ${s.st.inp.k_count}/${s.sig.kernel_words}${s.sig.kernel_done ? ' → LOAD_IMAGE' : ''}`,
    why: 'LOAD_KERNEL: stay until every kernel word has arrived.' },
  { file: 'controller.v', anchor: 'S_LOAD_IMAGE:  if (image_done)', kind: 'comb', active: stateIs(S_LOAD_IMAGE),
    values: (s) => `image words ${s.st.inp.i_count}/${s.sig.image_words}${s.sig.image_done ? ' → COMPUTE' : ''}`,
    why: 'LOAD_IMAGE: stay until every image word has arrived and been written.' },
  { file: 'controller.v', anchor: 'S_COMPUTE:     if (seq_done)', kind: 'comb', active: stateIs(S_COMPUTE),
    values: (s) => `seq_done = ${s.st.ctrl.seq_done}${s.st.ctrl.seq_done ? ' → FINISH' : ''}`,
    why: 'COMPUTE: stay until the sequencer has issued the last command of the job.' },
  { file: 'controller.v', anchor: 'S_FINISH:      if (all_sent)', kind: 'comb', active: stateIs(S_FINISH),
    values: (s) => `words sent ${s.sig.words_sent}/${s.sig.total_words}${s.sig.all_sent ? ' → DONE' : ''}`,
    why: 'FINISH: the array is done; wait until the host has taken every output word.' },
  { file: 'controller.v', anchor: 'S_DONE:                         next_state = S_IDLE;', kind: 'comb', active: stateIs(S_DONE),
    values: () => 'done = 1 for this one cycle', why: 'DONE: pulse done for one cycle, then go back to IDLE.' },
  { file: 'controller.v', anchor: 'state <= next_state;', kind: 'edge',
    active: (s) => s.sig.next_state !== s.st.ctrl.state && !!s.inp.rst_n,
    values: (s) => `${STATE_NAMES[s.st.ctrl.state]} → ${STATE_NAMES[s.sig.next_state]}`,
    why: 'The state register takes the next phase on the rising edge.' },
  { file: 'controller.v', anchor: 'n     <= cfg_image_size;', kind: 'edge', active: (s) => !!s.sig.job_accept,
    values: (s) => `N = ${s.inp.cfg_image_size}, K = ${s.inp.cfg_kernel_size}, M = ${s.inp.cfg_scale}, s = ${s.inp.cfg_shift}`,
    why: 'The configuration is copied once, on the accepting edge; the host may change cfg_* afterwards.' },
  { file: 'controller.v', anchor: 'wire        room_ok  = (band_end <= room_end);', kind: 'comb',
    active: (s) => s.st.ctrl.state === S_COMPUTE && !!s.sig.band_start && !s.st.ctrl.seq_done,
    values: (s) => {
      const out = s.sig.wout * s.sig.wout
      const be = Math.min((s.st.ctrl.r0 + 8) * s.sig.wout, out), re = s.sig.words_sent * 4 + 1024
      return `band_end ${be} <= room_end ${re}: ${be <= re ? 'room, the band may start' : 'no room yet, wait'}`
    },
    why: 'A new band starts only if the circular output buffer (1024 pixels) has room for all its results.' },
  { file: 'controller.v', anchor: 'cmd_shift <= issue && is_shift;', kind: 'edge', active: (s) => !!s.sig.issue,
    values: (s) => `idx ${s.st.ctrl.idx}: shift = ${s.sig.is_shift}, mac = ${s.sig.is_mac}${s.sig.is_first ? ', first' : ''}${s.sig.is_last ? ', last' : ''}`,
    why: 'One command per cycle. idx 0 to 6 only shift (fill the row with pixels), idx 7 to K+6 shift and MAC, the rest is padding.' },
  { file: 'controller.v', anchor: 'cmd_row <= r0 + u;', kind: 'edge', active: (s) => !!s.sig.issue,
    values: (s) => `r0 + u = ${s.st.ctrl.r0} + ${s.st.ctrl.u} = ${s.st.ctrl.r0 + s.st.ctrl.u}`,
    why: 'The image row this command asks for (feeder i adds i to it).' },
  { file: 'controller.v', anchor: 'cmd_col <= c0 + idx;', kind: 'edge', active: (s) => !!s.sig.issue,
    values: (s) => `c0 + idx = ${s.st.ctrl.c0} + ${s.st.ctrl.idx} = ${s.st.ctrl.c0 + s.st.ctrl.idx}`,
    why: 'The image column this command asks for.' },
  { file: 'controller.v', anchor: "wi <= is_last ? 8'd0 : wi + 8'd1;", kind: 'edge', active: (s) => !!(s.sig.issue && s.sig.is_mac),
    values: (s) => `wi ${s.st.ctrl.wi} → ${s.sig.is_last ? 0 : s.st.ctrl.wi + 1}`,
    why: 'The weight index walks 0, 1, 2 ... K²-1 through the MACs of a tile, then restarts.' },
  { file: 'controller.v', anchor: 'tile_r0           <= r0;', kind: 'edge', active: (s) => !!(s.sig.issue && s.sig.is_last),
    values: (s) => `tile (${s.st.ctrl.r0}, ${s.st.ctrl.c0}) is finished`,
    why: 'The last MAC of a tile: tell the output writer where the coming results belong.' },
  { file: 'controller.v', anchor: "idx <= idx + 6'd1;", kind: 'edge', active: (s) => !!s.sig.issue && !lastIdx(s),
    values: (s) => `idx ${s.st.ctrl.idx} → ${s.st.ctrl.idx + 1}`, why: 'Next step of the kernel-row stream.' },
  { file: 'controller.v', anchor: "u <= u + 5'd1;", kind: 'edge', active: (s) => !!s.sig.issue && lastIdx(s) && !lastU(s),
    values: (s) => `kernel row ${s.st.ctrl.u} → ${s.st.ctrl.u + 1}`, why: 'The stream of one kernel row is over: next kernel row.' },
  { file: 'controller.v', anchor: "c0 <= c0 + 7'd8;", kind: 'edge', active: (s) => !!s.sig.issue && lastIdx(s) && lastU(s) && !s.sig.last_tile_in_band,
    values: (s) => `next tile: c0 ${s.st.ctrl.c0} → ${s.st.ctrl.c0 + 8}`, why: 'All K kernel rows done: the next tile to the right.' },
  { file: 'controller.v', anchor: "r0 <= r0 + 7'd8;", kind: 'edge', active: (s) => !!s.sig.issue && lastIdx(s) && lastU(s) && !!s.sig.last_tile_in_band,
    values: (s) => `next band: r0 ${s.st.ctrl.r0} → ${s.st.ctrl.r0 + 8}`, why: 'The last tile of the band: go down 8 output rows.' },
  { file: 'controller.v', anchor: "seq_done <= 1'b1;", kind: 'edge',
    active: (s) => !!s.sig.issue && lastIdx(s) && lastU(s) && !!s.sig.last_tile_in_band && !!s.sig.last_band,
    values: () => 'the last command of the job', why: 'Every command of the job has been issued.' },

  // ------------------------------------------------------------------ input_side.v
  { file: 'input_side.v', anchor: 'assign in_ready = (load_kernel && !kernel_done) || (load_image && !image_in);', kind: 'comb',
    active: (s) => !!s.sig.in_ready, values: (s) => `in_ready = 1, in_valid = ${s.inp.in_valid}${s.inp.in_valid ? ': a word moves' : ''}`,
    why: 'The chip takes input words only while loading, and only as many as the job needs.' },
  { file: 'input_side.v', anchor: 'assign k_wr_en   = take_k;', kind: 'comb', active: (s) => !!s.sig.take_k,
    values: (s) => `kernel word ${s.st.inp.k_count} → bank ${s.sig.k_wr_bank}, addr ${s.sig.k_wr_addr}`,
    why: 'Kernel words go straight into the kernel area of the output RAM.' },
  { file: 'input_side.v', anchor: 'wire        row_ends    = (left_in_row <= 7\'d4);', kind: 'comb', active: goImg,
    values: (s) => `row ${s.st.inp.row}, col ${s.st.inp.col}: ${(s.sig.n - s.st.inp.col) & 127} left, row_ends = ${s.sig.row_ends}`,
    why: 'Does the current image row end inside this input word?' },
  { file: 'input_side.v', anchor: 'assign ia_en   = take_i && !finished;', kind: 'comb', active: (s) => !!s.sig.ia_en,
    values: (s) => `bank ${s.sig.ia_bank}, addr ${s.sig.ia_addr}, mask ${s.sig.ia_mask.toString(2).padStart(4, '0')}, data ${hex(s.sig.ia_data)}`,
    why: 'Write A: the realigned word of the current row (bank = row mod 2).' },
  { file: 'input_side.v', anchor: 'assign ib_en   = pend_en;', kind: 'comb', active: (s) => !!s.sig.ib_en,
    values: (s) => `bank ${s.sig.ib_bank}, addr ${s.sig.ib_addr}, mask ${s.sig.ib_mask.toString(2).padStart(4, '0')}`,
    why: 'Write B: the short tail of a row, one cycle late so it never collides with write A.' },
  { file: 'input_side.v', anchor: "if (take_k) k_count <= k_count + 7'd1;", kind: 'edge', active: (s) => !!s.sig.take_k,
    values: (s) => `k_count ${s.st.inp.k_count} → ${s.st.inp.k_count + 1}`, why: 'Count kernel words.' },
  { file: 'input_side.v', anchor: "if (take_i) i_count <= i_count + 11'd1;", kind: 'edge', active: (s) => !!s.sig.take_i,
    values: (s) => `i_count ${s.st.inp.i_count} → ${s.st.inp.i_count + 1}`, why: 'Count image words.' },
  { file: 'input_side.v', anchor: "col <= col + 7'd4;", kind: 'edge', active: (s) => goImg(s) && !s.sig.row_ends,
    values: (s) => `col ${s.st.inp.col} → ${s.st.inp.col + 4}`, why: 'All 4 pixels belong to the current row.' },
  { file: 'input_side.v', anchor: "row <= row + 7'd1;", kind: 'edge',
    active: (s) => goImg(s) && !!s.sig.row_ends && s.st.inp.row !== ((s.sig.n - 1) & 127),
    values: (s) => `row ${s.st.inp.row} → ${s.st.inp.row + 1}, col → ${(4 - s.sig.m) & 7}`,
    why: 'The row ends inside this word; the remaining pixels start the next row.' },
  { file: 'input_side.v', anchor: "finished <= 1'b1;", kind: 'edge',
    active: (s) => goImg(s) && !!s.sig.row_ends && s.st.inp.row === ((s.sig.n - 1) & 127),
    values: () => 'the last image pixel', why: 'The last pixel of the image: padding bytes after it are dropped.' },
  { file: 'input_side.v', anchor: "pend_en <= take_i && !finished && row_ends && (bytes_now > 4'd4);", kind: 'edge',
    active: (s) => goImg(s) && !!s.sig.row_ends && s.sig.bytes_now > 4,
    values: (s) => `${s.sig.bytes_now} bytes for row ${s.st.inp.row}: the tail is written next cycle`,
    why: 'The end of a row can make two words for the same row; the second is written one cycle later.' },

  // ------------------------------------------------------------------ pixel_feeder.v (row of the focused PE)
  { file: 'pixel_feeder.v', anchor: "assign rd_en   = cmd_shift && (lane == 2'd0);", kind: 'comb',
    active: (s, f) => !!s.sig.fd_cmd_shift[row(f)],
    values: (s, f) => `feeder ${row(f)} asks ${px(s.sig.fd_ptag[row(f)])}, lane ${s.sig.fd_lane[row(f)]}: ${s.sig.px_rd_en[row(f)] ? 'read a new word' : 'the word is already here'}`,
    why: 'A new SRAM read is needed only every 4 pixels (lane 0 of a word).' },
  { file: 'pixel_feeder.v', anchor: "assign rd_addr = {image_row[6:1], 4'b0000} + cmd_col[6:2];", kind: 'comb',
    active: (s, f) => !!s.sig.px_rd_en[row(f)],
    values: (s, f) => `bank ${s.sig.px_rd_bank[row(f)]}, addr ${s.sig.px_rd_addr[row(f)]}`,
    why: 'Image row R lives in bank R mod 2 at (R / 2) × 16 + column / 4.' },
  { file: 'pixel_feeder.v', anchor: 'next_shift <= cmd_shift;', kind: 'edge', active: (s, f) => !!s.sig.fd_cmd_shift[row(f)],
    values: (s, f) => `to feeder ${row(f) + 1} next cycle`,
    why: 'The command moves on to the next feeder, one cycle later: this is how the skew is made.' },
  { file: 'pixel_feeder.v', anchor: 'word_q <= s1_bank ? dout_bank1 : dout_bank0;', kind: 'edge', active: (s, f) => !!s.st.fd.s1_read[row(f)],
    values: (s, f) => { const b = s.st.fd.s1_bank[row(f)]; const m = s.st.img[b]; return `bank ${b}: ${hex(row(f) < 4 ? m.dout0 : m.dout1)}` },
    why: 'Catch the SRAM word on the one edge where it is valid (one cycle after the read).' },
  { file: 'pixel_feeder.v', anchor: 'assign pixel = word_q[8*s2_lane +: 8];', kind: 'comb',
    active: (s, f) => !!s.sig.pe_shift_in[8 * row(f) + 7],
    values: (s, f) => `lane ${s.st.fd.s2_lane[row(f)]}: pixel = ${s.sig.feeder_px[row(f)]} = ${px(s.sig.feeder_ptag[row(f)])}`,
    why: 'Pick one byte of the word: the pixel entering PE(row, 7) on this edge.' },

  // ------------------------------------------------------------------ weight_feeder.v
  { file: 'weight_feeder.v', anchor: "assign rd_en   = cmd_mac && (cmd_wi[1:0] == 2'd0);", kind: 'comb', active: (s) => !!s.sig.cmd_mac,
    values: (s) => `wi = ${s.sig.cmd_wi}: ${s.sig.wt_rd_en ? `read kernel word ${s.sig.cmd_wi >> 2}` : 'the word is already here'}`,
    why: 'One kernel word holds 4 weights, so a read is needed every 4 MACs.' },
  { file: 'weight_feeder.v', anchor: 's1_mac    <= cmd_mac;', kind: 'edge', active: (s) => !!(s.sig.cmd_shift || s.sig.cmd_mac),
    values: () => 'the control bits wait one stage for their weight',
    why: 'The control bits are delayed by the same two cycles as the SRAM read, so weight and bits leave together.' },
  { file: 'weight_feeder.v', anchor: 'word_q <= s1_bank ? dout_bank1 : dout_bank0;', kind: 'edge', active: (s) => !!s.st.wf.s1_read,
    values: (s) => `kernel word ${hex(s.st.out[s.st.wf.s1_bank].dout1)}`, why: 'Catch the kernel word from the output RAM.' },
  { file: 'weight_feeder.v', anchor: 'assign tok_w = word_q[8*s2_lane +: 8];', kind: 'comb', active: (s) => !!s.sig.tok_mac,
    values: (s) => { const t = s.sig.tok_tag >= 0 ? unCmdTag(s.sig.tok_tag) : null; return `w = ${s.sig.tok_w}${t ? ` = W[${t.u}][${t.idx - 7}]` : ''}` },
    why: 'The weight of the token entering the top row.' },

  // ------------------------------------------------------------------ pe.v (the focused PE)
  { file: 'pe.v', anchor: 'wire [15:0] product  = x_q * w_q;', kind: 'comb', active: (s, f) => !!s.st.pe.mac_q[f.pe],
    values: (s, f) => `${s.st.pe.x_q[f.pe]} × ${s.st.pe.w_q[f.pe]} = ${s.sig.pe_product[f.pe]}`,
    why: 'The multiplier: pixel times weight, 8 bits × 8 bits = 16 bits.' },
  { file: 'pe.v', anchor: 'wire [23:0] acc_next = (first_q ? 24\'d0 : acc) + product;', kind: 'comb', active: (s, f) => !!s.st.pe.mac_q[f.pe],
    values: (s, f) => `${s.st.pe.first_q[f.pe] ? '0 (first)' : num(s.st.pe.acc[f.pe])} + ${s.sig.pe_product[f.pe]} = ${num(s.sig.pe_acc_next[f.pe])}`,
    why: 'The adder: the new running sum. The first MAC of a tile starts from 0.' },
  { file: 'pe.v', anchor: 'wire finish_tile = mac_q & last_q;', kind: 'comb', active: (s, f) => !!s.sig.pe_finish[f.pe],
    values: () => 'this is the last MAC of the tile', why: 'After this MAC the sum is complete.' },
  { file: 'pe.v', anchor: 'shift_q     <= shift_in;', kind: 'edge', active: (s, f) => !!(s.sig.pe_shift_in[f.pe] || s.sig.pe_mac_in[f.pe]),
    values: (s, f) => `token from above: shift ${s.sig.pe_shift_in[f.pe]}, mac ${s.sig.pe_mac_in[f.pe]}, first ${s.sig.pe_first_in[f.pe]}, last ${s.sig.pe_last_in[f.pe]}`,
    why: 'The token moves down one row per clock cycle.' },
  { file: 'pe.v', anchor: 'w_q <= w_in;', kind: 'edge', active: (s, f) => !!s.sig.pe_mac_in[f.pe],
    values: (s, f) => `w ← ${s.sig.pe_w_in[f.pe]}`, why: 'The weight travels with its token.' },
  { file: 'pe.v', anchor: 'x_q <= x_in;', kind: 'edge', active: (s, f) => !!s.sig.pe_shift_in[f.pe],
    values: (s, f) => `x ← ${s.sig.pe_x_in[f.pe]} = ${px(s.sig.pe_xtag_in[f.pe])} from the ${col(f) === 7 ? 'feeder' : 'right neighbour'}`,
    why: 'Shift: take the pixel of the right neighbour. The window slides one column.' },
  { file: 'pe.v', anchor: 'acc <= acc_next;', kind: 'edge', active: (s, f) => !!s.st.pe.mac_q[f.pe],
    values: (s, f) => `acc ${num(s.st.pe.acc[f.pe])} → ${num(s.sig.pe_acc_next[f.pe])}`,
    why: 'MAC: the running sum stays in the PE (output-stationary).' },
  { file: 'pe.v', anchor: "res_valid_q <= finish_tile ? 1'b1 : res_valid_in;", kind: 'edge',
    active: (s, f) => !!(s.sig.pe_finish[f.pe] || s.sig.pe_res_valid_in[f.pe]),
    values: (s, f) => (s.sig.pe_finish[f.pe] ? 'a result is born here' : 'a result arrives from below'),
    why: 'The valid bit of the result chain.' },
  { file: 'pe.v', anchor: 'res_q <= finish_tile ? acc_next : res_in;', kind: 'edge',
    active: (s, f) => !!(s.sig.pe_finish[f.pe] || s.sig.pe_res_valid_in[f.pe]),
    values: (s, f) => (s.sig.pe_finish[f.pe] ? `res ← ${num(s.sig.pe_acc_next[f.pe])} (the finished sum)` : `res ← ${num(s.sig.pe_res_in[f.pe])} from below`),
    why: 'Finished sums climb one row per cycle and leave from the top of the array.' },

  // ------------------------------------------------------------------ rescale.v (column of the focused PE)
  { file: 'rescale.v', anchor: 'product <= acc * scale;', kind: 'edge', active: (s) => !!s.sig.top_res_valid,
    values: (s, f) => `${num(s.sig.top_res[col(f)])} × ${s.sig.scale} = ${num(s.sig.top_res[col(f)] * s.sig.scale)}`,
    why: 'Stage 1: multiply the sum by M.' },
  { file: 'rescale.v', anchor: "pixel <= (rounded > 33'd255) ? 8'd255 : rounded[7:0];", kind: 'edge', active: (s, f) => !!s.st.rs.valid_1[col(f)],
    values: (s, f) => {
      const p = s.st.rs.product[col(f)], sh = s.sig.shift, half = sh ? 2 ** (sh - 1) : 0
      const r = Math.floor((p + half) / 2 ** sh)
      return `(${num(p)} + ${num(half)}) >> ${sh} = ${num(r)}${r > 255 ? ' → 255' : ''}`
    },
    why: 'Stage 2: round to nearest (add half, shift right by s) and clamp to 255.' },

  // ------------------------------------------------------------------ output_writer.v
  { file: 'output_writer.v', anchor: "assign wa_en   = row_valid ? (placed_mask[3:0] != 4'd0) : pend_en;", kind: 'comb', active: (s) => !!s.sig.wa_en,
    values: (s) => `${s.sig.row_valid ? 'cycle A' : 'cycle B'}: bank ${s.sig.wa_bank}, addr ${s.sig.wa_addr}, mask ${s.sig.wa_mask.toString(2).padStart(4, '0')}`,
    why: 'Channel A writes the first word a tile row touches, and the third one a cycle later.' },
  { file: 'output_writer.v', anchor: "assign wb_en   = row_valid && (placed_mask[7:4] != 4'd0);", kind: 'comb', active: (s) => !!s.sig.wb_en,
    values: (s) => `bank ${s.sig.wb_bank}, addr ${s.sig.wb_addr}, mask ${s.sig.wb_mask.toString(2).padStart(4, '0')}`,
    why: 'Channel B writes the second word, always in the other bank.' },
  { file: 'output_writer.v', anchor: "row_idx <= row_idx + 3'd1;", kind: 'edge', active: (s) => !!s.sig.row_valid,
    values: (s) => `output row ${s.sig.tile_r0 + s.st.wr.row_idx}, columns ${s.sig.tile_c0}..${s.sig.tile_c0 + 7}, q = ${s.sig.wr_q}`,
    why: 'Rows of a tile arrive in order 0 to 7; q = r × Wout + c is where they go in the stream.' },
  { file: 'output_writer.v', anchor: 'words_ready <= new_ready;', kind: 'edge', active: (s) => !!s.st.wr.ready_update,
    values: (s) => `words_ready ${s.sig.words_ready} → ${s.st.wr.new_ready}`,
    why: 'A band is complete: the output side may now send its words.' },

  // ------------------------------------------------------------------ output_side.v
  { file: 'output_side.v', anchor: 'assign rd_en   = active && (next_word < words_ready) && !in_flight', kind: 'comb',
    active: (s) => !!s.sig.out_active && s.st.os.next_word < s.sig.words_ready,
    values: (s) => s.sig.os_rd_en ? `read word ${s.st.os.next_word}` :
      s.st.os.in_flight ? 'wait: a read is in flight' : s.sig.os_port_taken ? 'wait: the weight feeder uses the bank' : 'wait: the host has not taken the last word',
    why: 'Read the next complete word, when the port and the output register are free.' },
  { file: 'output_side.v', anchor: "out_valid <= 1'b1;", kind: 'edge', active: (s) => !!s.st.os.in_flight,
    values: () => 'the word read last cycle is offered to the host', why: 'The SRAM answered: offer the word.' },
  { file: 'output_side.v', anchor: 'out_data <= dout & keep;', kind: 'edge', active: (s) => !!s.st.os.in_flight,
    values: (s) => `out_data ← ${hex(s.st.out[s.st.os.in_flight_bank].dout1)}`, why: 'Unused bytes of the last word are cleared.' },
  { file: 'output_side.v', anchor: "words_sent <= words_sent + 10'd1;", kind: 'edge', active: (s) => !!s.sig.os_transfer,
    values: (s) => `word ${s.sig.words_sent} taken by the host`, why: 'out_valid and out_ready are both 1: the word moves.' },

  // ------------------------------------------------------------------ image_ram.v / out_ram.v / conv_accel.v
  { file: 'image_ram.v', anchor: 'if (wa_en && wa_bank == b) begin', kind: 'comb', active: (s) => !!s.sig.ia_en,
    values: (s) => `bank ${s.sig.ia_bank} port 0 writes addr ${s.sig.ia_addr}`, why: 'Port 0 of a bank serves a write first.' },
  { file: 'image_ram.v', anchor: 'end else if (wb_en && wb_bank == b) begin', kind: 'comb', active: (s) => !!s.sig.ib_en && !(s.sig.ia_en && s.sig.ia_bank === s.sig.ib_bank),
    values: (s) => `bank ${s.sig.ib_bank} port 0 writes the tail`, why: 'Or the pending tail write.' },
  { file: 'image_ram.v', anchor: 'if (rd_en[f] && rd_bank[f] == b) begin', nth: 1, kind: 'comb',
    active: (s) => [0, 1, 2, 3].some((f) => s.sig.px_rd_en[f]),
    values: (s) => `feeders ${[0, 1, 2, 3].filter((f) => s.sig.px_rd_en[f]).join(', ')} read through port 0`,
    why: 'Feeders 0 to 3 read through port 0; they never read in the same cycle (each reads every 4 cycles, one cycle apart).' },
  { file: 'image_ram.v', anchor: 'if (rd_en[f] && rd_bank[f] == b) begin', nth: 2, kind: 'comb',
    active: (s) => [4, 5, 6, 7].some((f) => s.sig.px_rd_en[f]),
    values: (s) => `feeders ${[4, 5, 6, 7].filter((f) => s.sig.px_rd_en[f]).join(', ')} read through port 1`,
    why: 'Feeders 4 to 7 read through port 1, so feeders i and i + 4 can read together.' },
  { file: 'out_ram.v', anchor: 'if (wt_rd_en && wt_rd_bank == b) begin', kind: 'comb', active: (s) => !!s.sig.wt_rd_en,
    values: (s) => `bank ${s.sig.wt_rd_bank}: weight read, addr ${s.sig.wt_rd_addr}`, why: 'Port 1 serves the weight feeder first.' },
  { file: 'out_ram.v', anchor: 'end else if (os_rd_en && os_rd_bank == b) begin', kind: 'comb', active: (s) => !!s.sig.os_rd_en,
    values: (s) => `bank ${s.sig.os_rd_bank}: output read, addr ${s.sig.os_rd_addr}`, why: 'Otherwise the output side reads.' },
  { file: 'conv_accel.v', anchor: ".wa_en   (k_wr_en ? 1'b1      : wa_en),", kind: 'comb', active: (s) => !!(s.sig.k_wr_en || s.sig.wa_en),
    values: (s) => (s.sig.k_wr_en ? 'the kernel write uses port 0' : 'a result write uses port 0'),
    why: 'Port 0 of the output RAM is shared: kernel words while loading, results while computing.' },
]

// ------------------------------------------------------------------ line numbers
export interface PlacedProbe extends Probe { line: number }

function lineOf(file: string, anchor: string, nth = 1): number | undefined {
  const lines = (RTL[file] ?? '').split('\n')
  let seen = 0
  for (let i = 0; i < lines.length; i++)
    if (lines[i].includes(anchor) && ++seen === nth) return i + 1
  return undefined
}

let placed: Map<string, PlacedProbe[]> | null = null
/** Probes per file, with their line numbers (probes whose anchor is missing are dropped). */
export function probesByFile(): Map<string, PlacedProbe[]> {
  if (placed) return placed
  placed = new Map()
  for (const p of PROBES) {
    const line = lineOf(p.file, p.anchor, p.nth)
    if (line === undefined) continue
    placed.set(p.file, [...(placed.get(p.file) ?? []), { ...p, line }])
  }
  return placed
}

/** Anchors that are missing, or not unique when no nth is given (tests use this). */
export function brokenProbes(): string[] {
  const bad: string[] = []
  for (const p of PROBES) {
    const lines = (RTL[p.file] ?? '').split('\n').filter((l) => l.includes(p.anchor)).length
    if (lines === 0 || (p.nth === undefined && lines > 1) || (p.nth !== undefined && lines < p.nth)) bad.push(`${p.file}: ${p.anchor}`)
  }
  return bad
}

