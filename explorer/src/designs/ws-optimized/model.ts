// =============================================================================
// model.ts - cycle-accurate model of designs/ws-optimized/rtl
// =============================================================================
// One section per RTL file; masks follow the Verilog widths. See state.ts for the dataflow
// and the changes against weight-stationary.
// =============================================================================
import { b, byteOf, idlePort, pack4, sramEdge, shr32 } from '../../sim/sram'
import { posTag } from '../base/tags'
import { type Inputs, type Sig, type State, S_COMPUTE, S_DONE, S_FINISH, S_IDLE, S_LOAD_KERNEL } from './state'

export function newSig(): Sig {
  const u8 = (n: number) => new Uint8Array(n)
  const g: Record<string, unknown> = {}
  const nums = `ready done job_accept load_kernel load_image out_active n k scale shift wout kernel_words image_words
    total_words last_word_bytes out_pixels next_state init big split seg_len seg_left nx_final band_step band_end room_end
    room_ok rows_need rows_ok free_row cur_open wl_ok decide seq_done switch s_r s_ci s_j s_on s_b s_m s_v s_v2 parity
    wl_start wl_ci fd_start fd_ra fd_v0w cmd_b cmd_m cmd_rd cmd_sw cmd_v cmd_v2 cmd_f cmd_tag cmd_tag2
    in_ready kernel_in image_in kernel_done image_done ahead ring_ok port_ok rows_done take_k take_i take_r k2
    row_ends m bytes_now held word_addr ia_en ia_bank ia_addr ia_data ia_mask ib_en ib_bank ib_addr ib_data ib_mask
    pend_busy pend_busy_bank img_p1_bank0 img_p1_bank1 wt_dout ps_rd_en ps_rd_addr in_p in_sw in_pv in_pf in2_pv
    wl_busy wt_rd_en wt_rd_bank wt_rd_addr wt_want wt_masked wt_push wt_pop tok_w tok_v
    mid_p out_p out_sw mid_pv mid_pf out_pv out_pf
    w_last xm col_ok row0 row1 pv0 pv1 pf1 me ps_wr step rv0 rv1 rp0 rp1 gsel g_any grant
    c_en c_addr c_data c_mask cmax words_ready
    port_busy os_rd_en os_rd_addr os_transfer occupied head_free out_p1_dout words_sent all_sent out_valid out_data`
  for (const k of nums.split(/\s+/)) if (k) g[k] = 0
  Object.assign(g, {
    combined: [0, 0, 0, 0, 0, 0, 0],
    fd_st_in: u8(8), fd_ra_in: u8(8), fd_v0w_in: u8(8), fd_head: u8(8), fd_active: u8(8),
    fd_row_a: u8(8), fd_row_b: u8(8), fd_word: u8(8), fd_masked_a: new Uint32Array(8), fd_masked_b: new Uint32Array(8),
    px_rd_en: u8(10), px_rd_bank: u8(10), px_rd_addr: new Uint16Array(10), feeder_px: u8(8), ch_word: new Uint32Array(9),
    img_p0: [idlePort(), idlePort()], img_p1: [idlePort(), idlePort()],
    pe_x_in: u8(64), pe_p_in: new Uint32Array(64), pe_sw_in: u8(64), pe_wt_in: u8(64), pe_wv_in: u8(64),
    pe_mine: u8(64), pe_product: new Uint32Array(64), pe_p_next: new Uint32Array(64),
    pe_pv_in: u8(64), pe_pf_in: u8(64), pe_xtag_in: new Int32Array(64), pe_ptag_in: new Int32Array(64), pe_ci_in: u8(64),
    pk_px_v: u8(4), pk_eor: u8(4), pk_cand: new Uint16Array(4), pk_flush: u8(4), pk_dnew: new Uint32Array(4), pk_mnew: u8(4),
    out_p0: idlePort(), out_p1: idlePort(),
  })
  return g as unknown as Sig
}

const clear = (p: { csb: number; web: number; mask: number; addr: number; din: number }) => {
  p.csb = 1; p.web = 1; p.mask = 0; p.addr = 0; p.din = 0
}
/** R mod 28 for R < 84 (pixel_feeder.v slot_of) */
const slotOf = (r: number) => (r >= 56 ? r - 56 : r >= 28 ? r - 28 : r) & 31

