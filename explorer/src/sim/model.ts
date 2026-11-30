// =============================================================================
// model.ts - cycle-accurate model of rtl/conv_accel.v and all its blocks
// =============================================================================
// Each section mirrors one RTL file; names and widths follow the Verilog. See state.ts for
// the two-phase scheme (comb -> Sig, then tick). Masks (& 127, & 1023, ...) reproduce the
// Verilog bit widths exactly.
// =============================================================================
import {
  type Inputs, type PortReq, type Sig, type Sram, type State,
  S_COMPUTE, S_DONE, S_FINISH, S_IDLE, S_LOAD_IMAGE, S_LOAD_KERNEL,
} from './state'
import { cmdTag, posTag, unCmdTag } from './tags'

const b = (x: boolean | number) => (x ? 1 : 0)
const byteOf = (w: number, i: number) => (w >>> (8 * i)) & 255
const shr32 = (x: number, n: number) => (n >= 32 ? 0 : x >>> n)
const pack4 = (bytes: number[], from: number) =>
  ((bytes[from] | (bytes[from + 1] << 8) | (bytes[from + 2] << 16) | (bytes[from + 3] << 24)) >>> 0)
const idle = (): PortReq => ({ csb: 1, web: 1, mask: 0, addr: 0, din: 0 })

/** Allocates the per-cycle wire record once; comb() fills it in place. */
export function newSig(): Sig {
  const u8 = (n: number) => new Uint8Array(n)
  const i32 = (n: number) => new Int32Array(n)
  return {
    n: 0, k: 0, scale: 0, shift: 0,
    cmd_shift: 0, cmd_mac: 0, cmd_first: 0, cmd_last: 0, cmd_wi: 0, cmd_row: 0, cmd_col: 0, cmd_tag: -1,
    tile_r0: 0, tile_c0: 0, tile_last_in_band: 0, tile_last_band: 0,
    job_accept: 0, load_kernel: 0, load_image: 0, out_active: 0, done: 0,
    wout: 0, kernel_words: 0, image_words: 0, total_words: 0, last_word_bytes: 0,
    stream_len: 0, period: 0, issue: 0, is_shift: 0, is_mac: 0, is_first: 0, is_last: 0,
    band_start: 0, room_ok: 0, last_tile_in_band: 0, last_band: 0, next_state: 0,
    in_ready: 0, kernel_done: 0, image_done: 0, image_in: 0, take_k: 0, take_i: 0,
    k_wr_en: 0, k_wr_bank: 0, k_wr_addr: 0, k_wr_data: 0,
    ia_en: 0, ia_bank: 0, ia_addr: 0, ia_data: 0, ia_mask: 0,
    ib_en: 0, ib_bank: 0, ib_addr: 0, ib_data: 0, ib_mask: 0,
    row_ends: 0, m: 0, bytes_now: 0, held: 0, combined: [0, 0, 0, 0, 0, 0, 0],
    fd_cmd_shift: u8(8), fd_cmd_row: u8(8), fd_cmd_col: u8(8), fd_cmd_tag: i32(8),
    px_rd_en: u8(8), px_rd_bank: u8(8), px_rd_addr: new Uint16Array(8), fd_lane: u8(8),
    fd_ptag: i32(8), feeder_px: u8(8), feeder_ptag: i32(8),
    img_p0: [idle(), idle()], img_p1: [idle(), idle()],
    wt_rd_en: 0, wt_rd_bank: 0, wt_rd_addr: 0,
    tok_w: 0, tok_shift: 0, tok_mac: 0, tok_first: 0, tok_last: 0, tok_tag: -1,
    pe_w_in: u8(64), pe_shift_in: u8(64), pe_mac_in: u8(64), pe_first_in: u8(64),
    pe_last_in: u8(64), pe_x_in: u8(64), pe_res_in: new Uint32Array(64), pe_res_valid_in: u8(64),
    pe_tag_in: i32(64), pe_xtag_in: i32(64), pe_restag_in: i32(64),
    pe_product: new Uint32Array(64), pe_acc_next: new Uint32Array(64), pe_finish: u8(64),
    top_res: new Uint32Array(8), top_res_valid: 0, top_res_tag: i32(8),
    row_valid: 0, row_pixels: u8(8),
    wa_en: 0, wa_bank: 0, wa_addr: 0, wa_data: 0, wa_mask: 0,
    wb_en: 0, wb_bank: 0, wb_addr: 0, wb_data: 0, wb_mask: 0,
    wr_q: 0, wr_w0: 0, wr_col_ok: 0,
    wr_pend_en_next: 0, wr_pend_word: 0, wr_pend_data: 0, wr_pend_mask: 0, band_end_q: 0,
    out_p0: [idle(), idle()], out_p1: [idle(), idle()],
    os_rd_en: 0, os_rd_bank: 0, os_rd_addr: 0, os_transfer: 0, os_port_taken: 0,
    words_ready: 0, words_sent: 0, all_sent: 0,
    ready: 0, out_valid: 0, out_data: 0,
  }
}

