// The base design's signals compared with its iverilog trace on every cycle.
import { vec, type Check } from '../check'
import type { Sig, State } from './state'

type Get = (st: State, g: Sig) => number | bigint
const c = (path: string, get: Get): Check => [path, get]

export const CHECKS: Check[] = [
  // top-level ports and wires
  c('ready', (_, g) => g.ready), c('done', (_, g) => g.done), c('in_ready', (_, g) => g.in_ready),
  c('out_valid', (_, g) => g.out_valid), c('out_data', (_, g) => g.out_data),
  c('job_accept', (_, g) => g.job_accept), c('load_kernel', (_, g) => g.load_kernel),
  c('load_image', (_, g) => g.load_image), c('out_active', (_, g) => g.out_active),
  c('n', (_, g) => g.n), c('k', (_, g) => g.k), c('scale', (_, g) => g.scale), c('shift', (_, g) => g.shift),
  c('wout', (_, g) => g.wout), c('kernel_words', (_, g) => g.kernel_words),
  c('image_words', (_, g) => g.image_words), c('total_words', (_, g) => g.total_words),
  c('last_word_bytes', (_, g) => g.last_word_bytes),
  c('kernel_done', (_, g) => g.kernel_done), c('image_done', (_, g) => g.image_done),
  c('words_sent', (_, g) => g.words_sent), c('all_sent', (_, g) => g.all_sent),
  c('cmd_shift', (_, g) => g.cmd_shift), c('cmd_mac', (_, g) => g.cmd_mac),
  c('cmd_first', (_, g) => g.cmd_first), c('cmd_last', (_, g) => g.cmd_last),
  c('cmd_wi', (_, g) => g.cmd_wi), c('cmd_row', (_, g) => g.cmd_row), c('cmd_col', (_, g) => g.cmd_col),
  c('tile_r0', (_, g) => g.tile_r0), c('tile_c0', (_, g) => g.tile_c0),
  c('tile_last_in_band', (_, g) => g.tile_last_in_band), c('tile_last_band', (_, g) => g.tile_last_band),
  c('k_wr_en', (_, g) => g.k_wr_en), c('k_wr_bank', (_, g) => g.k_wr_bank),
  c('k_wr_addr', (_, g) => g.k_wr_addr), c('k_wr_data', (_, g) => g.k_wr_data),
  c('ia_en', (_, g) => g.ia_en), c('ia_bank', (_, g) => g.ia_bank), c('ia_addr', (_, g) => g.ia_addr),
  c('ia_data', (_, g) => g.ia_data), c('ia_mask', (_, g) => g.ia_mask),
  c('ib_en', (_, g) => g.ib_en), c('ib_bank', (_, g) => g.ib_bank), c('ib_addr', (_, g) => g.ib_addr),
  c('ib_data', (_, g) => g.ib_data), c('ib_mask', (_, g) => g.ib_mask),
  c('px_rd_en', (_, g) => vec(g.px_rd_en, 1)), c('px_rd_bank', (_, g) => vec(g.px_rd_bank, 1)),
  c('px_rd_addr', (_, g) => vec(g.px_rd_addr, 9)), c('feeder_px', (_, g) => vec(g.feeder_px, 8)),
  c('wt_rd_en', (_, g) => g.wt_rd_en), c('wt_rd_bank', (_, g) => g.wt_rd_bank), c('wt_rd_addr', (_, g) => g.wt_rd_addr),
  c('tok_w', (_, g) => g.tok_w), c('tok_shift', (_, g) => g.tok_shift), c('tok_mac', (_, g) => g.tok_mac),
  c('tok_first', (_, g) => g.tok_first), c('tok_last', (_, g) => g.tok_last),
  c('top_res', (_, g) => vec(g.top_res, 24)), c('top_res_valid', (_, g) => g.top_res_valid),
  c('row_valid_col', (st) => vec(st.rs.valid_out, 1)), c('row_pixels', (_, g) => vec(g.row_pixels, 8)),
  c('wa_en', (_, g) => g.wa_en), c('wa_bank', (_, g) => g.wa_bank), c('wa_addr', (_, g) => g.wa_addr),
  c('wa_data', (_, g) => g.wa_data), c('wa_mask', (_, g) => g.wa_mask),
  c('wb_en', (_, g) => g.wb_en), c('wb_bank', (_, g) => g.wb_bank), c('wb_addr', (_, g) => g.wb_addr),
  c('wb_data', (_, g) => g.wb_data), c('wb_mask', (_, g) => g.wb_mask),
  c('words_ready', (_, g) => g.words_ready),
  c('os_rd_en', (_, g) => g.os_rd_en), c('os_rd_bank', (_, g) => g.os_rd_bank), c('os_rd_addr', (_, g) => g.os_rd_addr),
  // SRAM read data (X when no read: those cycles are skipped bit by bit)
  c('img_p0_bank0', (st) => st.img[0].dout0), c('img_p0_bank1', (st) => st.img[1].dout0),
  c('img_p1_bank0', (st) => st.img[0].dout1), c('img_p1_bank1', (st) => st.img[1].dout1),
  c('out_p1_bank0', (st) => st.out[0].dout1), c('out_p1_bank1', (st) => st.out[1].dout1),
  // controller internals
  c('u_ctrl.state', (st) => st.ctrl.state), c('u_ctrl.phase', (st) => st.ctrl.phase),
  c('u_ctrl.seq_done', (st) => st.ctrl.seq_done), c('u_ctrl.issue', (_, g) => g.issue),
  c('u_ctrl.r0', (st) => st.ctrl.r0), c('u_ctrl.c0', (st) => st.ctrl.c0),
  c('u_ctrl.u', (st) => st.ctrl.u), c('u_ctrl.idx', (st) => st.ctrl.idx), c('u_ctrl.wi', (st) => st.ctrl.wi),
  // input side, writer internals
  c('u_in.hold', (st) => st.inp.hold), c('u_in.row', (st) => st.inp.row), c('u_in.col', (st) => st.inp.col),
  c('u_writer.row_idx', (st) => st.wr.row_idx),
]
// every PE register
for (let i = 0; i < 8; i++)
  for (let j = 0; j < 8; j++) {
    const n = 8 * i + j
    const p = `u_array.row[${i}].col[${j}].u_pe`
    CHECKS.push(
      c(`${p}.acc`, (st) => st.pe.acc[n]), c(`${p}.x_q`, (st) => st.pe.x_q[n]), c(`${p}.w_q`, (st) => st.pe.w_q[n]),
      c(`${p}.res_q`, (st) => st.pe.res_q[n]), c(`${p}.res_valid_q`, (st) => st.pe.res_valid_q[n]),
      c(`${p}.mac_q`, (st) => st.pe.mac_q[n]), c(`${p}.shift_q`, (st) => st.pe.shift_q[n]),
    )
  }
for (let f = 0; f < 8; f++) CHECKS.push(c(`feeder[${f}].u_feeder.word_q`, (st) => st.fd.word_q[f]))
for (let j = 0; j < 8; j++) CHECKS.push(c(`rescaler[${j}].u_rescale.product`, (st) => st.rs.product[j]))
