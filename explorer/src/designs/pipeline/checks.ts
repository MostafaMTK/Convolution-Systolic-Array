// The pipeline design's signals compared with its iverilog trace on every cycle.
import { vec, type Check } from '../check'
import type { Sig, State } from './state'

type Get = (st: State, g: Sig) => number | bigint
const c = (path: string, get: Get): Check => [path, get]
const w = (name: keyof Sig) => c(name, (_, g) => g[name] as number)

export const CHECKS: Check[] = [
  // top-level ports and wires
  ...(['ready', 'done', 'in_ready', 'out_valid', 'out_data', 'job_accept', 'load_kernel', 'load_image',
    'l_n', 'l_kernel_words', 'l_image_words', 'l_slot', 'c_slot', 'kernel_done', 'image_done',
    'img_free_all', 'img_rel_row',
    'cmd_shift', 'cmd_mac', 'cmd_first', 'cmd_last', 'cmd_wi', 'cmd_row', 'cmd_col',
    'tile_r0', 'tile_c0', 'tile_last_in_band', 'tile_last_band',
    'tile_wout', 'tile_total', 'tile_base', 'tile_scale', 'tile_shift',
    'q_push', 'q_end', 'q_last_bytes', 'sent_abs', 'words_ready', 'img_busy',
    'k_wr_en', 'k_wr_bank', 'k_wr_addr', 'k_wr_data',
    'ia_en', 'ia_bank', 'ia_addr', 'ia_data', 'ia_mask', 'ib_en', 'ib_bank', 'ib_addr', 'ib_data', 'ib_mask',
    'wt_rd_en', 'wt_rd_bank', 'wt_rd_addr', 'tok_w', 'tok_shift', 'tok_mac', 'tok_first', 'tok_last',
    'top_res_valid', 'wa_en', 'wa_bank', 'wa_addr', 'wa_data', 'wa_mask',
    'wb_en', 'wb_bank', 'wb_addr', 'wb_data', 'wb_mask', 'os_rd_en', 'os_rd_bank', 'os_rd_addr',
  ] as const).map(w),
  c('px_rd_en', (_, g) => vec(g.px_rd_en, 1)), c('px_rd_bank', (_, g) => vec(g.px_rd_bank, 1)),
  c('px_rd_addr', (_, g) => vec(g.px_rd_addr, 9)), c('feeder_px', (_, g) => vec(g.feeder_px, 8)),
  c('top_res', (_, g) => vec(g.top_res, 24)),
  c('row_valid_col', (st) => vec(st.rs.valid_out, 1)), c('row_pixels', (_, g) => vec(g.row_pixels, 8)),
  c('img_p0_bank0', (st) => st.img[0].dout0), c('img_p0_bank1', (st) => st.img[1].dout0),
  c('img_p1_bank0', (st) => st.img[0].dout1), c('img_p1_bank1', (st) => st.img[1].dout1),
  c('out_p1_bank0', (st) => st.out[0].dout1), c('out_p1_bank1', (st) => st.out[1].dout1),
  // controller internals
  c('u_ctrl.fstate', (st) => st.ctrl.fstate), c('u_ctrl.cstate', (st) => st.ctrl.cstate),
  c('u_ctrl.phase', (st) => st.ctrl.phase), c('u_ctrl.seq_done', (st) => st.ctrl.seq_done),
  c('u_ctrl.issue', (_, g) => g.issue), c('u_ctrl.take', (_, g) => g.take), c('u_ctrl.room_ok', (_, g) => g.room_ok),
  c('u_ctrl.o_count', (st) => st.ctrl.o_count), c('u_ctrl.next_base', (st) => st.ctrl.next_base),
  c('u_ctrl.c_base', (st) => st.ctrl.c_base), c('u_ctrl.c_n', (st) => st.ctrl.n), c('u_ctrl.c_k', (st) => st.ctrl.k),
  c('u_ctrl.rel_wait', (st) => st.ctrl.rel_wait), c('u_ctrl.flush', (st) => st.ctrl.flush),
  c('u_ctrl.r0', (st) => st.ctrl.r0), c('u_ctrl.c0', (st) => st.ctrl.c0),
  c('u_ctrl.u', (st) => st.ctrl.u), c('u_ctrl.idx', (st) => st.ctrl.idx), c('u_ctrl.wi', (st) => st.ctrl.wi),
  // input side, writer, output side internals
  c('u_in.hold', (st) => st.inp.hold), c('u_in.row', (st) => st.inp.row), c('u_in.col', (st) => st.inp.col),
  c('u_in.pend_en', (st) => st.inp.pend_en),
  c('u_writer.row_idx', (st) => st.wr.row_idx),
  c('u_out.next_word', (st) => st.os.next_word), c('u_out.q_count', (st) => st.os.q_count),
  c('u_out.e0_end', (st) => st.os.e0_end), c('u_out.e1_end', (st) => st.os.e1_end),
  c('u_out.in_flight', (st) => st.os.in_flight),
]
for (let i = 0; i < 8; i++)
  for (let j = 0; j < 8; j++) {
    const n = 8 * i + j
    const p = `u_array.row[${i}].col[${j}].u_pe`
    CHECKS.push(
      c(`${p}.acc`, (st) => st.pe.acc[n]), c(`${p}.x_q`, (st) => st.pe.x_q[n]), c(`${p}.w_q`, (st) => st.pe.w_q[n]),
      c(`${p}.res_q`, (st) => st.pe.res_q[n]), c(`${p}.res_valid_q`, (st) => st.pe.res_valid_q[n]),
    )
  }
for (let f = 0; f < 8; f++) CHECKS.push(c(`feeder[${f}].u_feeder.word_q`, (st) => st.fd.word_q[f]))
for (let j = 0; j < 8; j++) CHECKS.push(c(`rescaler[${j}].u_rescale.product`, (st) => st.rs.product[j]))
