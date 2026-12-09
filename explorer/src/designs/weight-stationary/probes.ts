// =============================================================================
// probes.ts - the weight-stationary RTL lines that "run" in a cycle (debugger view)
// =============================================================================
import type { Focus, Probe } from '../../explain/probes'
import { hex, num } from '../../ui/format'
import { unPosTag } from '../base/tags'
import { S_COMPUTE, S_FINISH, S_IDLE, S_LOAD_IMAGE, S_LOAD_KERNEL, type Snap as Snapshot } from './state'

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
  { file: 'controller.v', anchor: 'S_LOAD_KERNEL: if (kernel_done) next_state = S_LOAD_IMAGE;', kind: 'comb', active: is(S_LOAD_KERNEL),
    values: (s) => `kernel words ${s.st.inp.k_count}/${s.sig.kernel_words}`, why: 'The kernel goes into the output RAM first.' },
  { file: 'controller.v', anchor: 'S_LOAD_IMAGE:  if (image_done)  next_state = S_COMPUTE;', kind: 'comb', active: is(S_LOAD_IMAGE),
    values: (s) => `image words ${s.st.inp.i_count}/${s.sig.image_words}`, why: 'The whole image is stored before computing starts.' },
  { file: 'controller.v', anchor: 'S_COMPUTE:     if (seq_done)    next_state = S_FINISH;', kind: 'comb', active: is(S_COMPUTE),
    values: (s) => `next segment: rows from ${s.st.ctrl.nx_r}${s.sig.big ? `, chunk ${s.st.ctrl.nx_ci}` : ''}`, why: 'Segments run until every output row pair is done.' },
  { file: 'controller.v', anchor: 'S_FINISH:      if (all_sent)    next_state = S_DONE;', kind: 'comb', active: is(S_FINISH),
    values: (s) => `words sent ${s.sig.words_sent}/${s.sig.total_words}`, why: 'Wait until the host has every output word.' },
  { file: 'controller.v', anchor: 'wire [7:0] seg_len = (big && l_round < 8\'d88)  ? 8\'d88 :', kind: 'comb', active: is(S_COMPUTE),
    values: (s) => `segment length ${s.sig.seg_len} cycles (2 × (Wout + 7), rounded)`, why: 'A segment sends 2 × Wout psums, A and B alternating, plus the 7-step skew.' },
  { file: 'controller.v', anchor: 'wire        room_ok  = (band_end <= room_end);', kind: 'comb', active: (s) => is(S_COMPUTE)(s) && !!s.sig.seg_left,
    values: (s) => `pixels up to ${s.sig.band_end} ≤ sent + 1024 = ${s.sig.room_end}? ${s.sig.room_ok ? 'yes' : 'no, wait'}`,
    why: 'The circular output buffer holds 1024 pixels: a final segment waits until its rows fit.' },
  { file: 'controller.v', anchor: 'wire decide   = (state == S_COMPUTE) && !pending && !cur_open && (phase == 3\'d0) &&', kind: 'comb',
    active: (s) => !!s.sig.decide, values: (s) => `segment: rows ${s.st.ctrl.nx_r}.., chunk ${s.st.ctrl.nx_ci}; feeders start now`,
    why: 'The next segment is decided 16 cycles before its first psum, so the feeders can start early.' },
  { file: 'controller.v', anchor: 'wire       switch = pending && (pend_cnt == 5\'d0);', kind: 'comb', active: (s) => !!s.sig.switch,
    values: (s) => `segment rows ${s.st.ctrl.pd_r}.. becomes the current one`, why: 'The first psum of the new segment is sent now.' },
  { file: 'controller.v', anchor: 'cmd_v  <= s_v;', kind: 'edge', active: (s) => live(s) && !!s.sig.s_on,
    values: (s) => `stream ${s.sig.s_b ? 'B' : 'A'}, column ${s.sig.s_m}: ${s.sig.s_v ? 'a real output pixel' : 'outside the image'}`,
    why: 'One psum command per cycle; even steps are stream A, odd ones stream B.' },
  { file: 'controller.v', anchor: 'cmd_sw <= pending && (pend_cnt == 5\'d1);', kind: 'edge', active: (s) => live(s) && !!s.st.ctrl.pending && s.st.ctrl.pend_cnt === 1,
    values: () => 'the swap bit goes one slot ahead of the new chunk', why: 'Every PE swaps to its shadow weight exactly when the new chunk reaches it.' },
  { file: 'controller.v', anchor: 'wl_start <= (state == S_LOAD_KERNEL && kernel_done) || (switch && big);', kind: 'edge',
    active: (s) => live(s) && ((is(S_LOAD_KERNEL)(s) && !!s.sig.kernel_done) || (!!s.sig.switch && !!s.sig.big)),
    values: (s) => `load chunk ${is(S_LOAD_KERNEL)(s) ? 0 : (s.st.ctrl.pd_ci + 1) & 3}`, why: 'The next chunk\'s weights travel while the current one computes.' },
  { file: 'controller.v', anchor: 'nx_r  <= nx_r + r_step;', kind: 'edge', active: (s) => !!s.sig.decide && (!s.sig.big || s.st.ctrl.nx_ci === 3),
    values: (s) => `next rows ${s.st.ctrl.nx_r + (s.sig.split ? 4 : 2)}`, why: 'The next row pair (four rows in split mode) after the last chunk.' },
  // ------------------------------------------------------------------ input_side.v
  { file: 'input_side.v', anchor: 'assign in_ready = (load_kernel && !kernel_in) || (load_image && !image_in);', kind: 'comb',
    active: (s) => !!(s.sig.load_kernel || s.sig.load_image), values: (s) => `in_ready = ${s.sig.in_ready}, in_valid = ${s.inp.in_valid}`,
    why: 'Words are taken while the counts are not complete.' },
  { file: 'input_side.v', anchor: 'wire [8:0]  word_addr = load_kernel ? (9\'d128 + {4\'d0, row[3:1], col[3:2]})', kind: 'comb', active: (s) => !!s.sig.ia_en,
    values: (s) => `${s.sig.load_kernel ? 'kernel' : 'image'} row ${s.st.inp.row}, col ${s.st.inp.col}: bank ${s.sig.ia_bank}, addr ${s.sig.ia_addr}, data ${hex(s.sig.ia_data)}`,
    why: 'Kernel rows are 2 words each in the output RAM; image rows 16 words each in the image RAM.' },
  { file: 'input_side.v', anchor: 'wire   k2 = take_k && (k == 5\'d2);', kind: 'comb', active: (s) => !!s.sig.k2,
    values: () => 'K = 2: the one kernel word holds both kernel rows', why: 'Row 0 goes to bank 0 and row 1 to bank 1 in the same cycle.' },
  { file: 'input_side.v', anchor: 'assign ib_en   = k2 || pend_en;', kind: 'comb', active: (s) => !!s.sig.ib_en,
    values: (s) => `bank ${s.sig.ib_bank}, addr ${s.sig.ib_addr}`, why: 'Write B: the tail of a row, or the second kernel row for K = 2.' },
  { file: 'input_side.v', anchor: 'col <= col + 7\'d4;', kind: 'edge', active: (s) => !!s.sig.take_r && !s.st.inp.finished && !s.sig.row_ends && live(s),
    values: (s) => `col ${s.st.inp.col} → ${s.st.inp.col + 4}`, why: 'All 4 values belong to the current row.' },
  // ------------------------------------------------------------------ pixel_feeder.v
  { file: 'pixel_feeder.v', anchor: 'assign rd_en   = rd_a || rd_b;', kind: 'comb', active: (s, f) => !!s.sig.fd_active[row(f)],
    values: (s, f) => (s.sig.px_rd_en[row(f)] ? `read stream ${s.sig.fd_rd_b[row(f)] ? 'B' : 'A'}: image row ${s.sig.fd_img_row[row(f)]}, word ${s.sig.fd_word[row(f)]}` : `phase ${s.st.fd.tc[row(f)] & 7}: not this feeder's read phase`),
    why: 'Each feeder reads at its own two phases of every 8 cycles, so no two feeders share a port.' },
  { file: 'pixel_feeder.v', anchor: 'assign rd_addr = {img_row[5:1], word[3:0]};', kind: 'comb', active: (s, f) => !!s.sig.px_rd_en[row(f)],
    values: (s, f) => `bank ${s.sig.px_rd_bank[row(f)]}, addr ${s.sig.px_rd_addr[row(f)]}`, why: 'Image row R: bank R mod 2, 16 words per row.' },
  { file: 'pixel_feeder.v', anchor: 'tc <= 8\'d0;', kind: 'edge', active: (s, f) => !!s.sig.fd_st_in[row(f)] && live(s),
    values: (s, f) => `feeder ${row(f)} starts: image rows ${s.sig.fd_ra_in[row(f)] + row(f)}, ${s.sig.fd_ra_in[row(f)] + row(f) + 1}`,
    why: 'The start pulse reaches feeder i 8·i cycles after feeder 0.' },
  { file: 'pixel_feeder.v', anchor: 'pixel <= out_b ? cur_b[8*out_l +: 8] : cur_a[8*out_l +: 8];', kind: 'edge',
    active: (s, f) => !!s.sig.fd_active[row(f)] && ((s.st.fd.tc[row(f)] - 1) & 7) >> 1 !== 0,
    values: (s, f) => `stream ${(s.st.fd.tc[row(f)] - 1) & 1 ? 'B' : 'A'}, byte ${((s.st.fd.tc[row(f)] - 1) & 7) >> 1}`,
    why: 'A and B pixels alternate, matching the A and B psums.' },
  // ------------------------------------------------------------------ psum_feeder.v / weight_feeder.v
  { file: 'psum_feeder.v', anchor: 'assign rd_addr = 8\'d160 + {2\'d0, cmd_m};', kind: 'comb', active: (s) => !!s.sig.ps_rd_en,
    values: (s) => `stream ${s.sig.ps_rd_bank ? 'B' : 'A'}, column ${s.sig.cmd_m}: addr ${s.sig.ps_rd_addr}`, why: 'K > 8: the psum the previous chunk parked.' },
  { file: 'psum_feeder.v', anchor: 'p   <= d_rd ? (d_b ? dout_bank1[23:0] : dout_bank0[23:0]) : 24\'d0;', kind: 'edge', active: (s) => !!s.sig.cmd_v || !!s.st.pf.d_v,
    values: (s) => (s.st.pf.d_rd ? 'start from the parked psum' : 'start from 0'), why: 'The value entering snake position 0.' },
  { file: 'weight_feeder.v', anchor: 'assign rd_en   = want && !(psum_rd_en && psum_rd_bank == rd_u[0]);', kind: 'comb', active: (s) => !!s.sig.wt_want,
    values: (s) => (s.sig.wt_rd_en ? `kernel word: bank ${s.sig.wt_rd_bank}, addr ${s.sig.wt_rd_addr}` : 'the psum feeder has the port'),
    why: 'The psum feeder has priority on port 1.' },
  { file: 'weight_feeder.v', anchor: 'tok_tag <= {em_n, lane};', kind: 'edge', active: (s) => s.st.wf.cnt !== 0,
    values: (s) => `token w = ${(s.st.wf.b0 >>> (8 * s.st.wf.lane)) & 255}, for snake position ${(s.st.wf.em_n << 2) | s.st.wf.lane}`,
    why: 'The tag counts the hops left: a PE takes the token whose tag is 0.' },
  // ------------------------------------------------------------------ pe.v
  { file: 'pe.v', anchor: 'p_q   <= p_in + {8\'d0, product};', kind: 'edge', active: (s, f) => !!s.sig.pe_pv_in[f.pe],
    values: (s, f) => `${num(s.sig.pe_p_in[f.pe])} + ${s.st.pe.w_act[f.pe]} × ${s.st.pe.x_q[f.pe]} = ${num(s.sig.pe_p_next[f.pe])} (${out(s.sig.pe_ptag_in[f.pe])})`,
    why: 'MAC, then the psum moves on to the next snake position.' },
  { file: 'pe.v', anchor: 'x_q   <= x_in;', kind: 'edge', active: (s, f) => s.sig.pe_xtag_in[f.pe] >= 0 && !!s.sig.pe_pv_in[f.pe],
    values: (s, f) => `x ← ${s.sig.pe_x_in[f.pe]} = ${px(s.sig.pe_xtag_in[f.pe])}`, why: 'The pixel moves against the psums.' },
  { file: 'pe.v', anchor: 'if (mine)  w_sh  <= wt_in;', kind: 'edge', active: (s, f) => !!s.sig.pe_mine[f.pe],
    values: (s, f) => `w_sh ← ${s.sig.pe_wt_in[f.pe]}`, why: 'This weight token was meant for this PE: it stops here.' },
  { file: 'pe.v', anchor: 'if (sw_in) w_act <= w_sh;', kind: 'edge', active: (s, f) => !!s.sig.pe_sw_in[f.pe],
    values: (s, f) => `w_act ${s.st.pe.w_act[f.pe]} → ${s.st.pe.w_sh[f.pe]}`, why: 'The new chunk starts here with its own weight.' },
  // ------------------------------------------------------------------ output_writer.v / out_ram.v / output_side.v
  { file: 'output_writer.v', anchor: 'wire       ps_wr = pv1 && !pf1;', kind: 'comb', active: (s) => !!s.sig.out_pv,
    values: (s) => (s.sig.ps_wr ? `park the psum ${num(s.sig.out_p)} at ${160 + s.sig.me}` : `final sum ${num(s.sig.out_p)}: to the rescaler`),
    why: 'Psums of chunks 0..2 wait in the output RAM for the next chunk.' },
  { file: 'output_writer.v', anchor: 'wire        flush = px_v && (q[1:0] == 2\'d3 || eor);', kind: 'comb', active: (s) => s.sig.pk_px_v.some(Boolean),
    values: (s) => `packer ${[0, 1, 2, 3].filter((k) => s.sig.pk_px_v[k]).join(', ')}: ${[0, 1, 2, 3].some((k) => s.sig.pk_flush[k]) ? 'a word is complete' : 'collecting bytes'}`,
    why: 'A word is written when its 4th byte, or the row\'s last byte, arrives.' },
  { file: 'output_writer.v', anchor: 'words_ready <= rdy_new;', kind: 'edge', active: (s) => s.st.wr.rdy_cnt === 1 && live(s) && !(s.sig.load_kernel || s.sig.load_image),
    values: (s) => `words_ready ${s.sig.words_ready} → ${s.st.wr.rdy_new}`, why: 'Rows are complete: their words may be sent.' },
  { file: 'out_ram.v', anchor: 'if (ps_rd_en && ps_rd_bank == b) begin', kind: 'comb', active: (s) => !!(s.sig.ps_rd_en || s.sig.wt_rd_en || s.sig.os_rd_en),
    values: (s) => (s.sig.ps_rd_en ? 'port 1: psum feeder' : s.sig.wt_rd_en ? 'port 1: weight feeder' : 'port 1: output side'), why: 'Port 1 priority: psums, then weights, then output.' },
  { file: 'output_side.v', anchor: 'assign rd_en   = active && (next_word < words_ready) && !in_flight', kind: 'comb', active: (s) => !!s.sig.out_active,
    values: (s) => (s.sig.os_rd_en ? `read word ${s.st.os.next_word}` : `next word ${s.st.os.next_word}, ready ${s.sig.words_ready}`), why: 'Read a word when it is complete and out_data will be free.' },
  { file: 'output_side.v', anchor: 'words_sent <= words_sent + 10\'d1;', kind: 'edge', active: (s) => !!s.sig.os_transfer && !s.sig.job_accept && live(s),
    values: (s) => `word ${s.sig.words_sent} taken`, why: 'out_valid and out_ready are both 1.' },
]

OWN.push(
  { file: 'rescale.v', anchor: 'product <= acc * scale;', kind: 'edge', active: (s) => !!(s.sig.out_pv && s.sig.out_pf),
    values: (s) => `${num(s.sig.out_p)} × ${s.sig.scale}`, why: 'A final sum leaves the snake: multiply by M.' },
  { file: 'rescale.v', anchor: "pixel <= (rounded > 33'd255) ? 8'd255 : rounded[7:0];", kind: 'edge', active: (s) => !!s.st.rs.valid_1[1],
    values: (s) => `round(${num(s.st.rs.product[1])} / 2^${s.sig.shift})`, why: 'Shift right with rounding, clamp to 255.' },
)

export const PROBES: Probe[] = OWN as Probe[]