// =============================================================================
// COMB
// =============================================================================
export function comb(st: State, inp: Inputs, g: Sig): Sig {
  const c = st.ctrl, ii = st.inp, fd = st.fd, wf = st.wf, pf = st.pf, pe = st.pe, wr = st.wr, os = st.os

  // ---------------------------------------------------------------- controller.v (outputs, numbers)
  g.job_accept  = b(c.state === S_IDLE && c.ready && inp.start)
  g.load_kernel = b(c.state === S_LOAD_KERNEL)
  g.load_image  = b(c.state === S_COMPUTE)
  g.out_active  = b(c.state === S_COMPUTE || c.state === S_FINISH)
  g.done        = b(c.state === S_DONE)
  g.ready = c.ready
  g.n = c.n; g.k = c.k; g.scale = c.scale; g.shift = c.shift
  g.wout = c.wout_r; g.kernel_words = c.kernel_words_r; g.image_words = c.image_words_r
  g.total_words = c.total_words_r; g.out_pixels = c.out_pixels; g.last_word_bytes = c.out_pixels & 3
  g.big = b(c.k > 8); g.split = b(c.k <= 4)
  const r_step = g.split ? 4 : 2
  const l_raw = (g.wout + 7 + 3) & 0xfc
  const l_round = ((l_raw & 127) << 1) & 255
  g.seg_len = g.big && l_round < 88 ? 88 : !g.big && l_round < 24 ? 24 : l_round
  g.parity = c.phase & 1
  g.seg_left = b(c.nx_r < g.wout)
  g.nx_final = b(!g.big || c.nx_ci === 3)
  g.band_step = (g.split ? g.wout << 2 : g.wout << 1) & 8191
  g.band_end = c.pair_end > c.out_pixels ? c.out_pixels : c.pair_end
  g.words_sent = os.words_sent
  g.all_sent = b(os.words_sent === g.total_words)
  g.room_end = ((os.words_sent << 2) + (g.big ? 512 : 1024)) & 8191
  g.room_ok = b(g.band_end <= g.room_end)
  g.cur_open = b(c.cur_valid && c.j < ((g.seg_len - 17) & 255))
  g.init = b(g.load_kernel || c.settle !== 0)
  g.free_row = c.free_row

  // ---------------------------------------------------------------- weight_feeder.v (read request, busy)
  g.pend_busy = ii.pend_en; g.pend_busy_bank = ii.pend_bank
  g.wt_dout = st.imgq.wt_dout
  {
    const rd_u = (wf.u0 + (((((wf.rd_n >> 3) & 1) & (g.split ? 0 : 1)) << 2) | ((wf.rd_n >> 1) & 3))) & 15
    const rd_j = (wf.v0w + (wf.rd_n & 1)) & 3
    g.wt_want = b(!(wf.rd_n & 16) && wf.cnt + wf.s1_v + wf.s2_v < 2)
    g.wt_rd_bank = rd_u & 1
    g.wt_rd_addr = (224 + ((((rd_u >> 1) & 7) << 2) | rd_j)) & 255
    g.wt_rd_en = b(g.wt_want && !(ii.pend_en && ii.pend_bank === (rd_u & 1)))
    const s2_u = (wf.u0 + (((((wf.s2_n >> 3) & 1) & (g.split ? 0 : 1)) << 2) | ((wf.s2_n >> 1) & 3))) & 15
    const s2_v0 = ((wf.v0w << 2) + ((wf.s2_n & 1) << 2)) & 31
    let mk = 0
    for (let l = 0; l < 4; l++) if (s2_u < c.k && s2_v0 + l < c.k) mk |= byteOf(g.wt_dout, l) << (8 * l)
    g.wt_masked = mk >>> 0
    g.wt_push = wf.s2_v
    g.wt_pop = b(wf.cnt !== 0 && wf.lane === 3)
    g.wl_busy = b(!(wf.rd_n & 16) || wf.s1_v || wf.s2_v || wf.cnt !== 0)
    g.tok_w = wf.tok_w; g.tok_v = wf.tok_v
  }

  // ---------------------------------------------------------------- input_side.v
  g.kernel_in = b(ii.k_count === g.kernel_words)
  g.image_in = b(ii.i_count === g.image_words)
  g.ahead = (ii.row - c.free_row) & 127
  g.ring_ok = b(g.ahead < 28)
  g.port_ok = b(!(g.wt_rd_en && g.wt_rd_bank === (ii.row & 1)))
  g.in_ready = b((g.load_kernel && !g.kernel_in) || (g.load_image && !g.image_in && g.ring_ok && g.port_ok))
  const take = inp.in_valid && g.in_ready
  g.take_k = b(take && g.load_kernel); g.take_i = b(take && g.load_image); g.take_r = b(g.take_k || g.take_i)
  const len = g.load_kernel ? c.k : c.n
  g.held = ii.col & 3
  const left_in_row = (len - ii.col) & 127
  g.row_ends = b(left_in_row <= 4)
  g.m = g.row_ends ? left_in_row & 7 : 4
  g.bytes_now = (g.held + g.m) & 15
  for (let k = 0; k < 7; k++) {
    const s = k - g.held
    g.combined[k] = (s >= 0 && s < 4 ? byteOf(inp.in_data, s) : 0) | (k < 3 ? byteOf(ii.hold, k) : 0)
  }
  g.word_addr = g.load_kernel ? (224 + ((((ii.row >> 1) & 7) << 2) | ((ii.col >> 2) & 3))) & 255
                              : ((((ii.slot >> 1) & 15) << 4) | ((ii.col >> 2) & 15)) & 255
  g.k2 = b(g.take_k && c.k === 2)
  g.ia_en = b(g.take_r && !ii.finished)
  g.ia_bank = g.k2 ? 0 : ii.row & 1
  g.ia_addr = g.k2 ? 224 : g.word_addr
  g.ia_data = g.k2 ? inp.in_data >>> 0 : pack4(g.combined, 0)
  g.ia_mask = g.k2 ? 0b0011 : g.bytes_now >= 4 ? 0b1111 : g.bytes_now === 3 ? 0b0111 : g.bytes_now === 2 ? 0b0011 : 0b0001
  g.ib_en = b(g.k2 || ii.pend_en)
  g.ib_bank = g.k2 ? 1 : ii.pend_bank
  g.ib_addr = g.k2 ? 224 : ii.pend_addr
  g.ib_data = g.k2 ? (inp.in_data >>> 16) & 0xffff : ii.pend_data
  g.ib_mask = g.k2 ? 0b0011 : ii.pend_mask
  g.kernel_done = b(g.kernel_in && !ii.pend_en)
  g.image_done = b(g.image_in && !ii.pend_en)
  g.rows_done = (ii.finished ? (ii.pend_en ? c.n - 1 : c.n) : (ii.pend_en ? ii.row - 1 : ii.row)) & 127

  // ---------------------------------------------------------------- controller.v (sequencer)
  g.wl_ok = b(!g.wl_busy && !c.wl_start && (!g.split || c.wl_quiet >= 40))
  g.rows_need = (c.nx_r + (g.big && c.nx_ci & 2 ? 8 : 0) + (g.split ? 7 : 9)) & 255
  const rows_cap = g.rows_need > c.n ? c.n : g.rows_need
  g.rows_ok = b(g.rows_done >= rows_cap)
  g.decide = b(c.state === S_COMPUTE && !c.pending && !g.cur_open && c.phase === 0 &&
    g.seg_left && g.wl_ok && g.rows_ok && (!g.nx_final || g.room_ok))
  g.seq_done = b(!g.seg_left && !c.pending && (!c.cur_valid || c.j >= g.seg_len))
  g.switch = b(c.pending && c.pend_cnt === 0)
  g.s_r = g.switch ? c.pd_r : c.cur_r
  g.s_ci = g.switch ? c.pd_ci : c.cur_ci
  g.s_j = g.switch ? 0 : c.j
  g.s_on = b(g.switch || (c.cur_valid && c.j < g.seg_len))
  g.s_b = g.s_j & 1
  g.s_m = (g.s_j >> 1) & 127
  g.s_v = b(g.s_on && g.s_m < g.wout && (!g.s_b || ((g.s_r + 1) & 127) < g.wout))
  g.s_v2 = b(g.s_on && g.split && g.s_m < g.wout && ((g.s_r + 2 + g.s_b) & 127) < g.wout)
  g.wl_start = c.wl_start; g.wl_ci = c.wl_ci; g.fd_start = c.fd_start; g.fd_ra = c.fd_ra; g.fd_v0w = c.fd_v0w
  g.cmd_b = c.cmd_b; g.cmd_m = c.cmd_m; g.cmd_rd = c.cmd_rd; g.cmd_sw = c.cmd_sw
  g.cmd_v = c.cmd_v; g.cmd_v2 = c.cmd_v2; g.cmd_f = c.cmd_f; g.cmd_tag = c.cmd_tag; g.cmd_tag2 = c.cmd_tag2
  let ns = c.state
  switch (c.state) {
    case S_IDLE:        if (g.job_accept)  ns = S_LOAD_KERNEL; break
    case S_LOAD_KERNEL: if (g.kernel_done) ns = S_COMPUTE; break
    case S_COMPUTE:     if (g.seq_done)    ns = S_FINISH; break
    case S_FINISH:      if (g.all_sent)    ns = S_DONE; break
    case S_DONE:        ns = S_IDLE; break
    default:            ns = S_IDLE
  }
  g.next_state = ns

  // ---------------------------------------------------------------- pixel_feeder.v x 8 (+ the chain)
  g.img_p1_bank0 = st.imgq.p1_dout[0]; g.img_p1_bank1 = st.imgq.p1_dout[1]
  g.ch_word[0] = 0
  for (let f = 0; f < 8; f++) {
    const mid = f === 4 && g.split
    g.fd_st_in[f] = f === 0 || mid ? c.fd_start : (fd.dly[f - 1] >> 7) & 1
    g.fd_ra_in[f] = f === 0 ? c.fd_ra : mid ? (c.fd_ra - 2) & 127 : fd.ra_q[f - 1]
    g.fd_v0w_in[f] = f === 0 || mid ? c.fd_v0w : fd.v0w_q[f - 1]
    g.fd_head[f] = f === 0 ? 1 : f === 4 ? g.split : 0
    g.ch_word[f + 1] = fd.cur_b[f]
    const tc = fd.tc[f]
    const active = (tc >> 3) !== 31
    const rd = active && (tc & 7) === f
    g.fd_active[f] = b(active)
    const row_a = (fd.ra_q[f] + f) & 127, row_b = (row_a + 1) & 127
    const word = (fd.v0w_q[f] + (tc >> 3)) & 63
    g.fd_row_a[f] = row_a; g.fd_row_b[f] = row_b; g.fd_word[f] = word
    g.px_rd_en[f] = b(rd)
    g.px_rd_bank[f] = row_b & 1
    g.px_rd_addr[f] = (((slotOf(row_b) >> 1) & 15) << 4) | (word & 15)
    const q = f === 0 ? 8 : f === 4 ? 9 : -1
    if (q >= 0) {
      g.px_rd_en[q] = b(rd && g.fd_head[f])
      g.px_rd_bank[q] = row_a & 1
      g.px_rd_addr[q] = (((slotOf(row_a) >> 1) & 15) << 4) | (word & 15)
    }
    const dout_b = fd.s2_bnk[f] ? g.img_p1_bank1 : g.img_p1_bank0
    const dout_a = fd.s2_bnk[f] ? g.img_p1_bank0 : g.img_p1_bank1
    let ma = 0, mb = 0
    for (let l = 0; l < 4; l++) {
      const colOk = fd.s2_col[f] + l < c.n
      if (fd.s2_okb[f] && colOk) mb |= byteOf(dout_b, l) << (8 * l)
      if (fd.s2_oka[f] && colOk) ma |= byteOf(dout_a, l) << (8 * l)
    }
    g.fd_masked_a[f] = ma >>> 0; g.fd_masked_b[f] = mb >>> 0
    g.feeder_px[f] = fd.pixel[f]
  }

  // ---------------------------------------------------------------- image_ram.v
  for (let bk = 0; bk < 2; bk++) {
    const p0 = g.img_p0[bk], p1 = g.img_p1[bk]
    clear(p0); clear(p1)
    if (g.ia_en && g.ia_bank === bk) { p0.csb = 0; p0.web = 0; p0.addr = g.ia_addr; p0.din = g.ia_data; p0.mask = g.ia_mask }
    else if (g.ib_en && g.ib_bank === bk) { p0.csb = 0; p0.web = 0; p0.addr = g.ib_addr; p0.din = g.ib_data; p0.mask = g.ib_mask }
    else if (g.wt_rd_en && g.wt_rd_bank === bk) { p0.csb = 0; p0.addr = g.wt_rd_addr }
    for (let q = 0; q < 10; q++) if (g.px_rd_en[q] && g.px_rd_bank[q] === bk) { p1.csb = 0; p1.addr = g.px_rd_addr[q] }
  }

  // ---------------------------------------------------------------- psum_feeder.v
  g.ps_rd_en = c.cmd_rd; g.ps_rd_addr = (128 | (c.cmd_b << 6) | c.cmd_m) & 255
  g.in_p = pf.p; g.in_sw = pf.sw
  g.in_pv = pf.pv; g.in_pf = pf.pf; g.in2_pv = pf.pv2

  // ---------------------------------------------------------------- pe_array.v / pe.v
  for (let S = 0; S < 64; S++) {
    const p = S & 7, i = S >> 3
    if (p === 7) { g.pe_x_in[S] = g.feeder_px[i]; g.pe_xtag_in[S] = fd.pixel_tag[i] }
    else { g.pe_x_in[S] = pe.x_q[S + 1]; g.pe_xtag_in[S] = pe.x_tag[S + 1] }
    if (S === 0) {
      g.pe_p_in[S] = pf.p; g.pe_sw_in[S] = pf.sw; g.pe_wt_in[S] = wf.tok_w; g.pe_wv_in[S] = wf.tok_v
      g.pe_pv_in[S] = pf.pv; g.pe_pf_in[S] = pf.pf; g.pe_ptag_in[S] = pf.p_tag; g.pe_ci_in[S] = wf.tok_ci
    } else {
      const a = S - 1
      if (S === 32 && g.split) {
        g.pe_p_in[S] = 0; g.pe_sw_in[S] = pf.sw
        g.pe_pv_in[S] = pf.pv2; g.pe_pf_in[S] = pf.pf; g.pe_ptag_in[S] = pf.p_tag2
      } else {
        g.pe_p_in[S] = pe.p_q[a]; g.pe_sw_in[S] = pe.sw_q[a]
        g.pe_pv_in[S] = pe.pv_q[a]; g.pe_pf_in[S] = pe.pf_q[a]; g.pe_ptag_in[S] = pe.p_tag[a]
      }
      g.pe_wt_in[S] = pe.wt_q[a]; g.pe_wv_in[S] = pe.wv_q[a]; g.pe_ci_in[S] = pe.wt_ci[a]
    }
    g.pe_mine[S] = b(g.pe_wv_in[S] && !pe.full[S])
    g.pe_product[S] = pe.w_act[S] * pe.x_q[S]
    g.pe_p_next[S] = (g.pe_p_in[S] + g.pe_product[S]) & 0xffffff
  }
  g.mid_p = pe.p_q[31]; g.out_p = pe.p_q[63]; g.out_sw = pe.sw_q[63]
  g.mid_pv = pe.pv_q[31]; g.mid_pf = pe.pf_q[31]; g.out_pv = pe.pv_q[63]; g.out_pf = pe.pf_q[63]

  // ---------------------------------------------------------------- output_writer.v
  {
    g.w_last = (g.wout - 1) & 63
    g.xm = (wr.xj >> 1) & 127
    g.col_ok = b(g.xm < g.wout)
    g.row1 = (wr.xr + (g.split ? 2 : 0) + (wr.xj & 1)) & 127
    g.row0 = (wr.xr + (wr.xj & 1)) & 127
    g.pv1 = b(g.col_ok && g.row1 < g.wout)
    g.pv0 = b(g.col_ok && g.row0 < g.wout)
    g.pf1 = b(!g.big || wr.xci === 3)
    g.me = g.parity ? wr.me_b : wr.me_a
    g.ps_wr = b(g.pv1 && !g.pf1)
    g.rv0 = st.rs.valid_out[0]; g.rv1 = st.rs.valid_out[1]; g.rp0 = st.rs.pixel[0]; g.rp1 = st.rs.pixel[1]
    g.step = (g.split ? g.wout * 2 + g.wout + 1 : g.wout + 1) & 4095
    let cmax = 0
    for (let k = 0; k < 4; k++) {
      const q = wr.pk[k]
      const px_v = b((k < 2 ? g.rv0 : g.rv1) && wr.b2 === (k % 2))
      const px = k < 2 ? g.rp0 : g.rp1
      g.pk_px_v[k] = px_v
      const eor = b(px_v && q.mw === g.w_last)
      const last = q.q + 1 === wr.out_pixels
      const q1 = (q.q + 1) & 4095
      g.pk_eor[k] = eor
      g.pk_cand[k] = !eor ? 0 : last ? g.total_words : (q1 >> 2) & 1023
      g.pk_flush[k] = b(px_v && ((q.q & 3) === 3 || eor))
      g.pk_dnew[k] = (q.asm_d | (px << (8 * (q.q & 3)))) >>> 0
      g.pk_mnew[k] = (q.asm_m | (1 << (q.q & 3))) & 15
      if (g.pk_cand[k] > cmax) cmax = g.pk_cand[k]
    }
    g.cmax = cmax
    const v = wr.pk.map((q) => q.pnd_v), age = wr.age
    const o01 = !v[1] || (v[0] && age[0] >= age[1]) ? 0 : 1
    const o23 = !v[3] || (v[2] && age[2] >= age[3]) ? 2 : 3
    const v01 = v[0] || v[1], v23 = v[2] || v[3]
    g.gsel = !v23 || (v01 && age[o01] >= age[o23]) ? o01 : o23
    g.g_any = b((v[0] || v[1] || v[2] || v[3]) && !g.ps_wr)
    g.grant = g.g_any << g.gsel
    const ps_addr = (128 | (g.parity << 6) | g.me) & 255
    const sel = wr.pk[g.gsel]
    g.c_en = b(g.ps_wr || g.g_any)
    g.c_addr = g.ps_wr ? ps_addr : g.big ? sel.pnd_w & 127 : sel.pnd_w & 255
    g.c_data = g.ps_wr ? g.out_p : sel.pnd_d
    g.c_mask = g.ps_wr ? 15 : sel.pnd_m
    g.words_ready = wr.words_ready
  }

  // ---------------------------------------------------------------- output_side.v
  g.port_busy = g.ps_rd_en
  g.out_p1_dout = st.out.dout1
  g.out_valid = os.out_valid; g.out_data = os.out_data
  g.os_transfer = b(os.out_valid && inp.out_ready)
  g.occupied = (os.out_valid + os.skid_valid + os.in_flight - g.os_transfer) & 3
  g.os_rd_en = b(g.out_active && os.next_word < wr.words_ready && g.occupied < 2 && !g.port_busy)
  g.os_rd_addr = g.big ? os.next_word & 127 : os.next_word & 255
  g.head_free = b(!os.out_valid || (g.os_transfer && !os.skid_valid))

  // ---------------------------------------------------------------- out_ram.v
  {
    const p0 = g.out_p0, p1 = g.out_p1
    clear(p0); clear(p1)
    if (g.c_en) { p0.csb = 0; p0.web = 0; p0.addr = g.c_addr; p0.din = g.c_data; p0.mask = g.c_mask }
    if (g.ps_rd_en || g.os_rd_en) { p1.csb = 0; p1.addr = g.ps_rd_en ? g.ps_rd_addr : g.os_rd_addr }
  }
  return g
}

