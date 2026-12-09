// The weight-stationary design's signals compared with its iverilog trace on every cycle.
import { vec, type Check } from '../check'
import type { Sig, State } from './state'

type Get = (st: State, g: Sig) => number | bigint
const c = (path: string, get: Get): Check => [path, get]
const w = (name: keyof Sig) => c(name, (_, g) => g[name] as number)

export const CHECKS: Check[] = [
  ...(['ready', 'done', 'in_ready', 'out_valid', 'out_data', 'job_accept', 'n', 'k', 'scale', 'shift', 'wout',
    'kernel_words', 'image_words', 'total_words', 'last_word_bytes', 'load_kernel', 'load_image', 'out_active',
    'kernel_done', 'image_done', 'words_sent', 'all_sent', 'wl_start', 'wl_ci', 'wl_busy', 'fd_start', 'fd_ra',
    'fd_v0w', 'cmd_v', 'cmd_v2', 'cmd_b', 'cmd_m', 'cmd_rd', 'cmd_f', 'cmd_sw', 'parity', 'split',
    'ia_en', 'ia_bank', 'ia_addr', 'ia_data', 'ia_mask', 'ib_en', 'ib_bank', 'ib_addr', 'ib_data', 'ib_mask',
    'in_p', 'in_pv', 'in_pf', 'in_sw', 'in2_pv', 'ps_rd_en', 'ps_rd_bank', 'ps_rd_addr',
    'wt_rd_en', 'wt_rd_bank', 'wt_rd_addr', 'tok_w', 'tok_tag', 'tok_v',
    'mid_p', 'mid_pv', 'mid_pf', 'out_p', 'out_pv', 'out_pf',
    'c0_en', 'c0_addr', 'c0_data', 'c0_mask', 'c1_en', 'c1_addr', 'c1_data', 'c1_mask', 'words_ready',
    'os_rd_en', 'os_rd_bank', 'os_rd_addr', 'port_busy',
  ] as const).map(w),
  c('px_rd_en', (_, g) => vec(g.px_rd_en, 1)), c('px_rd_bank', (_, g) => vec(g.px_rd_bank, 1)),
  c('px_rd_addr', (_, g) => vec(g.px_rd_addr, 9)), c('feeder_px', (_, g) => vec(g.feeder_px, 8)),
  c('img_p0_bank0', (st) => st.imgq.p0_dout[0]), c('img_p0_bank1', (st) => st.imgq.p0_dout[1]),
  c('img_p1_bank0', (st) => st.imgq.p1_dout[0]), c('img_p1_bank1', (st) => st.imgq.p1_dout[1]),
  c('out_p1_bank0', (st) => st.out[0].dout1), c('out_p1_bank1', (st) => st.out[1].dout1),
  c('u_ctrl.state', (st) => st.ctrl.state), c('u_ctrl.phase', (st) => st.ctrl.phase),
  c('u_ctrl.nx_r', (st) => st.ctrl.nx_r), c('u_ctrl.nx_ci', (st) => st.ctrl.nx_ci),
  c('u_ctrl.pending', (st) => st.ctrl.pending), c('u_ctrl.cur_valid', (st) => st.ctrl.cur_valid),
  c('u_ctrl.j', (st) => st.ctrl.j), c('u_ctrl.decide', (_, g) => g.decide), c('u_ctrl.wl_quiet', (st) => st.ctrl.wl_quiet),
  c('u_in.hold', (st) => st.inp.hold), c('u_in.row', (st) => st.inp.row), c('u_in.col', (st) => st.inp.col),
  c('u_wfeed.cnt', (st) => st.wf.cnt), c('u_wfeed.rd_n', (st) => st.wf.rd_n), c('u_wfeed.b0', (st) => st.wf.b0),
  c('u_writer.rdy_new', (st) => st.wr.rdy_new), c('u_writer.me_a', (st) => st.wr.me_a), c('u_writer.me_b', (st) => st.wr.me_b),
  c('u_writer.u_rescale0.product', (st) => st.rs.product[0]), c('u_writer.u_rescale1.product', (st) => st.rs.product[1]),
]
for (let i = 0; i < 8; i++)
  for (let p = 0; p < 8; p++) {
    const S = 8 * i + p
    const pp = `u_array.row[${i}].pos[${p}].u_pe`
    CHECKS.push(
      c(`${pp}.p_q`, (st) => st.pe.p_q[S]), c(`${pp}.x_q`, (st) => st.pe.x_q[S]), c(`${pp}.pv_q`, (st) => st.pe.pv_q[S]),
      c(`${pp}.w_act`, (st) => st.pe.w_act[S]), c(`${pp}.w_sh`, (st) => st.pe.w_sh[S]), c(`${pp}.wv_q`, (st) => st.pe.wv_q[S]),
    )
  }
for (let f = 0; f < 8; f++) CHECKS.push(c(`feeder[${f}].u_feeder.tc`, (st) => st.fd.tc[f]), c(`feeder[${f}].u_feeder.nxt_a`, (st) => st.fd.nxt_a[f]))
for (let k = 0; k < 4; k++) CHECKS.push(c(`u_writer.stream[${k}].u_pack.q`, (st) => st.wr.pk[k].q), c(`u_writer.stream[${k}].u_pack.pnd_v`, (st) => st.wr.pk[k].pnd_v))
