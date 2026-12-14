// =============================================================================
// probes.ts - the ws-optimized RTL lines that "run" in a cycle (debugger view)
// =============================================================================
import type { Focus, Probe } from '../../explain/probes'
import { hex, num } from '../../ui/format'
import { unPosTag } from '../base/tags'
import { S_COMPUTE, S_FINISH, S_IDLE, S_LOAD_KERNEL, type Snap as Snapshot } from './state'
type P = Omit<Probe, 'active' | 'values'> & {
  active: (s: Snapshot, f: Focus) => boolean
  values?: (s: Snapshot, f: Focus) => string
}
const row = (f: Focus) => f.pe >> 3
const px = (t: number) => { if (t < 0) return '?'; const p = unPosTag(t); return `I[${p.r}][${p.c}]` }
const out = (t: number) => { if (t < 0) return 'no pixel'; const p = unPosTag(t); return `out[${p.r}][${p.c}]` }
const is = (st: number) => (s: Snapshot) => s.st.ctrl.state === st
const live = (s: Snapshot) => !!s.inp.rst_n

const OWN: P[] = [
  // ------------------------------------------------------------------ controller.v
  { file: 'controller.v', anchor: 'assign job_accept  = (state == S_IDLE) && ready && start;', kind: 'comb',
    active: (s) => is(S_IDLE)(s) && !!s.st.ctrl.ready, values: (s) => `ready = 1, start = ${s.inp.start}`,
    why: 'A job is accepted on the edge where start and ready are both 1.' },
  { file: 'controller.v', anchor: 'S_LOAD_KERNEL: if (kernel_done) next_state = S_COMPUTE;', kind: 'comb', active: is(S_LOAD_KERNEL),
    values: (s) => `kernel words ${s.st.inp.k_count}/${s.sig.kernel_words}`, why: 'Only the kernel is loaded before computing; the image streams in during COMPUTE.' },
  { file: 'controller.v', anchor: 'S_COMPUTE:     if (seq_done)    next_state = S_FINISH;', kind: 'comb', active: is(S_COMPUTE),
    values: (s) => `next segment: rows from ${s.st.ctrl.nx_r}${s.sig.big ? `, chunk ${s.st.ctrl.nx_ci}` : ''}; image rows written ${s.sig.rows_done}/${s.sig.n}`,
    why: 'Segments run until every output row pair is done.' },
  { file: 'controller.v', anchor: 'S_FINISH:      if (all_sent)    next_state = S_DONE;', kind: 'comb', active: is(S_FINISH),
    values: (s) => `words sent ${s.sig.words_sent}/${s.sig.total_words}`, why: 'Wait until the host has every output word.' },
  { file: 'controller.v', anchor: 'wire [7:0] seg_len = (big && l_round < 8\'d88)  ? 8\'d88 :', kind: 'comb', active: is(S_COMPUTE),
    values: (s) => `segment length ${s.sig.seg_len} cycles (2 × (Wout + 7), rounded)`, why: 'A segment sends 2 × Wout psums, A and B alternating, plus the 7-step skew.' },
  { file: 'controller.v', anchor: 'wire        room_ok  = (band_end <= room_end);', kind: 'comb', active: (s) => is(S_COMPUTE)(s) && !!s.sig.seg_left,
    values: (s) => `pixels up to ${s.sig.band_end} ≤ sent + ${s.sig.big ? 512 : 1024} = ${s.sig.room_end}? ${s.sig.room_ok ? 'yes' : 'no, wait'}`,
    why: 'The circular output buffer holds 1024 pixels (512 for K > 8): a final segment waits until its rows fit. pair_end is a running sum, so no multiplier sits on this path.' },
  { file: 'controller.v', anchor: 'wire       rows_ok   = ({1\'b0, rows_done} >= rows_cap);', kind: 'comb', active: (s) => is(S_COMPUTE)(s) && !!s.sig.seg_left,
    values: (s) => `needs image rows below ${s.sig.rows_need}, written ${s.sig.rows_done}: ${s.sig.rows_ok ? 'ready' : 'wait for the image'}`,
    why: 'The image streams in while the array computes: a segment starts only when every row it reads is in the ring.' },
  { file: 'controller.v', anchor: 'wire decide   = (state == S_COMPUTE) && !pending && !cur_open && (phase == 3\'d0) &&', kind: 'comb',
    active: (s) => !!s.sig.decide, values: (s) => `segment: rows ${s.st.ctrl.nx_r}.., chunk ${s.st.ctrl.nx_ci}; feeders start now`,
    why: 'The next segment is decided 16 cycles before its first psum, so the feeders can start early.' },
  { file: 'controller.v', anchor: 'free_row <= (seg_len >= 8\'d72) ? hist[13:7] :', kind: 'edge', active: (s) => is(S_COMPUTE)(s) && live(s),
    values: (s) => `free_row = ${s.st.ctrl.free_row}: rows below it may be overwritten`,
    why: 'The first row of the oldest segment whose feeders may still read. The input side writes row R only when R − free_row < 28.' },
  { file: 'controller.v', anchor: 'wire       switch = pending && (pend_cnt == 5\'d0);', kind: 'comb', active: (s) => !!s.sig.switch,
    values: (s) => `segment rows ${s.st.ctrl.pd_r}.. becomes the current one`, why: 'The first psum of the new segment is sent now.' },
  { file: 'controller.v', anchor: 'cmd_b <= s_b;', kind: 'edge', active: (s) => live(s) && !!s.sig.s_on,
    values: (s) => `stream ${s.sig.s_b ? 'B' : 'A'}, column ${s.sig.s_m}: ${s.sig.s_v ? 'a real output pixel' : 'outside the image'}`,
    why: 'One psum slot per cycle; even slots are stream A, odd ones stream B. No valid bit travels: the writer works it out.' },
  { file: 'controller.v', anchor: 'cmd_sw <= pending && (pend_cnt == 5\'d1);', kind: 'edge', active: (s) => live(s) && !!s.st.ctrl.pending && s.st.ctrl.pend_cnt === 1,
    values: () => 'the swap bit goes one slot ahead of the new segment', why: 'Every PE swaps to its shadow weight exactly when the new chunk reaches it; the writer uses the same bit to find slot 0.' },
  { file: 'controller.v', anchor: 'wl_start <= (state == S_LOAD_KERNEL && kernel_done) || (switch && big && seg_left);', kind: 'edge',
    active: (s) => live(s) && ((is(S_LOAD_KERNEL)(s) && !!s.sig.kernel_done) || (!!s.sig.switch && !!s.sig.big && !!s.sig.seg_left)),
    values: (s) => `load chunk ${is(S_LOAD_KERNEL)(s) ? 0 : (s.st.ctrl.pd_ci + 1) & 3}`, why: 'The next chunk\'s weights travel while the current one computes.' },
  { file: 'controller.v', anchor: 'pair_end <= pair_end + band_step;', kind: 'edge', active: (s) => !!s.sig.decide && (!s.sig.big || s.st.ctrl.nx_ci === 3),
    values: (s) => `next rows ${s.st.ctrl.nx_r + (s.sig.split ? 4 : 2)}, pair_end ${s.st.ctrl.pair_end} → ${s.st.ctrl.pair_end + s.sig.band_step}`,
    why: 'The next row pair (four rows in split mode) after the last chunk; the room check moves by r_step × Wout.' },
  // ------------------------------------------------------------------ input_side.v
  { file: 'input_side.v', anchor: 'assign in_ready = (load_kernel && !kernel_in) ||', kind: 'comb',
    active: (s) => !!(s.sig.load_kernel || (s.sig.load_image && !s.sig.image_in)),
    values: (s) => `in_ready = ${s.sig.in_ready}, in_valid = ${s.inp.in_valid}${s.sig.load_image && !s.sig.ring_ok ? ' (ring full)' : ''}${s.sig.load_image && !s.sig.port_ok ? ' (port 0 taken by a kernel read)' : ''}`,
    why: 'Words are taken while the counts are not complete, the ring has room, and the weight feeder leaves the row\'s bank.' },
  { file: 'input_side.v', anchor: 'wire        ring_ok = (ahead < 7\'d28);', kind: 'comb', active: (s) => !!s.sig.load_image && !s.sig.image_in,
    values: (s) => `row ${s.st.inp.row} − free_row ${s.sig.free_row} = ${s.sig.ahead} ${s.sig.ring_ok ? '< 28: room' : '≥ 28: wait'}`,
    why: 'The ring holds 28 rows: row R overwrites row R − 28, which must no longer be read.' },
  { file: 'input_side.v', anchor: 'wire [7:0]  word_addr = load_kernel ? (8\'d224 + {3\'d0, row[3:1], col[3:2]})', kind: 'comb', active: (s) => !!s.sig.ia_en,
    values: (s) => `${s.sig.load_kernel ? 'kernel' : 'image'} row ${s.st.inp.row}${s.sig.load_kernel ? '' : ` (slot ${s.st.inp.slot})`}, col ${s.st.inp.col}: bank ${s.sig.ia_bank}, addr ${s.sig.ia_addr}, data ${hex(s.sig.ia_data)}`,
    why: 'Kernel rows are 2 words each at 224..255; image rows 16 words each in ring slot R mod 28.' },
  { file: 'input_side.v', anchor: 'wire   k2 = take_k && (k == 5\'d2);', kind: 'comb', active: (s) => !!s.sig.k2,
    values: () => 'K = 2: the one kernel word holds both kernel rows', why: 'Row 0 goes to bank 0 and row 1 to bank 1 in the same cycle.' },
  { file: 'input_side.v', anchor: 'assign ib_en   = k2 || pend_en;', kind: 'comb', active: (s) => !!s.sig.ib_en,
    values: (s) => `bank ${s.sig.ib_bank}, addr ${s.sig.ib_addr}`, why: 'Write B: the tail of a row, or the second kernel row for K = 2. A tail cannot wait, so the weight feeder keeps off its bank.' },
  { file: 'input_side.v', anchor: 'col <= col + 7\'d4;', kind: 'edge', active: (s) => !!s.sig.take_r && !s.st.inp.finished && !s.sig.row_ends && live(s),
    values: (s) => `col ${s.st.inp.col} → ${s.st.inp.col + 4}`, why: 'All 4 values belong to the current row.' },
  { file: 'input_side.v', anchor: 'slot <= (slot == 5\'d27) ? 5\'d0 : slot + 5\'d1;', kind: 'edge',
    active: (s) => !!s.sig.take_r && !s.st.inp.finished && !!s.sig.row_ends && live(s),
    values: (s) => `row ${s.st.inp.row} ends; the next row goes to slot ${s.st.inp.slot === 27 ? 0 : s.st.inp.slot + 1}`, why: 'Ring slot = row mod 28.' },
  // ------------------------------------------------------------------ pixel_feeder.v
  { file: 'pixel_feeder.v', anchor: 'wire       rd      = (tc[7:3] != 5\'d31) && (tc[2:0] == PH);', kind: 'comb', active: (s, f) => !!s.sig.fd_active[row(f)],
    values: (s, f) => (s.sig.px_rd_en[row(f)] ? `read word ${s.sig.fd_word[row(f)]} of row ${s.sig.fd_row_b[row(f)]} (stream B)${s.sig.fd_head[row(f)] ? ` and row ${s.sig.fd_row_a[row(f)]} (stream A)` : ''}` : `phase ${s.st.fd.tc[row(f)] & 7}: feeder ${row(f)} reads at phase ${row(f)}`),
    why: 'Each feeder reads at its own phase of every 8 cycles, all through port 1, so the reads never collide.' },
  { file: 'pixel_feeder.v', anchor: 'assign rdb_addr = {slot_b[4:1], word[3:0]};', kind: 'comb', active: (s, f) => !!s.sig.px_rd_en[row(f)],
    values: (s, f) => `bank ${s.sig.px_rd_bank[row(f)]}, addr ${s.sig.px_rd_addr[row(f)]}`, why: 'Image row R: bank R mod 2, ring slot R mod 28, 16 words per row.' },
  { file: 'pixel_feeder.v', anchor: 'wire [31:0] new_a  = head ? nxt_a : chain_in;', kind: 'comb',
    active: (s, f) => !!s.sig.fd_active[row(f)] && ((s.st.fd.tc[row(f)] - 1) & 7) === 0,
    values: (s, f) => (s.sig.fd_head[row(f)] ? 'head of a chain: its own stream-A read' : `stream A = feeder ${row(f) - 1}'s stream-B word ${hex(s.sig.ch_word[row(f)])}`),
    why: 'Vertical reuse: stream B of row i is stream A of row i + 1, 8 cycles later, so only a chain head reads stream A.' },
  { file: 'pixel_feeder.v', anchor: 'tc <= 8\'d0;', kind: 'edge', active: (s, f) => !!s.sig.fd_st_in[row(f)] && live(s),
    values: (s, f) => `feeder ${row(f)} starts: image rows ${s.sig.fd_ra_in[row(f)] + row(f)}, ${s.sig.fd_ra_in[row(f)] + row(f) + 1}`,
    why: 'The start pulse reaches feeder i 8·i cycles after feeder 0.' },
  { file: 'pixel_feeder.v', anchor: 'pixel <= out_b ? cur_b[8*out_l +: 8] : cur_a[8*out_l +: 8];', kind: 'edge',
    active: (s, f) => !!s.sig.fd_active[row(f)] && ((s.st.fd.tc[row(f)] - 1) & 7) >> 1 !== 0,
    values: (s, f) => `stream ${(s.st.fd.tc[row(f)] - 1) & 1 ? 'B' : 'A'}, byte ${((s.st.fd.tc[row(f)] - 1) & 7) >> 1}`,
    why: 'A and B pixels alternate, matching the A and B psums.' },
  // ------------------------------------------------------------------ psum_feeder.v / weight_feeder.v
  { file: 'psum_feeder.v', anchor: 'assign rd_addr = {1\'b1, cmd_b, cmd_m};', kind: 'comb', active: (s) => !!s.sig.ps_rd_en,
    values: (s) => `stream ${s.sig.cmd_b ? 'B' : 'A'}, column ${s.sig.cmd_m}: addr ${s.sig.ps_rd_addr}`, why: 'K > 8: the psum the previous chunk parked, at 128 + 64b + m.' },
  { file: 'psum_feeder.v', anchor: 'p   <= d_rd ? dout[23:0] : 24\'d0;', kind: 'edge', active: (s) => !!s.sig.cmd_v || !!s.st.pf.d_v,
    values: (s) => (s.st.pf.d_rd ? 'start from the parked psum' : 'start from 0'), why: 'The value entering snake position 0.' },
  { file: 'weight_feeder.v', anchor: 'assign rd_en   = want && !(wr_busy && wr_busy_bank == rd_u[0]);', kind: 'comb', active: (s) => !!s.sig.wt_want,
    values: (s) => (s.sig.wt_rd_en ? `kernel word: bank ${s.sig.wt_rd_bank}, addr ${s.sig.wt_rd_addr}` : 'the input side writes a row tail into this bank'),
    why: 'Port 0 of the image RAM is shared: a row-tail write cannot wait, so the kernel read waits.' },
  { file: 'weight_feeder.v', anchor: 'tok_w   <= b0[8*lane +: 8];', kind: 'edge', active: (s) => s.st.wf.cnt !== 0,
    values: (s) => `token w = ${(s.st.wf.b0 >>> (8 * s.st.wf.lane)) & 255}`,
    why: 'Tokens leave in snake order; each PE keeps the first one that reaches it while its shadow register is free.' },
  // ------------------------------------------------------------------ pe.v
  { file: 'pe.v', anchor: 'p_q   <= p_in + {8\'d0, product};', kind: 'edge', active: (s, f) => !!s.sig.pe_pv_in[f.pe],
    values: (s, f) => `${num(s.sig.pe_p_in[f.pe])} + ${s.st.pe.w_act[f.pe]} × ${s.st.pe.x_q[f.pe]} = ${num(s.sig.pe_p_next[f.pe])} (${out(s.sig.pe_ptag_in[f.pe])})`,
    why: 'MAC, then the psum moves on to the next snake position.' },
  { file: 'pe.v', anchor: 'x_q   <= x_in;', kind: 'edge', active: (s, f) => s.sig.pe_xtag_in[f.pe] >= 0 && !!s.sig.pe_pv_in[f.pe],
    values: (s, f) => `x ← ${s.sig.pe_x_in[f.pe]} = ${px(s.sig.pe_xtag_in[f.pe])}`, why: 'The pixel moves against the psums.' },
  { file: 'pe.v', anchor: 'if (mine)  w_sh  <= wt_in;', kind: 'edge', active: (s, f) => !!s.sig.pe_mine[f.pe],
    values: (s, f) => `w_sh ← ${s.sig.pe_wt_in[f.pe]}`, why: 'The shadow register was free: this PE keeps the first token that reaches it.' },
  { file: 'pe.v', anchor: 'wv_q <= wv_in && full;', kind: 'edge', active: (s, f) => !!s.sig.pe_wv_in[f.pe] && !s.sig.pe_mine[f.pe],
    values: (s, f) => `token w = ${s.sig.pe_wt_in[f.pe]} passes on`, why: 'The shadow register is full, so the token travels to the next PE.' },
  { file: 'pe.v', anchor: 'if (sw_in) w_act <= w_sh;', kind: 'edge', active: (s, f) => !!s.sig.pe_sw_in[f.pe],
    values: (s, f) => `w_act ${s.st.pe.w_act[f.pe]} → ${s.st.pe.w_sh[f.pe]}`, why: 'The new chunk starts here with its own weight; the shadow register is free again.' },
  // ------------------------------------------------------------------ output_writer.v / out_ram.v / output_side.v
  { file: 'output_writer.v', anchor: 'xj <= 8\'d0;', kind: 'edge', active: (s) => !!s.sig.out_sw && live(s),
    values: (s) => `segment rows ${s.st.wr.nr}..${s.sig.big ? `, chunk ${s.st.wr.nci}` : ''} starts leaving the snake`,
    why: 'The swap bit leaving position 63 marks slot 0 of the next segment; the writer then counts the slots itself.' },
  { file: 'output_writer.v', anchor: 'wire       ps_wr = pv1 && !pf1;', kind: 'comb', active: (s) => !!s.sig.pv1,
    values: (s) => (s.sig.ps_wr ? `park the psum ${num(s.sig.out_p)} at ${128 + (s.sig.parity << 6) + s.sig.me}` : `final sum ${num(s.sig.out_p)}: to the rescaler`),
    why: 'Psums of chunks 0..2 wait in the output RAM for the next chunk.' },
  { file: 'output_writer.v', anchor: 'wire        flush = px_v && (q[1:0] == 2\'d3 || eor);', kind: 'comb', active: (s) => s.sig.pk_px_v.some(Boolean),
    values: (s) => `packer ${[0, 1, 2, 3].filter((k) => s.sig.pk_px_v[k]).join(', ')}: ${[0, 1, 2, 3].some((k) => s.sig.pk_flush[k]) ? 'a word is complete' : 'collecting bytes'}`,
    why: 'A word is written when its 4th byte, or the row\'s last byte, arrives.' },
  { file: 'output_writer.v', anchor: 'wire [1:0] gsel   = (!v23 || (v01 && ao01 >= ao23)) ? o01 : o23;', kind: 'comb', active: (s) => !!s.sig.g_any,
    values: (s) => `stream ${s.sig.gsel} writes word ${s.st.wr.pk[s.sig.gsel].pnd_w} (waited ${s.st.wr.age[s.sig.gsel]} cycles)`,
    why: 'One write channel: the oldest pending word goes first, so no stream overwrites a word not yet written.' },
  { file: 'output_writer.v', anchor: 'words_ready <= rdy_new;', kind: 'edge', active: (s) => s.st.wr.rdy_cnt === 1 && live(s) && !s.sig.init,
    values: (s) => `words_ready ${s.sig.words_ready} → ${s.st.wr.rdy_new}`, why: 'Rows are complete: their words may be sent.' },
  { file: 'out_ram.v', anchor: 'wire [7:0]  p1_addr = ps_rd_en ? ps_rd_addr : os_rd_addr;', kind: 'comb', active: (s) => !!(s.sig.ps_rd_en || s.sig.os_rd_en),
    values: (s) => (s.sig.ps_rd_en ? 'port 1: psum feeder' : 'port 1: output side'), why: 'Port 1 priority: psums first, then output words.' },
  { file: 'output_side.v', anchor: 'assign rd_en   = active && (next_word < words_ready) && (occupied < 2\'d2) && !port_taken;', kind: 'comb', active: (s) => !!s.sig.out_active,
    values: (s) => (s.sig.os_rd_en ? `read word ${s.st.os.next_word}` : `next word ${s.st.os.next_word}, ready ${s.sig.words_ready}, slots used ${s.sig.occupied}`),
    why: 'One read per cycle while a word is complete and out_data or the skid register will be free.' },
  { file: 'output_side.v', anchor: 'skid_valid <= 1\'b1;', kind: 'edge', active: (s) => !!s.st.os.in_flight && !s.sig.head_free && live(s),
    values: () => 'the arriving word waits in the skid register', why: 'The host did not take out_data: the second slot keeps the stream at full speed.' },
  { file: 'output_side.v', anchor: 'words_sent <= words_sent + 10\'d1;', kind: 'edge', active: (s) => !!s.sig.os_transfer && !s.sig.job_accept && live(s),
    values: (s) => `word ${s.sig.words_sent} taken`, why: 'out_valid and out_ready are both 1.' },
]

OWN.push(
  { file: 'rescale.v', anchor: 'product <= acc * scale;', kind: 'edge', active: (s) => !!(s.sig.pv1 && s.sig.pf1),
    values: (s) => `${num(s.sig.out_p)} × ${s.sig.scale}`, why: 'A final sum leaves the snake: multiply by M.' },
  { file: 'rescale.v', anchor: "pixel <= (rounded > 33'd255) ? 8'd255 : rounded[7:0];", kind: 'edge', active: (s) => !!s.st.rs.valid_1[1],
    values: (s) => `round(${num(s.st.rs.product[1])} / 2^${s.sig.shift})`, why: 'Shift right with rounding, clamp to 255.' },
)

export const PROBES: Probe[] = OWN as Probe[]