// =============================================================================
// TICK
// =============================================================================
export function tick(st: State, inp: Inputs, g: Sig): void {
  const rst = !inp.rst_n
  const c = st.ctrl

  // ---------------------------------------------------------------- controller.v
  {
    const { pending, pend_cnt, pd_r, pd_ci, nx_r, nx_ci, j, state, hist, settle, wout_r, out_pixels, n, k } = c
    if (g.job_accept) {
      c.n = inp.cfg_image_size & 127; c.k = inp.cfg_kernel_size & 31
      c.scale = inp.cfg_scale & 255; c.shift = inp.cfg_shift & 31
      const ck = inp.cfg_kernel_size & 31, cn = inp.cfg_image_size & 127
      c.kernel_words_r = (((ck * ck + 3) & 511) >> 2) & 127
      c.image_words_r = (((cn * cn + 3) & 8191) >> 2) & 2047
    }
    c.wout_r = (n - k + 1) & 127
    c.out_pixels = (wout_r * wout_r) & 4095
    c.total_words_r = (((out_pixels + 3) & 4095) >> 2) & 1023
    // free rows
    if (g.job_accept) c.hist = 0
    else if (g.decide) c.hist = (((hist & 0x1fffff) << 7) | nx_r) >>> 0
    c.free_row = (g.seg_len >= 72 ? hist >> 7 : g.seg_len >= 40 ? hist >> 14 : hist >> 21) & 127
    // settle
    if (rst) c.settle = 0
    else if (g.job_accept) c.settle = 6
    else if (settle !== 0) c.settle = settle - 1

    if (g.wl_busy || c.wl_start) c.wl_quiet = 0
    else if (c.wl_quiet !== 63) c.wl_quiet = (c.wl_quiet + 1) & 63
    c.cmd_b = g.s_b; c.cmd_m = g.s_m & 63
    if (state !== S_COMPUTE) c.pair_end = g.band_step
    if (g.job_accept) { c.nx_r = 0; c.nx_ci = 0; c.j = 0 }
    else {
      if (g.decide) {
        c.pend_cnt = 16; c.pd_r = nx_r; c.pd_ci = nx_ci
        c.fd_ra = (nx_r + (g.big && nx_ci & 2 ? 8 : 0)) & 127
        c.fd_v0w = g.big && nx_ci & 1 ? 2 : 0
        if (g.big && nx_ci !== 3) c.nx_ci = (nx_ci + 1) & 3
        else {
          c.nx_ci = 0; c.nx_r = (nx_r + (g.split ? 4 : 2)) & 127
          c.pair_end = (c.pair_end + g.band_step) & 8191
        }
      } else if (pending && pend_cnt !== 0) c.pend_cnt = (pend_cnt - 1) & 31
      if (g.switch) { c.cur_r = pd_r; c.cur_ci = pd_ci; c.j = 1; c.wl_ci = (pd_ci + 1) & 3 }
      else if (j !== 255) c.j = (j + 1) & 255
    }
    if (state === S_LOAD_KERNEL) c.wl_ci = 0
    if (rst) {
      c.state = S_IDLE; c.ready = 0
      c.phase = 0; c.pending = 0; c.cur_valid = 0; c.fd_start = 0; c.wl_start = 0; c.cmd_rd = 0; c.cmd_sw = 0
      c.cmd_v = 0; c.cmd_v2 = 0; c.cmd_f = 0; c.cmd_tag = -1; c.cmd_tag2 = -1
    } else {
      c.state = g.next_state
      c.ready = b(g.next_state === S_IDLE)
      c.phase = (c.phase + 1) & 7
      c.cmd_rd = b(g.s_v && g.big && g.s_ci !== 0)
      c.cmd_sw = b(pending && pend_cnt === 1)
      c.fd_start = g.decide
      c.wl_start = b((state === S_LOAD_KERNEL && g.kernel_done) || (g.switch && g.big && g.seg_left))
      if (g.job_accept) { c.pending = 0; c.cur_valid = 0 }
      else if (g.decide) c.pending = 1
      else if (g.switch) { c.pending = 0; c.cur_valid = 1 }
      // shadow: what the slot carries
      c.cmd_v = g.s_v; c.cmd_v2 = g.s_v2
      c.cmd_f = b(!g.big || g.s_ci === 3)
      c.cmd_tag = g.s_v ? posTag((g.s_r + g.s_b) & 127, g.s_m) : -1
      c.cmd_tag2 = g.s_v2 ? posTag((g.s_r + 2 + g.s_b) & 127, g.s_m) : -1
    }
  }

  // ---------------------------------------------------------------- input_side.v
  {
    const ii = st.inp
    const go = g.take_r && !ii.finished
    if (go) {
      ii.pend_bank = ii.row & 1
      ii.pend_addr = (g.word_addr + 1) & 255
      ii.pend_data = g.combined[4] | (g.combined[5] << 8) | (g.combined[6] << 16)
      ii.pend_mask = g.bytes_now === 7 ? 0b0111 : g.bytes_now === 6 ? 0b0011 : 0b0001
    }
    if (rst || g.job_accept || (g.load_kernel && g.kernel_done)) {
      ii.k_count = 0; ii.i_count = 0; ii.row = 0; ii.slot = 0; ii.col = 0; ii.finished = 0; ii.pend_en = 0; ii.hold = 0
    } else {
      if (g.take_k) ii.k_count = (ii.k_count + 1) & 127
      if (g.take_i) ii.i_count = (ii.i_count + 1) & 2047
      ii.pend_en = b(go && g.row_ends && g.bytes_now > 4 && !g.k2)
      if (go) {
        ii.hold = g.row_ends ? shr32(inp.in_data >>> 0, 8 * g.m) & 0xffffff
                             : g.combined[4] | (g.combined[5] << 8) | (g.combined[6] << 16)
        const lenNow = g.load_kernel ? g.k : g.n
        if (!g.row_ends) ii.col = (ii.col + 4) & 127
        else if (ii.row === ((lenNow - 1) & 127)) ii.finished = 1
        else {
          ii.row = (ii.row + 1) & 127
          ii.slot = ii.slot === 27 ? 0 : (ii.slot + 1) & 31
          ii.col = (4 - g.m) & 7
        }
      }
    }
  }

  // ---------------------------------------------------------------- pixel_feeder.v x 8
  {
    const fd = st.fd
    const curB = Uint32Array.from(fd.cur_b), curBTag = Int32Array.from(fd.cur_b_tag)
    for (let f = 0; f < 8; f++) {
      const tc = fd.tc[f]
      if (g.fd_st_in[f]) { fd.ra_q[f] = g.fd_ra_in[f]; fd.v0w_q[f] = g.fd_v0w_in[f] }
      const s2_read = fd.s2_read[f], s2_taga = fd.s2_taga[f], s2_tagb = fd.s2_tagb[f]
      // stage 2 <- stage 1, stage 1 <- this cycle
      fd.s2_bnk[f] = fd.s1_bnk[f]; fd.s2_okb[f] = fd.s1_okb[f]; fd.s2_oka[f] = fd.s1_oka[f]; fd.s2_col[f] = fd.s1_col[f]
      fd.s2_taga[f] = fd.s1_taga[f]; fd.s2_tagb[f] = fd.s1_tagb[f]
      const ra = g.fd_row_a[f], rb = g.fd_row_b[f], col = (g.fd_word[f] << 2) & 255
      fd.s1_bnk[f] = rb & 1; fd.s1_okb[f] = b(rb < g.n); fd.s1_oka[f] = b(ra < g.n); fd.s1_col[f] = col
      fd.s1_taga[f] = posTag(ra, col & 127); fd.s1_tagb[f] = posTag(rb, col & 127)
      const nxt_a = fd.nxt_a[f], nxt_b = fd.nxt_b[f], nxt_a_tag = fd.nxt_a_tag[f], nxt_b_tag = fd.nxt_b_tag[f]
      if (s2_read) {
        fd.nxt_b[f] = g.fd_masked_b[f]; fd.nxt_a[f] = g.fd_masked_a[f]
        fd.nxt_b_tag[f] = s2_tagb; fd.nxt_a_tag[f] = s2_taga
      }
      const head = g.fd_head[f]
      const new_a = head ? nxt_a : f === 0 ? 0 : curB[f - 1]
      const new_a_tag = head ? nxt_a_tag : f === 0 ? -1 : curBTag[f - 1]
      const v = (tc - 1) & 7, out_b = v & 1, out_l = v >> 1
      if (out_l === 0) {
        fd.pixel[f] = (out_b ? nxt_b : new_a) & 255
        fd.pixel_tag[f] = out_b ? nxt_b_tag : new_a_tag
        if (out_b) { fd.cur_b[f] = nxt_b; fd.cur_b_tag[f] = nxt_b_tag } else { fd.cur_a[f] = new_a; fd.cur_a_tag[f] = new_a_tag }
      } else {
        fd.pixel[f] = byteOf(out_b ? curB[f] : fd.cur_a[f], out_l)
        const t = out_b ? curBTag[f] : fd.cur_a_tag[f]
        fd.pixel_tag[f] = t < 0 ? -1 : t + out_l
      }
      if (rst) { fd.dly[f] = 0; fd.tc[f] = 255; fd.s1_read[f] = 0; fd.s2_read[f] = 0 }
      else {
        fd.dly[f] = ((fd.dly[f] << 1) | g.fd_st_in[f]) & 255
        if (g.fd_st_in[f]) fd.tc[f] = 0
        else if (tc !== 255) fd.tc[f] = (tc + 1) & 255
        fd.s2_read[f] = fd.s1_read[f]; fd.s1_read[f] = g.px_rd_en[f]
      }
    }
  }

  // ---------------------------------------------------------------- image_ram.v (registered outputs)
  {
    const q = st.imgq
    for (let bk = 0; bk < 2; bk++) if ((q.p1_rd_q >> bk) & 1) q.p1_dout[bk] = st.img[bk].dout1
    if (q.wt_rd_q) q.wt_dout = st.img[q.wt_bank_q].dout0
    q.p1_rd_q = (!g.img_p1[0].csb ? 1 : 0) | (!g.img_p1[1].csb ? 2 : 0)
    q.wt_rd_q = g.wt_rd_en; q.wt_bank_q = g.wt_rd_bank
  }

  // ---------------------------------------------------------------- psum_feeder.v
  {
    const pf = st.pf
    pf.p = pf.d_rd ? st.out.dout1 & 0xffffff : 0
    pf.p_tag = pf.d_tag; pf.p_tag2 = pf.d_tag2
    pf.d_tag = g.cmd_tag; pf.d_tag2 = g.cmd_tag2
    if (rst) { pf.d_sw = 0; pf.d_rd = 0; pf.sw = 0; pf.d_v = 0; pf.d_v2 = 0; pf.d_f = 0; pf.pv = 0; pf.pv2 = 0; pf.pf = 0 }
    else {
      pf.sw = pf.d_sw; pf.d_sw = g.cmd_sw; pf.d_rd = g.cmd_rd
      pf.pv = pf.d_v; pf.pv2 = pf.d_v2; pf.pf = pf.d_f
      pf.d_v = g.cmd_v; pf.d_v2 = g.cmd_v2; pf.d_f = g.cmd_f
    }
  }

  // ---------------------------------------------------------------- weight_feeder.v
  {
    const wf = st.wf
    const { lane, cnt, b0, s1_v, s1_n } = wf
    if (g.wl_start) { wf.u0 = g.wl_ci & 2 ? 8 : 0; wf.v0w = g.wl_ci & 1 ? 2 : 0; wf.ci = g.wl_ci }
    wf.s1_n = wf.rd_n & 15; wf.s2_n = s1_n
    wf.tok_w = byteOf(b0, lane)
    wf.tok_ci = wf.ci
    if (g.wt_pop) {
      wf.b0 = cnt === 2 ? wf.b1 : g.wt_masked
      if (g.wt_push && cnt === 2) wf.b1 = g.wt_masked
    } else if (g.wt_push) {
      if (cnt === 0) wf.b0 = g.wt_masked
      else wf.b1 = g.wt_masked
    }
    if (rst) { wf.rd_n = 16; wf.lane = 0; wf.cnt = 0; wf.s1_v = 0; wf.s2_v = 0; wf.tok_v = 0 }
    else if (g.wl_start) { wf.rd_n = 0; wf.lane = 0; wf.cnt = 0; wf.s1_v = 0; wf.s2_v = 0; wf.tok_v = 0 }
    else {
      wf.s1_v = g.wt_rd_en; wf.s2_v = s1_v
      if (g.wt_rd_en) wf.rd_n = (wf.rd_n + 1) & 31
      wf.cnt = (cnt + g.wt_push - g.wt_pop) & 3
      wf.tok_v = b(cnt !== 0)
      if (cnt !== 0) wf.lane = (lane + 1) & 3
    }
  }

  // ---------------------------------------------------------------- pe.v x 64
  {
    const pe = st.pe
    for (let S = 0; S < 64; S++) {
      const mine = g.pe_mine[S], sw_in = g.pe_sw_in[S], full = pe.full[S]
      pe.x_q[S] = g.pe_x_in[S]; pe.x_tag[S] = g.pe_xtag_in[S]
      pe.p_q[S] = g.pe_p_next[S]; pe.p_tag[S] = g.pe_ptag_in[S]
      pe.wt_q[S] = g.pe_wt_in[S]; pe.wt_ci[S] = g.pe_ci_in[S]
      const oldSh = pe.w_sh[S], oldShCi = pe.sh_ci[S]
      if (mine) { pe.w_sh[S] = g.pe_wt_in[S]; pe.sh_ci[S] = g.pe_ci_in[S] }
      if (sw_in) { pe.w_act[S] = oldSh; pe.act_ci[S] = oldShCi }
      if (rst) { pe.sw_q[S] = 0; pe.wv_q[S] = 0; pe.full[S] = 0; pe.pv_q[S] = 0; pe.pf_q[S] = 0 }
      else {
        pe.sw_q[S] = sw_in
        pe.wv_q[S] = b(g.pe_wv_in[S] && full)
        if (mine) pe.full[S] = 1
        else if (sw_in) pe.full[S] = 0
        pe.pv_q[S] = g.pe_pv_in[S]; pe.pf_q[S] = g.pe_pf_in[S]
      }
    }
  }

  // ---------------------------------------------------------------- output_writer.v (+ 2 rescalers, 4 packers)
  {
    const wr = st.wr, rs = st.rs
    const init = g.init
    const sw_exit = g.out_sw
    // the segment leaving the snake
    if (rst || g.job_accept) wr.xj = 255
    else if (sw_exit) wr.xj = 0
    else if (wr.xj !== 255) wr.xj = (wr.xj + 1) & 255
    if (g.job_accept) { wr.nr = 0; wr.nci = 0 }
    else if (sw_exit) {
      wr.xr = wr.nr; wr.xci = wr.nci
      if (g.big && wr.nci !== 3) wr.nci = (wr.nci + 1) & 3
      else { wr.nci = 0; wr.nr = (wr.nr + (g.split ? 4 : 2)) & 127 }
    }
    wr.out_pixels = (g.wout * g.wout) & 8191
    if (init) { wr.me_a = 0; wr.me_b = 0 }
    else if (g.pv1) {
      if (g.parity) wr.me_b = wr.me_b === g.w_last ? 0 : (wr.me_b + 1) & 63
      else wr.me_a = wr.me_a === g.w_last ? 0 : (wr.me_a + 1) & 63
    }
    // rescale.v x 2: u_rescale0 (exit 0, split only), u_rescale1 (exit 1)
    const vin = [b(g.pv0 && g.pf1 && g.split), b(g.pv1 && g.pf1)]
    const acc = [g.mid_p, g.out_p]
    const tg = [st.pe.p_tag[31], st.pe.p_tag[63]]
    const half = g.shift === 0 ? 0 : 2 ** (g.shift - 1)
    for (let r = 0; r < 2; r++) {
      const rounded = Math.floor((rs.product[r] + half) / 2 ** g.shift)
      rs.pixel[r] = rounded > 255 ? 255 : rounded & 255
      rs.tag2[r] = rs.tag1[r]
      rs.product[r] = acc[r] * g.scale
      rs.tag1[r] = tg[r]
      if (rst) { rs.valid_1[r] = 0; rs.valid_out[r] = 0 }
      else { rs.valid_out[r] = rs.valid_1[r]; rs.valid_1[r] = vin[r] }
    }
    // channel ages (no reset): 0 when empty or just written, else count up to 3
    for (let a = 0; a < 4; a++) {
      if (!wr.pk[a].pnd_v || (g.grant >> a) & 1) wr.age[a] = 0
      else if (wr.age[a] !== 3) wr.age[a] = (wr.age[a] + 1) & 3
    }
    // packers
    for (let k = 0; k < 4; k++) {
      const q = wr.pk[k]
      if (rst || init) q.pnd_v = 0
      else if (g.pk_flush[k]) q.pnd_v = 1
      else if ((g.grant >> k) & 1) q.pnd_v = 0
      if (init) {
        const wo = g.wout
        q.q = k === 0 ? 0 : k === 1 ? wo : k === 2 ? (g.split ? 2 * wo : 0) : (g.split ? 3 * wo : wo)
        q.q &= 4095
        q.mw = 0; q.asm_d = 0; q.asm_m = 0
      } else if (g.pk_px_v[k]) {
        const eor = g.pk_eor[k]
        const oldq = q.q
        q.mw = eor ? 0 : (q.mw + 1) & 63
        q.q = eor ? (oldq + g.step) & 4095 : (oldq + 1) & 4095
        if (g.pk_flush[k]) {
          q.pnd_w = (oldq >> 2) & 1023; q.pnd_d = g.pk_dnew[k]; q.pnd_m = g.pk_mnew[k]
          q.asm_d = 0; q.asm_m = 0
        } else { q.asm_d = g.pk_dnew[k]; q.asm_m = g.pk_mnew[k] }
      }
    }
    const { rdy_cnt, rdy_new } = wr
    if (rst) { wr.b1 = 0; wr.b2 = 0; wr.rdy_cnt = 0; wr.words_ready = 0 }
    else {
      wr.b2 = wr.b1; wr.b1 = g.parity
      if (init) { wr.rdy_cnt = 0; wr.words_ready = 0 }
      else {
        if (g.pk_eor[0] || g.pk_eor[1] || g.pk_eor[2] || g.pk_eor[3]) wr.rdy_cnt = 8
        else if (rdy_cnt !== 0) wr.rdy_cnt = (rdy_cnt - 1) & 15
        if (rdy_cnt === 1) wr.words_ready = rdy_new
      }
    }
    if (init) wr.rdy_new = 0
    else if (g.cmax > rdy_new) wr.rdy_new = g.cmax
  }

  // ---------------------------------------------------------------- output_side.v
  {
    const os = st.os
    const lb = g.last_word_bytes
    const keep = !os.in_flight_last || lb === 0 ? 0xffffffff : lb === 1 ? 0xff : lb === 2 ? 0xffff : 0xffffff
    const arriving = (st.out.dout1 & keep) >>> 0
    const { in_flight, skid_valid, skid_data } = os
    const transfer = g.os_transfer, head_free = g.head_free
    if (g.os_rd_en) os.in_flight_last = b(os.next_word === ((g.total_words - 1) & 1023))
    if (transfer && skid_valid) os.out_data = skid_data
    else if (in_flight && head_free) os.out_data = arriving
    if (in_flight && !(head_free && !(transfer && skid_valid))) os.skid_data = arriving
    if (rst || g.job_accept) { os.next_word = 0; os.in_flight = 0; os.out_valid = 0; os.skid_valid = 0; os.words_sent = 0 }
    else {
      os.in_flight = g.os_rd_en
      if (g.os_rd_en) os.next_word = (os.next_word + 1) & 1023
      if (transfer) os.out_valid = b(skid_valid || in_flight)
      else if (in_flight) os.out_valid = 1
      if (in_flight && !head_free) os.skid_valid = 1
      else if (transfer) os.skid_valid = 0
      if (transfer) os.words_sent = (os.words_sent + 1) & 1023
    }
  }

  for (let bk = 0; bk < 2; bk++) sramEdge(st.img[bk], g.img_p0[bk], g.img_p1[bk])
  sramEdge(st.out, g.out_p0, g.out_p1)
  st.cycle++
}