// =============================================================================
// COMB: every wire of the cycle, from the registers and the input ports only
// =============================================================================
export function comb(st: State, inp: Inputs, g: Sig): Sig {
  const c = st.ctrl, ii = st.inp, fd = st.fd, wf = st.wf, pe = st.pe, wr = st.wr, os = st.os

  // ---------------------------------------------------------------- controller.v
  g.job_accept  = b(c.state === S_IDLE && c.ready && inp.start)
  g.load_kernel = b(c.state === S_LOAD_KERNEL)
  g.load_image  = b(c.state === S_LOAD_IMAGE)
  g.out_active  = b(c.state === S_COMPUTE || c.state === S_FINISH)
  g.done        = b(c.state === S_DONE)
  g.ready       = c.ready
  g.n = c.n; g.k = c.k; g.scale = c.scale; g.shift = c.shift
  g.cmd_shift = c.cmd_shift; g.cmd_mac = c.cmd_mac; g.cmd_first = c.cmd_first; g.cmd_last = c.cmd_last
  g.cmd_wi = c.cmd_wi; g.cmd_row = c.cmd_row; g.cmd_col = c.cmd_col; g.cmd_tag = c.cmd_tag
  g.tile_r0 = c.tile_r0; g.tile_c0 = c.tile_c0
  g.tile_last_in_band = c.tile_last_in_band; g.tile_last_band = c.tile_last_band

  const k_sq = (c.k * c.k) & 511
  const n_sq = (c.n * c.n) & 8191
  g.wout = (c.n - c.k + 1) & 127
  const out_pixels = (g.wout * g.wout) & 4095
  g.kernel_words    = ((k_sq + 3) >> 2) & 127
  g.image_words     = ((n_sq + 3) >> 2) & 2047
  g.total_words     = ((out_pixels + 3) >> 2) & 1023
  g.last_word_bytes = out_pixels & 3
  g.stream_len = (c.k + 7) & 63
  g.period     = (g.stream_len + 3) & 0b111100

  const band_end = Math.min((c.r0 + 8) * g.wout, out_pixels)
  const room_end = os.words_sent * 4 + 1024
  g.room_ok    = b(band_end <= room_end)
  g.band_start = b(c.c0 === 0 && c.u === 0 && c.idx === 0)
  g.issue      = b(c.state === S_COMPUTE && !c.seq_done && (!g.band_start || (g.room_ok && c.phase === 0)))
  g.is_shift   = b(c.idx < g.stream_len)
  g.is_mac     = b(c.idx >= 7 && g.is_shift)
  g.is_first   = b(g.is_mac && c.u === 0 && c.idx === 7)
  g.is_last    = b(g.is_mac && c.u === ((c.k - 1) & 31) && c.idx === ((g.stream_len - 1) & 63))
  g.last_tile_in_band = b(((c.c0 + 8) & 127) >= g.wout)
  g.last_band         = b(((c.r0 + 8) & 127) >= g.wout)

  // ---------------------------------------------------------------- input_side.v
  g.kernel_done = b(ii.k_count === g.kernel_words)
  g.image_in    = b(ii.i_count === g.image_words)
  g.in_ready    = b((g.load_kernel && !g.kernel_done) || (g.load_image && !g.image_in))
  const take    = inp.in_valid && g.in_ready
  g.take_k      = b(take && g.load_kernel)
  g.take_i      = b(take && g.load_image)

  g.k_wr_en   = g.take_k
  g.k_wr_bank = ii.k_count & 1
  g.k_wr_addr = (128 + (ii.k_count >> 1)) & 255
  g.k_wr_data = inp.in_data >>> 0

  g.held = ii.col & 3
  const left_in_row = (c.n - ii.col) & 127
  g.row_ends  = b(left_in_row <= 4)
  g.m         = g.row_ends ? left_in_row & 7 : 4
  g.bytes_now = (g.held + g.m) & 15
  // combined = ({24'd0, in_data} << (8*held)) | {32'd0, hold}   (7 bytes)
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
  g.ib_en = ii.pend_en; g.ib_bank = ii.pend_bank; g.ib_addr = ii.pend_addr
  g.ib_data = ii.pend_data; g.ib_mask = ii.pend_mask
  g.image_done = b(g.image_in && !ii.pend_en)

  // next state of the job FSM (needs kernel_done / image_done / all_sent)
  g.words_sent = os.words_sent
  g.all_sent   = b(os.words_sent === g.total_words)
  let ns = c.state
  switch (c.state) {
    case S_IDLE:        if (g.job_accept)  ns = S_LOAD_KERNEL; break
    case S_LOAD_KERNEL: if (g.kernel_done) ns = S_LOAD_IMAGE; break
    case S_LOAD_IMAGE:  if (g.image_done)  ns = S_COMPUTE; break
    case S_COMPUTE:     if (c.seq_done)    ns = S_FINISH; break
    case S_FINISH:      if (g.all_sent)    ns = S_DONE; break
    case S_DONE:        ns = S_IDLE; break
    default:            ns = S_IDLE
  }
  g.next_state = ns

  // ---------------------------------------------------------------- pixel_feeder.v x 8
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
  }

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

  // ---------------------------------------------------------------- weight_feeder.v
  const kword = (c.cmd_wi >> 2) & 63
  g.wt_rd_en   = b(c.cmd_mac && (c.cmd_wi & 3) === 0)
  g.wt_rd_bank = kword & 1
  g.wt_rd_addr = (128 + (kword >> 1)) & 255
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
  const r = (c.tile_r0 + wr.row_idx) & 127
  const row_in = r < g.wout
  let col_ok = 0
  for (let j = 0; j < 8; j++) if (row_in && c.tile_c0 + j < g.wout) col_ok |= 1 << j
  const q = (r * g.wout + c.tile_c0) & 4095
  const fb = q & 3
  const w0 = q >> 2
  const placed: number[] = new Array(12)
  for (let k = 0; k < 12; k++) { const s = k - fb; placed[k] = s >= 0 && s < 8 ? g.row_pixels[s] : 0 }
  const pm = (col_ok << fb) & 0xfff
  const w1 = (w0 + 1) & 1023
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
  // the third word, registered for cycle B
  g.wr_pend_en_next = b(g.row_valid && (pm >> 8) !== 0)
  g.wr_pend_word = (w0 + 2) & 1023
  g.wr_pend_data = pack4(placed, 8)
  g.wr_pend_mask = (pm >> 8) & 0xf
  g.band_end_q = ((c.tile_r0 + 8) * g.wout) & 4095

  // ---------------------------------------------------------------- output_side.v
  g.out_valid = os.out_valid
  g.out_data  = os.out_data
  g.os_transfer   = b(os.out_valid && inp.out_ready)
  const reg_free  = !os.out_valid || g.os_transfer
  g.os_port_taken = b(g.wt_rd_en && g.wt_rd_bank === (os.next_word & 1))
  g.os_rd_en   = b(g.out_active && os.next_word < wr.words_ready && !os.in_flight && reg_free && !g.os_port_taken)
  g.os_rd_bank = os.next_word & 1
  g.os_rd_addr = (os.next_word >> 1) & 127

  // ---------------------------------------------------------------- out_ram.v (+ the mux in conv_accel.v)
  for (let bk = 0; bk < 2; bk++) {
    const p0 = g.out_p0[bk], p1 = g.out_p1[bk]
    p0.csb = 1; p0.web = 1; p0.mask = 0; p0.addr = 0; p0.din = 0
    p1.csb = 1; p1.web = 1; p1.mask = 0; p1.addr = 0; p1.din = 0
    const aEn = g.k_wr_en ? 1 : g.wa_en
    const aBank = g.k_wr_en ? g.k_wr_bank : g.wa_bank
    if (aEn && aBank === bk) {
      p0.csb = 0; p0.web = 0
      p0.addr = g.k_wr_en ? g.k_wr_addr : g.wa_addr
      p0.din  = g.k_wr_en ? g.k_wr_data : g.wa_data
      p0.mask = g.k_wr_en ? 0b1111 : g.wa_mask
    } else if (g.wb_en && g.wb_bank === bk) {
      p0.csb = 0; p0.web = 0; p0.addr = g.wb_addr; p0.din = g.wb_data; p0.mask = g.wb_mask
    }
    if (g.wt_rd_en && g.wt_rd_bank === bk) { p1.csb = 0; p1.addr = g.wt_rd_addr }
    else if (g.os_rd_en && g.os_rd_bank === bk) { p1.csb = 0; p1.addr = g.os_rd_addr }
  }
  return g
}


