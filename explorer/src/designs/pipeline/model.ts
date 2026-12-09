// =============================================================================
// model.ts - cycle-accurate model of designs/pipeline/rtl (overlapped jobs)
// =============================================================================
// Same structure as ../base/model.ts: one section per RTL file, masks follow the Verilog
// widths. The feeders, the PE array and the rescalers are the base design's; the controller,
// the input side, the output writer, the output side and the RAM muxes are new.
// =============================================================================
import { b, byteOf, pack4, sramEdge, shr32 } from '../../sim/sram'
import { newSig as baseNewSig } from '../base/model'
import { cmdTag, posTag, unCmdTag } from '../base/tags'
import {
  type Inputs, type Sig, type State,
  C_FLUSH, C_IDLE, C_RUN, F_IDLE, F_IMAGE, F_KERNEL, F_WAIT,
} from './state'

export function newSig(): Sig {
  const g = baseNewSig() as unknown as Record<string, unknown>
  for (const k of ['next_state', 'out_active', 'words_sent', 'all_sent', 'kernel_words', 'image_words']) delete g[k]
  return Object.assign(g, {
    l_n: 0, l_kernel_words: 0, l_image_words: 0, l_slot: 0, next_fstate: 0, take: 0,
    t_wout: 0, t_total: 0, q_push: 0, q_end: 0, q_last_bytes: 0, c_slot: 0, band_end_w: 0, ahead: 0,
    img_free_all: 0, img_rel_row: 0,
    tile_wout: 0, tile_total: 0, tile_base: 0, tile_scale: 0, tile_shift: 0,
    k_bank0_busy: 0, k_bank1_busy: 0, k_busy: 0, img_busy: 0, row_free: 0, bank_busy: 0, pend_write: 0,
    sent_abs: 0, os_have: 0, os_in_e0: 0, os_job_end: 0,
  }) as unknown as Sig
}

const M16 = 0xffff

// =============================================================================
// COMB
// =============================================================================
export function comb(st: State, inp: Inputs, g: Sig): Sig {
  const c = st.ctrl, ii = st.inp, fd = st.fd, wf = st.wf, pe = st.pe, wr = st.wr, os = st.os

  // ---------------------------------------------------------------- controller.v: LOAD stage
  g.job_accept  = b(c.fstate === F_IDLE && c.ready && inp.start)
  g.load_kernel = b(c.fstate === F_KERNEL)
  g.load_image  = b(c.fstate === F_IMAGE)
  g.ready = c.ready
  g.done  = os.done
  g.l_n = c.l_n; g.l_slot = c.l_slot
  g.l_kernel_words = ((((c.l_k * c.l_k) & 511) + 3) >> 2) & 127
  g.l_image_words  = ((((c.l_n * c.l_n) & 8191) + 3) >> 2) & 2047
  g.take = b(c.fstate === F_WAIT && c.cstate === C_IDLE && c.o_count !== 2)

  // ---------------------------------------------------------------- controller.v: COMPUTE stage
  g.n = c.n; g.k = c.k
  g.c_slot = c.c_slot
  g.cmd_shift = c.cmd_shift; g.cmd_mac = c.cmd_mac; g.cmd_first = c.cmd_first; g.cmd_last = c.cmd_last
  g.cmd_wi = c.cmd_wi; g.cmd_row = c.cmd_row; g.cmd_col = c.cmd_col; g.cmd_tag = c.cmd_tag
  g.tile_r0 = c.tile_r0; g.tile_c0 = c.tile_c0
  g.tile_last_in_band = c.tile_last_in_band; g.tile_last_band = c.tile_last_band
  g.tile_wout = c.tile_wout; g.tile_total = c.tile_total; g.tile_base = c.tile_base
  g.tile_scale = c.tile_scale; g.tile_shift = c.tile_shift
  g.scale = c.tile_scale; g.shift = c.tile_shift

  g.wout = (c.n - c.k + 1) & 127
  const out_pixels = (g.wout * g.wout) & 4095
  g.total_words     = ((out_pixels + 3) >> 2) & 1023
  g.last_word_bytes = out_pixels & 3
  g.stream_len = (c.k + 7) & 63
  g.period     = (g.stream_len + 3) & 0b111100

  g.t_wout = (c.l_n - c.l_k + 1) & 127
  const t_out_pixels = (g.t_wout * g.t_wout) & 4095
  g.t_total = ((t_out_pixels + 3) >> 2) & 1023
  g.q_push = g.take
  g.q_end = (c.next_base + g.t_total) & M16
  g.q_last_bytes = t_out_pixels & 3

  const band_end_px = Math.min((c.r0 + 8) * g.wout, out_pixels) & 8191
  g.band_end_w = (c.c_base + (band_end_px >> 2) + b((band_end_px & 3) !== 0)) & M16
  g.sent_abs = os.sent_abs
  g.ahead = (g.band_end_w - os.sent_abs) & M16
  g.room_ok = b(g.ahead <= 256)
  g.band_start = b(c.c0 === 0 && c.u === 0 && c.idx === 0)
  g.issue = b(c.cstate === C_RUN && !c.seq_done && (!g.band_start || (g.room_ok && c.phase === 0)))
  g.is_shift = b(c.idx < g.stream_len)
  g.is_mac   = b(c.idx >= 7 && g.is_shift)
  g.is_first = b(g.is_mac && c.u === 0 && c.idx === 7)
  g.is_last  = b(g.is_mac && c.u === ((c.k - 1) & 31) && c.idx === ((g.stream_len - 1) & 63))
  g.last_tile_in_band = b(((c.c0 + 8) & 127) >= g.wout)
  g.last_band         = b(((c.r0 + 8) & 127) >= g.wout)
  g.img_free_all = b(c.cstate === C_IDLE)
  g.img_rel_row  = c.img_rel_row

  let nf = c.fstate
  switch (c.fstate) {
    case F_IDLE:   if (g.job_accept) nf = F_KERNEL; break
    case F_KERNEL: break      // kernel_done: below, once the input side is known
    case F_IMAGE:  break
    case F_WAIT:   if (g.take) nf = F_IDLE; break
  }

  // ---------------------------------------------------------------- pixel_feeder.v x 8
  let img_busy = 0
  for (let f = 0; f < 8; f++) {
    const sh  = f === 0 ? c.cmd_shift : fd.next_shift[f - 1]
    const row = f === 0 ? c.cmd_row : fd.next_row[f - 1]
    const col = f === 0 ? c.cmd_col : fd.next_col[f - 1]
    g.fd_cmd_shift[f] = sh; g.fd_cmd_row[f] = row; g.fd_cmd_col[f] = col
    g.fd_cmd_tag[f] = f === 0 ? c.cmd_tag : fd.next_tag[f - 1]
    const image_row = (row + f) & 127
    const lane = col & 3
    g.fd_lane[f]    = lane
    g.px_rd_en[f]   = b(sh && lane === 0)
    g.px_rd_bank[f] = image_row & 1
    g.px_rd_addr[f] = (((image_row >> 1) << 4) + (col >> 2)) & 511
    g.fd_ptag[f]    = sh ? posTag(image_row, col) : -1
    g.feeder_px[f]   = byteOf(fd.word_q[f], fd.s2_lane[f])
    g.feeder_ptag[f] = fd.s2_ptag[f]
    if (f < 4 && g.px_rd_en[f]) img_busy |= 1 << g.px_rd_bank[f]
  }
  g.img_busy = img_busy

  // ---------------------------------------------------------------- weight_feeder.v
  const kword = (c.cmd_wi >> 2) & 63
  g.wt_rd_en   = b(c.cmd_mac && (c.cmd_wi & 3) === 0)
  g.wt_rd_bank = kword & 1
  g.wt_rd_addr = (128 + (c.c_slot << 5) + (kword >> 1)) & 255
  g.tok_w = byteOf(wf.word_q, wf.s2_lane)
  g.tok_shift = wf.tok_shift; g.tok_mac = wf.tok_mac; g.tok_first = wf.tok_first; g.tok_last = wf.tok_last
  g.tok_tag = wf.tok_tag

  // ---------------------------------------------------------------- pe_array.v / pe.v
  for (let i = 0; i < 8; i++) {
    for (let j = 0; j < 8; j++) {
      const n = 8 * i + j
      if (i === 0) {
        g.pe_w_in[n] = g.tok_w; g.pe_shift_in[n] = g.tok_shift; g.pe_mac_in[n] = g.tok_mac
        g.pe_first_in[n] = g.tok_first; g.pe_last_in[n] = g.tok_last; g.pe_tag_in[n] = g.tok_tag
      } else {
        const a = n - 8
        g.pe_w_in[n] = pe.w_q[a]; g.pe_shift_in[n] = pe.shift_q[a]; g.pe_mac_in[n] = pe.mac_q[a]
        g.pe_first_in[n] = pe.first_q[a]; g.pe_last_in[n] = pe.last_q[a]; g.pe_tag_in[n] = pe.tag_q[a]
      }
      if (j === 7) { g.pe_x_in[n] = g.feeder_px[i]; g.pe_xtag_in[n] = g.feeder_ptag[i] }
      else { g.pe_x_in[n] = pe.x_q[n + 1]; g.pe_xtag_in[n] = pe.x_tag[n + 1] }
      if (i === 7) { g.pe_res_in[n] = 0; g.pe_res_valid_in[n] = 0; g.pe_restag_in[n] = -1 }
      else { g.pe_res_in[n] = pe.res_q[n + 8]; g.pe_res_valid_in[n] = pe.res_valid_q[n + 8]; g.pe_restag_in[n] = pe.res_tag[n + 8] }
      g.pe_product[n]  = pe.x_q[n] * pe.w_q[n]
      g.pe_acc_next[n] = ((pe.first_q[n] ? 0 : pe.acc[n]) + g.pe_product[n]) & 0xffffff
      g.pe_finish[n]   = b(pe.mac_q[n] && pe.last_q[n])
    }
  }
  for (let j = 0; j < 8; j++) { g.top_res[j] = pe.res_q[j]; g.top_res_tag[j] = pe.res_tag[j] }
  g.top_res_valid = pe.res_valid_q[0]

  // ---------------------------------------------------------------- rescale.v x 8
  g.row_valid = st.rs.valid_out[0]
  for (let j = 0; j < 8; j++) g.row_pixels[j] = st.rs.pixel[j]

  // ---------------------------------------------------------------- output_writer.v
  const wout = c.tile_wout
  const r = (c.tile_r0 + wr.row_idx) & 127
  const row_in = r < wout
  let col_ok = 0
  for (let j = 0; j < 8; j++) if (row_in && c.tile_c0 + j < wout) col_ok |= 1 << j
  const q = (r * wout + c.tile_c0) & 4095
  const fb = q & 3
  const w0 = (c.tile_base + (q >> 2)) & M16
  const placed: number[] = new Array(12)
  for (let k = 0; k < 12; k++) { const s = k - fb; placed[k] = s >= 0 && s < 8 ? g.row_pixels[s] : 0 }
  const pm = (col_ok << fb) & 0xfff
  const w1 = (w0 + 1) & M16
  g.wr_q = q; g.wr_w0 = w0; g.wr_col_ok = col_ok
  if (g.row_valid) {
    g.wa_en = b((pm & 0xf) !== 0); g.wa_bank = w0 & 1; g.wa_addr = (w0 >> 1) & 127
    g.wa_data = pack4(placed, 0); g.wa_mask = pm & 0xf
  } else {
    g.wa_en = wr.pend_en; g.wa_bank = wr.pend_word & 1; g.wa_addr = (wr.pend_word >> 1) & 127
    g.wa_data = wr.pend_data; g.wa_mask = wr.pend_mask
  }
  g.wb_en = b(g.row_valid && ((pm >> 4) & 0xf) !== 0)
  g.wb_bank = w1 & 1; g.wb_addr = (w1 >> 1) & 127
  g.wb_data = pack4(placed, 4); g.wb_mask = (pm >> 4) & 0xf
  g.words_ready = wr.words_ready
  g.wr_pend_en_next = b(g.row_valid && (pm >> 8) !== 0)
  g.wr_pend_word = (w0 + 2) & M16
  g.wr_pend_data = pack4(placed, 8)
  g.wr_pend_mask = (pm >> 8) & 0xf
  g.band_end_q = ((c.tile_r0 + 8) * wout) & 4095

  // ---------------------------------------------------------------- input_side.v
  g.k_bank0_busy = b((g.wa_en && !g.wa_bank) || (g.wb_en && !g.wb_bank))
  g.k_bank1_busy = b((g.wa_en && g.wa_bank) || (g.wb_en && g.wb_bank))
  g.kernel_done = b(ii.k_count === g.l_kernel_words)
  g.image_in    = b(ii.i_count === g.l_image_words)
  g.k_busy      = ii.k_count & 1 ? g.k_bank1_busy : g.k_bank0_busy
  g.row_free    = b(g.img_free_all || ii.row < c.img_rel_row)
  g.bank_busy   = (img_busy >> (ii.row & 1)) & 1
  const pend_busy = (img_busy >> ii.pend_bank) & 1
  g.pend_write  = b(ii.pend_en && !pend_busy)
  g.in_ready = b((g.load_kernel && !g.kernel_done && !g.k_busy) ||
                 (g.load_image && !g.image_in && g.row_free && !g.bank_busy && (!ii.pend_en || g.pend_write)))
  const take = inp.in_valid && g.in_ready
  g.take_k = b(take && g.load_kernel)
  g.take_i = b(take && g.load_image)

  g.k_wr_en   = g.take_k
  g.k_wr_bank = ii.k_count & 1
  g.k_wr_addr = (128 + (c.l_slot << 5) + (ii.k_count >> 1)) & 255
  g.k_wr_data = inp.in_data >>> 0

  g.held = ii.col & 3
  const left_in_row = (c.l_n - ii.col) & 127
  g.row_ends  = b(left_in_row <= 4)
  g.m         = g.row_ends ? left_in_row & 7 : 4
  g.bytes_now = (g.held + g.m) & 15
  for (let k = 0; k < 7; k++) {
    const s = k - g.held
    g.combined[k] = (s >= 0 && s < 4 ? byteOf(inp.in_data, s) : 0) | (k < 3 ? byteOf(ii.hold, k) : 0)
  }
  const word_addr = (((ii.row >> 1) << 4) + (ii.col >> 2)) & 511
  g.ia_en   = b(g.take_i && !ii.finished)
  g.ia_bank = ii.row & 1
  g.ia_addr = word_addr
  g.ia_data = pack4(g.combined, 0)
  g.ia_mask = g.bytes_now >= 4 ? 0b1111 : g.bytes_now === 3 ? 0b0111 : g.bytes_now === 2 ? 0b0011 : 0b0001
  g.ib_en = g.pend_write; g.ib_bank = ii.pend_bank; g.ib_addr = ii.pend_addr
  g.ib_data = ii.pend_data; g.ib_mask = ii.pend_mask
  g.image_done = b(g.image_in && !ii.pend_en)

  if (c.fstate === F_KERNEL && g.kernel_done) nf = F_IMAGE
  if (c.fstate === F_IMAGE && g.image_done) nf = F_WAIT
  g.next_fstate = nf

  // ---------------------------------------------------------------- image_ram.v
  for (let bk = 0; bk < 2; bk++) {
    const p0 = g.img_p0[bk], p1 = g.img_p1[bk]
    p0.csb = 1; p0.web = 1; p0.mask = 0; p0.addr = 0; p0.din = 0
    p1.csb = 1; p1.web = 1; p1.mask = 0; p1.addr = 0; p1.din = 0
    if (g.ia_en && g.ia_bank === bk) {
      p0.csb = 0; p0.web = 0; p0.addr = g.ia_addr; p0.din = g.ia_data; p0.mask = g.ia_mask
    } else if (g.ib_en && g.ib_bank === bk) {
      p0.csb = 0; p0.web = 0; p0.addr = g.ib_addr; p0.din = g.ib_data; p0.mask = g.ib_mask
    } else {
      for (let f = 0; f < 4; f++)
        if (g.px_rd_en[f] && g.px_rd_bank[f] === bk) { p0.csb = 0; p0.addr = g.px_rd_addr[f] }
    }
    for (let f = 4; f < 8; f++)
      if (g.px_rd_en[f] && g.px_rd_bank[f] === bk) { p1.csb = 0; p1.addr = g.px_rd_addr[f] }
  }

  // ---------------------------------------------------------------- output_side.v
  g.out_valid = os.out_valid
  g.out_data  = os.out_data
  g.os_transfer   = b(os.out_valid && inp.out_ready)
  const reg_free  = !os.out_valid || g.os_transfer
  g.os_port_taken = b(g.wt_rd_en && g.wt_rd_bank === (os.next_word & 1))
  const avail = (wr.words_ready - os.next_word) & M16
  g.os_have = b(avail !== 0 && !(avail & 0x8000))
  const to_e0 = (os.e0_end - os.next_word) & M16
  g.os_in_e0 = b(to_e0 !== 0 && !(to_e0 & 0x8000))
  g.os_rd_en   = b(g.os_have && !os.in_flight && reg_free && !g.os_port_taken)
  g.os_rd_bank = os.next_word & 1
  g.os_rd_addr = (os.next_word >> 1) & 127
  g.os_job_end = b(g.os_transfer && ((os.sent_abs + 1) & M16) === os.e0_end)

  // ---------------------------------------------------------------- out_ram.v
  for (let bk = 0; bk < 2; bk++) {
    const p0 = g.out_p0[bk], p1 = g.out_p1[bk]
    p0.csb = 1; p0.web = 1; p0.mask = 0; p0.addr = 0; p0.din = 0
    p1.csb = 1; p1.web = 1; p1.mask = 0; p1.addr = 0; p1.din = 0
    if (g.wa_en && g.wa_bank === bk) {
      p0.csb = 0; p0.web = 0; p0.addr = g.wa_addr; p0.din = g.wa_data; p0.mask = g.wa_mask
    } else if (g.wb_en && g.wb_bank === bk) {
      p0.csb = 0; p0.web = 0; p0.addr = g.wb_addr; p0.din = g.wb_data; p0.mask = g.wb_mask
    } else if (g.k_wr_en && g.k_wr_bank === bk) {
      p0.csb = 0; p0.web = 0; p0.addr = g.k_wr_addr; p0.din = g.k_wr_data; p0.mask = 0b1111
    }
    if (g.wt_rd_en && g.wt_rd_bank === bk) { p1.csb = 0; p1.addr = g.wt_rd_addr }
    else if (g.os_rd_en && g.os_rd_bank === bk) { p1.csb = 0; p1.addr = g.os_rd_addr }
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
    if (g.job_accept) {
      c.l_n = inp.cfg_image_size & 127; c.l_k = inp.cfg_kernel_size & 31
      c.l_scale = inp.cfg_scale & 255; c.l_shift = inp.cfg_shift & 31
      c.l_job = rst ? c.l_job : c.l_job + 1
    }
    if (g.take) {
      c.n = c.l_n; c.k = c.l_k; c.scale = c.l_scale; c.shift = c.l_shift
      c.c_slot = c.l_slot; c.c_base = c.next_base; c.c_job = c.l_job
    }
    const { r0, c0, u, idx, wi } = c
    const relPendingBefore = c.rel_pending
    if (g.issue && g.band_start) c.rel_pending = r0
    if (g.take) {
      c.r0 = 0; c.c0 = 0; c.u = 0; c.idx = 0; c.wi = 0
    } else if (g.issue) {
      c.cmd_wi = wi; c.cmd_row = (r0 + u) & 127; c.cmd_col = (c0 + idx) & 127
      if (g.is_mac) c.wi = g.is_last ? 0 : (wi + 1) & 255
      if (g.is_last) {
        c.tile_r0 = r0; c.tile_c0 = c0
        c.tile_last_in_band = g.last_tile_in_band; c.tile_last_band = g.last_band
        c.tile_wout = g.wout; c.tile_total = g.total_words; c.tile_base = c.c_base
        c.tile_scale = c.scale; c.tile_shift = c.shift
      }
      if (idx === ((g.period - 1) & 63)) {
        c.idx = 0
        if (u === ((g.k - 1) & 31)) {
          c.u = 0
          if (g.last_tile_in_band) { c.c0 = 0; c.r0 = (r0 + 8) & 127 }
          else c.c0 = (c0 + 8) & 127
        } else c.u = (u + 1) & 31
      } else c.idx = (idx + 1) & 63
    }
    // (c.n etc. were just overwritten on take; the conditions below only use Sig and old regs)
    if (rst) {
      c.fstate = F_IDLE; c.ready = 0; c.l_slot = 1
      c.cmd_shift = 0; c.cmd_mac = 0; c.cmd_first = 0; c.cmd_last = 0; c.cmd_tag = -1
      c.cstate = C_IDLE; c.seq_done = 0; c.flush = 0; c.phase = 0; c.o_count = 0
      c.next_base = 0; c.img_rel_row = 0; c.rel_wait = 0
    } else {
      c.fstate = g.next_fstate
      c.ready = b(g.next_fstate === F_IDLE)
      if (g.job_accept) c.l_slot ^= 1
      c.phase = (c.phase + 1) & 3
      c.cmd_shift = b(g.issue && g.is_shift); c.cmd_mac = b(g.issue && g.is_mac)
      c.cmd_first = b(g.issue && g.is_first); c.cmd_last = b(g.issue && g.is_last)
      c.cmd_tag = g.issue ? cmdTag(r0, c0, u, idx) : -1
      c.o_count = (c.o_count + g.take - g.done) & 3
      if (g.take) c.next_base = (c.next_base + g.t_total) & M16
      switch (c.cstate) {
        case C_IDLE:
          if (g.take) { c.cstate = C_RUN; c.seq_done = 0; c.img_rel_row = 0; c.rel_wait = 0 }
          break
        case C_RUN: {
          const wasDone = c.seq_done
          if (g.issue && idx === ((g.period - 1) & 63) && u === ((g.k - 1) & 31) &&
              g.last_tile_in_band && g.last_band) c.seq_done = 1
          if (wasDone) { c.cstate = C_FLUSH; c.flush = 0 }
          if (g.issue && g.band_start) c.rel_wait = 16
          else if (c.rel_wait !== 0) {
            if (c.rel_wait === 1) c.img_rel_row = relPendingBefore
            c.rel_wait = (c.rel_wait - 1) & 31
          }
          break
        }
        case C_FLUSH:
          if (c.flush === 15) c.cstate = C_IDLE
          c.flush = (c.flush + 1) & 31
          break
        default: c.cstate = C_IDLE
      }
    }
  }

  // ---------------------------------------------------------------- input_side.v
  {
    const ii = st.inp
    const go = g.take_i && !ii.finished
    if (go) {
      ii.pend_bank = ii.row & 1
      ii.pend_addr = (((((ii.row >> 1) << 4) + (ii.col >> 2)) & 511) + 1) & 511
      ii.pend_data = g.combined[4] | (g.combined[5] << 8) | (g.combined[6] << 16)
      ii.pend_mask = g.bytes_now === 7 ? 0b0111 : g.bytes_now === 6 ? 0b0011 : 0b0001
    }
    if (rst || g.job_accept) {
      ii.k_count = 0; ii.i_count = 0; ii.row = 0; ii.col = 0; ii.finished = 0; ii.pend_en = 0; ii.hold = 0
    } else {
      if (g.take_k) ii.k_count = (ii.k_count + 1) & 127
      if (g.take_i) ii.i_count = (ii.i_count + 1) & 2047
      if (go && g.row_ends && g.bytes_now > 4) ii.pend_en = 1
      else if (g.pend_write) ii.pend_en = 0
      if (go) {
        ii.hold = g.row_ends ? shr32(inp.in_data >>> 0, 8 * g.m) & 0xffffff
                             : g.combined[4] | (g.combined[5] << 8) | (g.combined[6] << 16)
        if (!g.row_ends) ii.col = (ii.col + 4) & 127
        else if (ii.row === ((g.l_n - 1) & 127)) ii.finished = 1
        else { ii.row = (ii.row + 1) & 127; ii.col = (4 - g.m) & 7 }
      }
    }
  }

  // ---------------------------------------------------------------- pixel_feeder.v x 8
  {
    const fd = st.fd
    for (let f = 0; f < 8; f++) {
      const sram = st.img[fd.s1_bank[f]]
      const dout = f < 4 ? sram.dout0 : sram.dout1
      if (fd.s1_read[f]) fd.word_q[f] = dout
      fd.s2_lane[f] = fd.s1_lane[f]
      fd.s2_ptag[f] = fd.s1_ptag[f]
      fd.s1_bank[f] = g.px_rd_bank[f]
      fd.s1_lane[f] = g.fd_lane[f]
      fd.s1_ptag[f] = g.fd_ptag[f]
      fd.next_row[f] = g.fd_cmd_row[f]
      fd.next_col[f] = g.fd_cmd_col[f]
      fd.next_tag[f] = g.fd_cmd_tag[f]
      if (rst) { fd.s1_read[f] = 0; fd.next_shift[f] = 0 }
      else { fd.s1_read[f] = g.px_rd_en[f]; fd.next_shift[f] = g.fd_cmd_shift[f] }
    }
  }

  // ---------------------------------------------------------------- weight_feeder.v
  {
    const wf = st.wf
    if (wf.s1_read) wf.word_q = st.out[wf.s1_bank].dout1
    wf.s2_lane = wf.s1_lane
    wf.s1_bank = g.wt_rd_bank
    wf.s1_lane = g.cmd_wi & 3
    wf.tok_tag = wf.s1_tag
    wf.s1_tag = g.cmd_tag
    if (rst) {
      wf.s1_read = 0; wf.s1_shift = 0; wf.s1_mac = 0; wf.s1_first = 0; wf.s1_last = 0
      wf.tok_shift = 0; wf.tok_mac = 0; wf.tok_first = 0; wf.tok_last = 0
    } else {
      wf.tok_shift = wf.s1_shift; wf.tok_mac = wf.s1_mac; wf.tok_first = wf.s1_first; wf.tok_last = wf.s1_last
      wf.s1_read = g.wt_rd_en
      wf.s1_shift = g.cmd_shift; wf.s1_mac = g.cmd_mac; wf.s1_first = g.cmd_first; wf.s1_last = g.cmd_last
    }
  }

  // ---------------------------------------------------------------- pe.v x 64
  {
    const pe = st.pe
    for (let n = 0; n < 64; n++) {
      const fin = g.pe_finish[n]
      pe.w_q[n] = g.pe_w_in[n]
      if (g.pe_shift_in[n]) { pe.x_q[n] = g.pe_x_in[n]; pe.x_tag[n] = g.pe_xtag_in[n] }
      if (pe.mac_q[n]) pe.acc[n] = g.pe_acc_next[n]
      pe.res_q[n] = fin ? g.pe_acc_next[n] : g.pe_res_in[n]
      if (fin) {
        const t = unCmdTag(pe.tag_q[n])
        pe.res_tag[n] = posTag(t.r0 + (n >> 3), t.c0 + (n & 7))
      } else pe.res_tag[n] = g.pe_restag_in[n]
      pe.tag_q[n] = g.pe_tag_in[n]
      if (rst) {
        pe.shift_q[n] = 0; pe.mac_q[n] = 0; pe.first_q[n] = 0; pe.last_q[n] = 0; pe.res_valid_q[n] = 0
      } else {
        pe.shift_q[n] = g.pe_shift_in[n]; pe.mac_q[n] = g.pe_mac_in[n]
        pe.first_q[n] = g.pe_first_in[n]; pe.last_q[n] = g.pe_last_in[n]
        pe.res_valid_q[n] = fin ? 1 : g.pe_res_valid_in[n]
      }
    }
  }

  // ---------------------------------------------------------------- rescale.v x 8 (tile_scale, tile_shift)
  {
    const rs = st.rs
    const half = g.tile_shift === 0 ? 0 : 2 ** (g.tile_shift - 1)
    for (let j = 0; j < 8; j++) {
      const rounded = Math.floor((rs.product[j] + half) / 2 ** g.tile_shift)
      rs.pixel[j] = rounded > 255 ? 255 : rounded & 255
      rs.tag2[j] = rs.tag1[j]
      rs.product[j] = g.top_res[j] * g.tile_scale
      rs.tag1[j] = g.top_res_tag[j]
      if (rst) { rs.valid_1[j] = 0; rs.valid_out[j] = 0 }
      else { rs.valid_out[j] = rs.valid_1[j]; rs.valid_1[j] = g.top_res_valid }
    }
  }

  // ---------------------------------------------------------------- output_writer.v
  {
    const wr = st.wr
    if (rst) {
      wr.row_idx = 0; wr.pend_en = 0; wr.ready_update = 0; wr.words_ready = 0
    } else {
      if (wr.ready_update) wr.words_ready = wr.new_ready
      wr.pend_en = g.wr_pend_en_next
      if (g.row_valid) {
        wr.ready_update = b(wr.row_idx === 7 && g.tile_last_in_band)
        wr.new_ready = (g.tile_base + (g.tile_last_band ? g.tile_total : (g.band_end_q >> 2) & 1023)) & M16
        wr.row_idx = (wr.row_idx + 1) & 7
      } else wr.ready_update = 0
    }
    wr.pend_word = g.wr_pend_word; wr.pend_data = g.wr_pend_data; wr.pend_mask = g.wr_pend_mask
  }

  // ---------------------------------------------------------------- output_side.v
  {
    const os = st.os
    if (os.in_flight) {
      const dout = os.in_flight_bank ? st.out[1].dout1 : st.out[0].dout1
      const lb = os.in_flight_lb
      const keep = !os.in_flight_last || lb === 0 ? 0xffffffff : lb === 1 ? 0xff : lb === 2 ? 0xffff : 0xffffff
      os.out_data = (dout & keep) >>> 0
    }
    if (g.os_rd_en) {
      const cur_end = g.os_in_e0 ? os.e0_end : os.e1_end
      os.in_flight_bank = g.os_rd_bank
      os.in_flight_last = b(((os.next_word + 1) & M16) === cur_end)
      os.in_flight_lb = g.os_in_e0 ? os.e0_lb : os.e1_lb
    }
    // the queue entries (data registers); q_count / done are the old values here
    const oldDone = os.done
    const e1_end = os.e1_end, e1_lb = os.e1_lb
    if (oldDone) { os.e0_end = e1_end; os.e0_lb = e1_lb }
    if (g.q_push) {
      if (((os.q_count - oldDone) & 3) === 0) { os.e0_end = g.q_end; os.e0_lb = g.q_last_bytes }
      else { os.e1_end = g.q_end; os.e1_lb = g.q_last_bytes }
    }
    if (rst) {
      os.next_word = 0; os.in_flight = 0; os.out_valid = 0; os.sent_abs = 0; os.done = 0; os.q_count = 0
    } else {
      if (os.in_flight) os.out_valid = 1
      else if (g.os_transfer) os.out_valid = 0
      os.in_flight = g.os_rd_en
      if (g.os_rd_en) os.next_word = (os.next_word + 1) & M16
      if (g.os_transfer) os.sent_abs = (os.sent_abs + 1) & M16
      os.done = g.os_job_end
      os.q_count = (os.q_count + g.q_push - oldDone) & 3
    }
  }

  for (let bk = 0; bk < 2; bk++) {
    sramEdge(st.img[bk], g.img_p0[bk], g.img_p1[bk])
    sramEdge(st.out[bk], g.out_p0[bk], g.out_p1[bk])
  }
  st.cycle++
}