// =============================================================================
// TICK: the rising edge. Every register reads only its own old value and Sig.
// =============================================================================
export function tick(st: State, inp: Inputs, g: Sig): void {
  const rst = !inp.rst_n
  const c = st.ctrl

  // ---------------------------------------------------------------- controller.v
  {
    // data registers (no reset): loop counters and command fields
    const { r0, c0, u, idx, wi } = c
    if (g.job_accept) {
      c.n = inp.cfg_image_size & 127; c.k = inp.cfg_kernel_size & 31
      c.scale = inp.cfg_scale & 255; c.shift = inp.cfg_shift & 31
      c.r0 = 0; c.c0 = 0; c.u = 0; c.idx = 0; c.wi = 0
    } else if (g.issue) {
      c.cmd_wi = wi; c.cmd_row = (r0 + u) & 127; c.cmd_col = (c0 + idx) & 127
      if (g.is_mac) c.wi = g.is_last ? 0 : (wi + 1) & 255
      if (g.is_last) {
        c.tile_r0 = r0; c.tile_c0 = c0
        c.tile_last_in_band = g.last_tile_in_band; c.tile_last_band = g.last_band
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
    // registers with asynchronous reset
    if (rst) {
      c.state = S_IDLE; c.ready = 0
      c.cmd_shift = 0; c.cmd_mac = 0; c.cmd_first = 0; c.cmd_last = 0
      c.seq_done = 0; c.phase = 0; c.cmd_tag = -1
    } else {
      c.state = g.next_state
      c.ready = b(g.next_state === S_IDLE)
      c.phase = (c.phase + 1) & 3
      c.cmd_shift = b(g.issue && g.is_shift); c.cmd_mac = b(g.issue && g.is_mac)
      c.cmd_first = b(g.issue && g.is_first); c.cmd_last = b(g.issue && g.is_last)
      c.cmd_tag = g.issue ? cmdTag(r0, c0, u, idx) : -1
      if (g.job_accept) c.seq_done = 0
      else if (g.issue && idx === ((g.period - 1) & 63) && u === ((g.k - 1) & 31) &&
               g.last_tile_in_band && g.last_band) c.seq_done = 1
    }
  }

  // ---------------------------------------------------------------- input_side.v
  {
    const ii = st.inp
    const go = g.take_i && !ii.finished
    if (go) {   // data registers: the pending tail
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
      ii.pend_en = b(go && g.row_ends && g.bytes_now > 4)
      if (go) {
        ii.hold = g.row_ends ? shr32(inp.in_data >>> 0, 8 * g.m) & 0xffffff
                             : g.combined[4] | (g.combined[5] << 8) | (g.combined[6] << 16)
        if (!g.row_ends) ii.col = (ii.col + 4) & 127
        else if (ii.row === ((g.n - 1) & 127)) ii.finished = 1
        else { ii.row = (ii.row + 1) & 127; ii.col = (4 - g.m) & 7 }
      }
    }
  }

  // ---------------------------------------------------------------- pixel_feeder.v x 8
  {
    const fd = st.fd
    for (let f = 0; f < 8; f++) {
      const bank = fd.s1_bank[f]
      const sram = st.img[bank]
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

  // ---------------------------------------------------------------- rescale.v x 8
  {
    const rs = st.rs
    const half = g.shift === 0 ? 0 : 2 ** (g.shift - 1)
    for (let j = 0; j < 8; j++) {
      // stage 2 (from the old product), then stage 1
      const rounded = Math.floor((rs.product[j] + half) / 2 ** g.shift)
      rs.pixel[j] = rounded > 255 ? 255 : rounded & 255
      rs.tag2[j] = rs.tag1[j]
      rs.product[j] = g.top_res[j] * g.scale
      rs.tag1[j] = g.top_res_tag[j]
      if (rst) { rs.valid_1[j] = 0; rs.valid_out[j] = 0 }
      else { rs.valid_out[j] = rs.valid_1[j]; rs.valid_1[j] = g.top_res_valid }
    }
  }

  // ---------------------------------------------------------------- output_writer.v
  {
    const wr = st.wr
    if (rst || g.job_accept) {
      wr.row_idx = 0; wr.pend_en = 0; wr.ready_update = 0; wr.words_ready = 0
    } else {
      if (wr.ready_update) wr.words_ready = wr.new_ready
      wr.pend_en = g.wr_pend_en_next
      if (g.row_valid) {
        wr.ready_update = b(wr.row_idx === 7 && g.tile_last_in_band)
        wr.new_ready = g.tile_last_band ? g.total_words : (g.band_end_q >> 2) & 1023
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
      const lb = g.last_word_bytes
      const keep = !os.in_flight_last || lb === 0 ? 0xffffffff : lb === 1 ? 0xff : lb === 2 ? 0xffff : 0xffffff
      os.out_data = (dout & keep) >>> 0
    }
    if (g.os_rd_en) {
      os.in_flight_bank = g.os_rd_bank
      os.in_flight_last = b(os.next_word === ((g.total_words - 1) & 1023))
    }
    if (rst || g.job_accept) {
      os.next_word = 0; os.in_flight = 0; os.out_valid = 0; os.words_sent = 0
    } else {
      if (os.in_flight) os.out_valid = 1
      else if (g.os_transfer) os.out_valid = 0
      os.in_flight = g.os_rd_en
      if (g.os_rd_en) os.next_word = (os.next_word + 1) & 1023
      if (g.os_transfer) os.words_sent = (os.words_sent + 1) & 1023
    }
  }

  // ---------------------------------------------------------------- SRAM macros (last: the
  // blocks above read the dout of THIS cycle)
  for (let bk = 0; bk < 2; bk++) {
    sramEdge(st.img[bk], g.img_p0[bk], g.img_p1[bk])
    sramEdge(st.out[bk], g.out_p0[bk], g.out_p1[bk])
  }
  st.cycle++
}

/**
 * One rising edge of an OpenRAM macro: inputs are latched; the write happens at the
 * following falling edge; read data appears in the cycle after the edge.
 */
function sramEdge(m: Sram, p0: PortReq, p1: PortReq) {
  m.csb0 = p0.csb; m.web0 = p0.web; m.mask0 = p0.mask; m.addr0 = p0.addr; m.din0 = p0.din >>> 0
  m.csb1 = p1.csb; m.addr1 = p1.addr
  if (!m.csb0 && !m.web0) {
    let w = m.mem[m.addr0]
    for (let k = 0; k < 4; k++)
      if (m.mask0 & (1 << k)) w = (w & ~(0xff << (8 * k))) | (m.din0 & (0xff << (8 * k)))
    m.mem[m.addr0] = w >>> 0
  }
  m.dout0_ok = b(!m.csb0 && m.web0)
  if (m.dout0_ok) m.dout0 = m.mem[m.addr0]
  m.dout1_ok = b(!m.csb1)
  if (m.dout1_ok) m.dout1 = m.mem[m.addr1]
}

/** One full cycle: wires, then the rising edge. */
export function step(st: State, inp: Inputs, g: Sig): void {
  comb(st, inp, g)
  tick(st, inp, g)
}
