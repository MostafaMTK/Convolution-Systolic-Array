// =============================================================================
// model.ts - cycle-accurate model of designs/base-optimized/rtl
// =============================================================================
// One section per RTL file; masks follow the Verilog widths. See state.ts for what is new.
// =============================================================================
import { b, byteOf, idlePort, pack4, sramEdge, shr32 } from '../../sim/sram'
import { cmdTag, posTag, unCmdTag } from '../base/tags'
import {
  type Inputs, type Sig, type State,
  S_COMPUTE, S_DONE, S_FINISH, S_IDLE, S_LOAD_KERNEL,
} from './state'

export function newSig(): Sig {
  const u8 = (n: number) => new Uint8Array(n)
  const i32 = (n: number) => new Int32Array(n)
  const g: Record<string, unknown> = {}
  const nums = `ready done job_accept load_kernel load_image out_active n k scale shift wout kernel_words total_words
    next_state room_ok slot rows_needed rows_ok row_start band_start issue row_end is_shift is_mac is_v0 is_v1
    is_load is_first is_last is_cap is_bot col last_tile_in_band last_band cmd_shift cmd_mac cmd_first cmd_drain
    cmd_emit cmd_load cmd_cap cmd_bot cmd_lane cmd_last cmd_pop cmd_slot cmd_col cmd_tag free_row rows_read all_sent
    in_ready kernel_done image_done image_in rows_done ring_room image_ok pend_blocked take_k take_i
    k_wr_en k_wr_word k_wr_data ia_en ia_bank ia_addr ia_data ia_mask ib_en ib_bank ib_addr ib_data ib_mask
    row_ends m bytes_now held small_k bt_rd0_en bt_rd1_en bt_rd_bank bt_rd0_addr bt_rd1_addr
    p0_rd p1_rd img_p0_busy wt_req wt_gnt wt_bank wt_port wt_word wt_dout wf_pop wf_after
    tok_w tok_shift tok_mac tok_first tok_drain tok_load tok_cap tok_emit tok_last tok_tag top_res_valid
    row_valid wr_en wr_addr wr_data wr_mask wr_r wr_col_ok wr_tile_last_in_band wr_tile_last_band rows_ready
    os_rd_en os_rd_addr os_dout os_transfer os_room os_can_read os_do_flush os_emit os_head_free os_total os_last_w
    words_sent out_valid out_data image_words`
  for (const k of nums.split(/\s+/)) if (k) g[k] = 0
  Object.assign(g, {
    combined: [0, 0, 0, 0, 0, 0, 0], os_combined: [0, 0, 0, 0, 0, 0, 0],
    fd_cmd_shift: u8(8), fd_cmd_row: u8(8), fd_cmd_bot: u8(8), fd_cmd_cap: u8(8), fd_cmd_slot: u8(8), fd_cmd_col: u8(8),
    fd_slot: u8(8), px_rd_en: u8(8), px_rd_bank: u8(8), px_rd_addr: new Uint16Array(8), fd_lane: u8(8),
    fd_ptag: i32(8), feeder_px: u8(8), feeder_ptag: i32(8), bottom_px: u8(8), bottom_tag: i32(8),
    img_p0: [idlePort(), idlePort()], img_p1: [idlePort(), idlePort()],
    pe_w_in: u8(64), pe_shift_in: u8(64), pe_mac_in: u8(64), pe_first_in: u8(64), pe_load_in: u8(64),
    pe_cap_in: u8(64), pe_drain_in: u8(64), pe_last_in: u8(64), pe_x_in: u8(64), pe_x_dn: u8(64),
    pe_acc_dn: new Uint32Array(64), pe_tag_in: i32(64), pe_xtag_in: i32(64), pe_xdn_tag: i32(64),
    pe_product: new Uint32Array(64), pe_acc_next: new Uint32Array(64), pe_finish: u8(64),
    top_res: new Uint32Array(8), top_res_tag: i32(8), row_pixels: u8(8),
    out_p0: idlePort(), out_p1: idlePort(),
  })
  return g as unknown as Sig
}

const wrap24 = (x: number) => (x >= 24 ? (x - 24) & 31 : x & 31)
const clear = (p: { csb: number; web: number; mask: number; addr: number; din: number }) => {
  p.csb = 1; p.web = 1; p.mask = 0; p.addr = 0; p.din = 0
}

// =============================================================================
// COMB
// =============================================================================
export function comb(st: State, inp: Inputs, g: Sig): Sig {
  const c = st.ctrl, ii = st.inp, fd = st.fd, bt = st.bt, wf = st.wf, pe = st.pe, wr = st.wr, os = st.os

  // ---------------------------------------------------------------- controller.v (outputs)
  g.job_accept  = b(c.state === S_IDLE && c.ready && inp.start)
  g.load_kernel = b(c.state === S_LOAD_KERNEL)
  g.load_image  = b(c.state === S_COMPUTE)
  g.out_active  = b(c.state === S_COMPUTE || c.state === S_FINISH)
  g.done        = b(c.state === S_DONE)
  g.ready = c.ready
  g.n = c.n; g.k = c.k; g.scale = c.scale; g.shift = c.shift
  g.wout = c.wout_r; g.kernel_words = c.kernel_words_r; g.total_words = c.total_words_r
  g.cmd_shift = c.cmd_shift; g.cmd_mac = c.cmd_mac; g.cmd_first = c.cmd_first; g.cmd_drain = c.cmd_drain
  g.cmd_emit = c.cmd_emit; g.cmd_load = c.cmd_load; g.cmd_cap = c.cmd_cap; g.cmd_bot = c.cmd_bot
  g.cmd_lane = c.cmd_lane; g.cmd_last = c.cmd_last; g.cmd_pop = c.cmd_pop; g.cmd_slot = c.cmd_slot; g.cmd_col = c.cmd_col; g.cmd_tag = c.cmd_tag
  g.free_row = c.free_row
  g.rows_read = os.rows_read
  g.words_sent = os.words_sent
  g.all_sent = b(os.words_sent === c.total_words_r)
  g.image_words = 0

  // ---------------------------------------------------------------- input_side.v (from registers)
  g.kernel_done = b(ii.k_count === c.kernel_words_r)
  g.image_in    = ii.finished
  g.image_done  = b(ii.finished && !ii.pend_en)
  g.rows_done   = g.image_done ? c.n : ii.pend_en ? (ii.row - 1) & 127 : ii.row

  // ---------------------------------------------------------------- controller.v (sequencer)
  g.room_ok = b(c.r0 <= os.rows_read + 8)
  g.slot = wrap24(c.r0_slot + c.u)
  const row0 = c.u === 0, lastrow = c.u === c.km1
  g.rows_needed = (c.r0 + c.u + (lastrow ? 8 : 9)) & 255
  g.rows_ok = b(g.image_done || g.rows_done >= g.rows_needed)
  g.row_start = b(c.idx === 0)
  g.band_start = b(c.c0 === 0 && c.u === 0 && g.row_start)
  g.issue = b(c.state === S_COMPUTE && !c.seq_done &&
    (!g.row_start || (c.phase === 0 && g.rows_ok && (!g.band_start || g.room_ok))))
  g.row_end = b(c.idx === (((row0 ? c.len0 : c.len) - 1) & 63))
  g.is_shift = b(row0 ? c.idx >= c.s0 && c.idx <= c.kps : c.idx !== 0 && c.idx < c.k)
  g.is_mac   = b(row0 ? c.idx >= c.s0p7 && c.idx <= c.kps : c.idx < c.k)
  g.is_v0    = b(row0 ? c.idx === c.s0p7 : c.idx === 0)
  g.is_v1    = b(row0 ? c.idx === ((c.s0p7 + 1) & 63) : c.idx === 1)
  g.is_load  = b(!row0 && c.idx === 0)
  g.is_first = b(row0 && g.is_v0)
  g.is_last  = b(lastrow && g.is_mac && c.idx === (row0 ? c.kps : c.km1))
  g.is_cap   = b(g.is_v1 && !lastrow)
  g.is_bot   = b(g.is_v0 && !lastrow)
  g.col = row0 ? (c.c0 + c.idx - c.s0) & 127 : (c.c0 + c.idx + 7) & 127
  g.last_tile_in_band = b(((c.c0 + 8) & 127) >= c.wout_r)
  g.last_band         = b(((c.r0 + 8) & 127) >= c.wout_r)
  let ns = c.state
  switch (c.state) {
    case S_IDLE:        if (g.job_accept)  ns = S_LOAD_KERNEL; break
    case S_LOAD_KERNEL: if (g.kernel_done) ns = S_COMPUTE; break
    case S_COMPUTE:     if (c.seq_done)    ns = S_FINISH; break
    case S_FINISH:      if (g.all_sent)    ns = S_DONE; break
    case S_DONE:        ns = S_IDLE; break
    default:            ns = S_IDLE
  }
  g.next_state = ns

  // ---------------------------------------------------------------- pixel_feeder.v x 8
  for (let f = 0; f < 8; f++) {
    const sh   = f === 0 ? c.cmd_shift : fd.next_shift[f - 1]
    const slot = f === 0 ? c.cmd_slot : fd.next_slot[f - 1]
    const col  = f === 0 ? c.cmd_col : fd.next_col[f - 1]
    const row  = f === 0 ? c.cmd_row : fd.next_row[f - 1]
    g.fd_cmd_shift[f] = sh; g.fd_cmd_slot[f] = slot; g.fd_cmd_col[f] = col; g.fd_cmd_row[f] = row
    g.fd_cmd_bot[f] = f === 0 ? c.cmd_bot : fd.next_bot[f - 1]
    g.fd_cmd_cap[f] = f === 0 ? c.cmd_cap : fd.next_cap[f - 1]
    const s = wrap24(slot + f)
    const lane = col & 3
    g.fd_slot[f] = s; g.fd_lane[f] = lane
    g.px_rd_en[f] = b(sh && lane === 0)
    g.px_rd_bank[f] = s & 1
    g.px_rd_addr[f] = ((s >> 1) << 4) | ((col >> 2) & 15)
    g.fd_ptag[f] = sh ? posTag((row + f) & 127, col) : -1
    g.feeder_px[f] = byteOf(fd.word_q[f], fd.s2_lane[f])
    g.feeder_ptag[f] = fd.s2_ptag[f]
  }

  // ---------------------------------------------------------------- bottom_feeder.v
  {
    g.small_k = b(c.k <= 4)
    const bot = fd.next_bot[7], cap = fd.next_cap[7]
    const s = wrap24(fd.next_slot[7] + 8)
    const c7 = bot ? fd.next_col[7] : (fd.next_col[7] - 1) & 127
    const w0 = (c7 >> 3) & 7
    g.bt_rd_bank = s & 1
    g.bt_rd0_en = b(bot && !g.small_k)
    g.bt_rd1_en = b(bot || (cap && g.small_k))
    g.bt_rd0_addr = ((s >> 1) << 4) | (w0 << 1) | 1
    g.bt_rd1_addr = ((s >> 1) << 4) | (w0 << 1) | (bot ? 0 : 1)
    for (let j = 0; j < 8; j++) {
      g.bottom_px[j] = byteOf(j < 4 ? bt.lo_q : bt.hi_q, j & 3)
      const t = j < 4 ? bt.lo_tag : bt.hi_tag
      g.bottom_tag[j] = t < 0 ? -1 : t + (j & 3)
    }
  }

  // ---------------------------------------------------------------- weight_feeder.v (request)
  g.wf_pop = wf.s2_pop
  g.wf_after = (wf.count + wf.in_flight - wf.s2_pop) & 3
  g.wt_req = b(g.out_active && g.wf_after <= 1)
  g.wt_word = wf.fetch

  // ---------------------------------------------------------------- image_ram.v (arbitration)
  let p0_rd = 0, p1_rd = 0
  for (let bk = 0; bk < 2; bk++) {
    if (g.bt_rd0_en && g.bt_rd_bank === bk) p0_rd |= 1 << bk
    if (g.bt_rd1_en && g.bt_rd_bank === bk) p1_rd |= 1 << bk
    for (let f = 0; f < 4; f++) if (g.px_rd_en[f] && g.px_rd_bank[f] === bk) p0_rd |= 1 << bk
    for (let f = 4; f < 8; f++) if (g.px_rd_en[f] && g.px_rd_bank[f] === bk) p1_rd |= 1 << bk
  }
  g.p0_rd = p0_rd; g.p1_rd = p1_rd
  g.wt_gnt = g.wt_req; g.wt_bank = 0; g.wt_port = 1
  if (!(p1_rd & 1)) { g.wt_bank = 0; g.wt_port = 1 }
  else if (!(p1_rd & 2)) { g.wt_bank = 1; g.wt_port = 1 }
  else if (!(p0_rd & 1)) { g.wt_bank = 0; g.wt_port = 0 }
  else if (!(p0_rd & 2)) { g.wt_bank = 1; g.wt_port = 0 }
  else g.wt_gnt = 0
  let busy = 0
  for (let bk = 0; bk < 2; bk++) if ((p0_rd >> bk) & 1 || (g.wt_gnt && !g.wt_port && g.wt_bank === bk)) busy |= 1 << bk
  g.img_p0_busy = busy
  const ws = st.img[st.wt_bank_q]
  g.wt_dout = (st.wt_port_q ? ws.dout1 : ws.dout0) >>> 0

  // ---------------------------------------------------------------- input_side.v
  g.pend_blocked = b(ii.pend_en && (busy >> ii.pend_bank) & 1)
  g.ring_room = b(((ii.row - c.free_row) & 127) < 24)
  g.image_ok = b(g.load_image && !g.image_in && g.ring_room && !((busy >> (ii.row & 1)) & 1) && !g.pend_blocked)
  g.in_ready = b((g.load_kernel && !g.kernel_done) || g.image_ok)
  const take = inp.in_valid && g.in_ready
  g.take_k = b(take && g.load_kernel)
  g.take_i = b(take && g.load_image)
  g.k_wr_en = g.take_k; g.k_wr_word = ii.k_count & 63; g.k_wr_data = inp.in_data >>> 0
  g.held = ii.col & 3
  const left_in_row = (c.n - ii.col) & 127
  g.row_ends = b(left_in_row <= 4)
  g.m = g.row_ends ? left_in_row & 7 : 4
  g.bytes_now = (g.held + g.m) & 15
  for (let k = 0; k < 7; k++) {
    const s = k - g.held
    g.combined[k] = (s >= 0 && s < 4 ? byteOf(inp.in_data, s) : 0) | (k < 3 ? byteOf(ii.hold, k) : 0)
  }
  const word_addr = ((ii.slot >> 1) << 4) | ((ii.col >> 2) & 15)
  g.ia_en = b(g.take_i && !ii.finished); g.ia_bank = ii.row & 1; g.ia_addr = word_addr
  g.ia_data = pack4(g.combined, 0)
  g.ia_mask = g.bytes_now >= 4 ? 0b1111 : g.bytes_now === 3 ? 0b0111 : g.bytes_now === 2 ? 0b0011 : 0b0001
  g.ib_en = b(ii.pend_en && !g.pend_blocked); g.ib_bank = ii.pend_bank; g.ib_addr = ii.pend_addr
  g.ib_data = ii.pend_data; g.ib_mask = ii.pend_mask

  // ---------------------------------------------------------------- image_ram.v (ports)
  const wt_addr = 192 + g.wt_word
  for (let bk = 0; bk < 2; bk++) {
    const p0 = g.img_p0[bk], p1 = g.img_p1[bk]
    clear(p0); clear(p1)
    for (let f = 0; f < 4; f++) if (g.px_rd_en[f] && g.px_rd_bank[f] === bk) { p0.csb = 0; p0.addr = g.px_rd_addr[f] }
    if (g.bt_rd0_en && g.bt_rd_bank === bk) { p0.csb = 0; p0.addr = g.bt_rd0_addr }
    if (!((p0_rd >> bk) & 1)) {
      if (g.wt_gnt && !g.wt_port && g.wt_bank === bk) { p0.csb = 0; p0.addr = wt_addr }
      else if (g.k_wr_en) { p0.csb = 0; p0.web = 0; p0.addr = 192 + g.k_wr_word; p0.din = g.k_wr_data; p0.mask = 0b1111 }
      else if (g.ia_en && g.ia_bank === bk) { p0.csb = 0; p0.web = 0; p0.addr = g.ia_addr; p0.din = g.ia_data; p0.mask = g.ia_mask }
      else if (g.ib_en && g.ib_bank === bk) { p0.csb = 0; p0.web = 0; p0.addr = g.ib_addr; p0.din = g.ib_data; p0.mask = g.ib_mask }
    }
    for (let f = 4; f < 8; f++) if (g.px_rd_en[f] && g.px_rd_bank[f] === bk) { p1.csb = 0; p1.addr = g.px_rd_addr[f] }
    if (g.bt_rd1_en && g.bt_rd_bank === bk) { p1.csb = 0; p1.addr = g.bt_rd1_addr }
    if (!((p1_rd >> bk) & 1) && g.wt_gnt && g.wt_port && g.wt_bank === bk) { p1.csb = 0; p1.addr = wt_addr }
  }

  // ---------------------------------------------------------------- weight_feeder.v (token)
  g.tok_w = byteOf(wf.head, wf.s2_lane)
  g.tok_shift = wf.tok_shift; g.tok_mac = wf.tok_mac; g.tok_first = wf.tok_first; g.tok_drain = wf.tok_drain
  g.tok_load = wf.tok_load; g.tok_cap = wf.tok_cap; g.tok_emit = wf.tok_emit
  g.tok_last = wf.tok_last; g.tok_tag = wf.tok_tag
  g.top_res_valid = st.top_res_valid

  // ---------------------------------------------------------------- pe_array.v / pe.v
  for (let i = 0; i < 8; i++) {
    for (let j = 0; j < 8; j++) {
      const n = 8 * i + j
      if (i === 0) {
        g.pe_w_in[n] = g.tok_w; g.pe_shift_in[n] = g.tok_shift; g.pe_mac_in[n] = g.tok_mac
        g.pe_first_in[n] = g.tok_first; g.pe_load_in[n] = g.tok_load; g.pe_cap_in[n] = g.tok_cap
        g.pe_drain_in[n] = g.tok_drain; g.pe_last_in[n] = g.tok_last; g.pe_tag_in[n] = g.tok_tag
      } else {
        const a = n - 8
        g.pe_w_in[n] = pe.w_q[a]; g.pe_shift_in[n] = pe.shift_q[a]; g.pe_mac_in[n] = pe.mac_q[a]
        g.pe_first_in[n] = pe.first_q[a]; g.pe_load_in[n] = pe.load_q[a]; g.pe_cap_in[n] = pe.cap_q[a]
        g.pe_drain_in[n] = pe.drain_q[a]; g.pe_last_in[n] = pe.last_q[a]; g.pe_tag_in[n] = pe.tag_q[a]
      }
      if (j === 7) { g.pe_x_in[n] = g.feeder_px[i]; g.pe_xtag_in[n] = g.feeder_ptag[i] }
      else { g.pe_x_in[n] = pe.x_q[n + 1]; g.pe_xtag_in[n] = pe.x_tag[n + 1] }
      if (i === 7) { g.pe_x_dn[n] = g.bottom_px[j]; g.pe_xdn_tag[n] = g.bottom_tag[j]; g.pe_acc_dn[n] = 0 }
      else { g.pe_x_dn[n] = pe.x_q[n + 8]; g.pe_xdn_tag[n] = pe.x_tag[n + 8]; g.pe_acc_dn[n] = pe.acc[n + 8] }
      g.pe_product[n] = pe.x_q[n] * pe.w_q[n]
      g.pe_acc_next[n] = ((pe.first_q[n] ? 0 : pe.acc[n]) + g.pe_product[n]) & 0xffffff
      g.pe_finish[n] = b(pe.mac_q[n] && pe.last_q[n])
    }
  }
  for (let j = 0; j < 8; j++) { g.top_res[j] = pe.acc[j]; g.top_res_tag[j] = pe.res_tag[j] }

  // ---------------------------------------------------------------- rescale.v x 8
  g.row_valid = st.rs.valid_out[0]
  for (let j = 0; j < 8; j++) g.row_pixels[j] = st.rs.pixel[j]

  // ---------------------------------------------------------------- output_writer.v
  {
    const wout = c.wout_r
    const r = (wr.tile_r0 + wr.row_idx) & 127
    const row_in = r < wout
    g.wr_tile_last_in_band = b(((wr.tile_c0 + 8) & 127) >= wout)
    g.wr_tile_last_band = b(((wr.tile_r0 + 8) & 127) >= wout)
    let col_ok = 0
    for (let j = 0; j < 8; j++) if (row_in && wr.tile_c0 + j < wout) col_ok |= 1 << j
    const addr_a = ((r & 15) << 4) | ((wr.tile_c0 >> 2) & 15)
    g.wr_r = r; g.wr_col_ok = col_ok
    if (g.row_valid) {
      g.wr_en = b((col_ok & 15) !== 0); g.wr_addr = addr_a
      g.wr_data = pack4(Array.from(g.row_pixels), 0); g.wr_mask = col_ok & 15
    } else {
      g.wr_en = wr.pend_en; g.wr_addr = wr.pend_addr; g.wr_data = wr.pend_data; g.wr_mask = wr.pend_mask
    }
    g.rows_ready = wr.rows_ready
  }

  // ---------------------------------------------------------------- output_side.v
  {
    const wout = c.wout_r
    g.os_last_w = ((((wout >> 2) & 15) + b((wout & 3) !== 0)) - 1) & 15
    g.out_valid = os.out_valid; g.out_data = os.out_data
    g.os_transfer = b(os.out_valid && inp.out_ready)
    const occupied = (os.out_valid + os.skid_valid + os.in_flight - g.os_transfer) & 3
    g.os_room = b(occupied < 2)
    const rows_done = os.rows_read === wout
    g.os_can_read = b(g.out_active && g.os_room && !rows_done && os.rows_read < wr.rows_ready)
    g.os_do_flush = b(g.out_active && g.os_room && rows_done && !os.flushed && !os.in_flight && os.h !== 0)
    g.os_rd_en = g.os_can_read
    g.os_rd_addr = ((os.rows_read & 15) << 4) | os.rd_w
    g.os_dout = st.out.dout1 >>> 0
    const keep = os.in_n === 1 ? 0xff : os.in_n === 2 ? 0xffff : os.in_n === 3 ? 0xffffff : 0xffffffff
    const data_in = os.in_flush ? 0 : (g.os_dout & keep) >>> 0
    for (let k = 0; k < 7; k++) {
      const s = k - os.h
      g.os_combined[k] = (s >= 0 && s < 4 ? byteOf(data_in, s) : 0) | (k < 3 ? byteOf(os.hold, k) : 0)
    }
    g.os_total = (os.h + (os.in_flush ? 0 : os.in_n)) & 15
    g.os_emit = b(os.in_flight && (os.in_flush || g.os_total >= 4))
    g.os_head_free = b(!os.out_valid || (g.os_transfer && !os.skid_valid))
  }

  // ---------------------------------------------------------------- out_ram.v
  {
    const p0 = g.out_p0, p1 = g.out_p1
    p0.csb = g.wr_en ? 0 : 1; p0.web = g.wr_en ? 0 : 1; p0.mask = g.wr_mask; p0.addr = g.wr_addr; p0.din = g.wr_data
    p1.csb = g.os_rd_en ? 0 : 1; p1.web = 1; p1.mask = 0; p1.addr = g.os_rd_addr; p1.din = 0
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
    const { r0, c0, u, idx, wi, k, n, wout_r, out_pixels, free_wait, km1, s0 } = c
    const lastrow = u === km1
    // configuration (on accept) and the derived numbers (every cycle, from the old values)
    if (g.job_accept) {
      c.n = inp.cfg_image_size & 127; c.k = inp.cfg_kernel_size & 31
      c.scale = inp.cfg_scale & 255; c.shift = inp.cfg_shift & 31
      const ck = inp.cfg_kernel_size & 31
      c.kernel_words_r = (((ck * ck) + 3) >> 2) & 127
    }
    c.wout_r = (n - k + 1) & 127
    c.out_pixels = (wout_r * wout_r) & 4095
    c.total_words_r = ((out_pixels + 3) >> 2) & 1023
    const len_k = (k + 3) & 0b111100
    const s0_k = ((len_k - k) & 63) >= 2 ? 5 : 9
    c.km1 = (k - 1) & 31; c.len = len_k; c.s0 = s0_k; c.s0p7 = (s0_k + 7) & 63
    c.kps = (s0_k + k + 6) & 63; c.len0 = (s0_k + k + 10) & 0b111100
    // command fields and loop counters (data registers)
    if (g.job_accept) {
      c.r0 = 0; c.c0 = 0; c.u = 0; c.idx = 0; c.wi = 0; c.r0_slot = 0
    } else if (g.issue) {
      c.cmd_lane = wi & 3; c.cmd_slot = g.slot; c.cmd_col = g.col
      c.cmd_row = (r0 + u) & 127
      if (g.is_mac) c.wi = g.is_last ? 0 : (wi + 1) & 255
      if (g.row_end) {
        c.idx = 0
        if (lastrow) {
          c.u = 0
          if (g.last_tile_in_band) {
            c.c0 = 0; c.r0 = (r0 + 8) & 127
            c.r0_slot = c.r0_slot >= 16 ? (c.r0_slot - 16) & 31 : (c.r0_slot + 8) & 31
          } else c.c0 = (c0 + 8) & 127
        } else c.u = (u + 1) & 31
      } else c.idx = (idx + 1) & 63
    }
    if (rst) {
      c.state = S_IDLE; c.ready = 0
      c.cmd_shift = 0; c.cmd_mac = 0; c.cmd_first = 0; c.cmd_load = 0; c.cmd_cap = 0; c.cmd_bot = 0
      c.cmd_drain = 0; c.cmd_emit = 0; c.drain_cnt = 0; c.cmd_pop = 0; c.seq_done = 0; c.phase = 0
      c.cmd_tag = -1; c.cmd_last = 0
    } else {
      c.state = g.next_state
      c.ready = b(g.next_state === S_IDLE)
      c.phase = (c.phase + 1) & 3
      c.cmd_shift = b(g.issue && g.is_shift); c.cmd_mac = b(g.issue && g.is_mac); c.cmd_first = b(g.issue && g.is_first)
      c.cmd_drain = b(c.drain_cnt !== 0 && !(c.drain_cnt & 1))
      c.cmd_emit = c.drain_cnt & 1
      if (g.issue && g.is_last) c.drain_cnt = 1
      else if (c.drain_cnt !== 0) c.drain_cnt = (c.drain_cnt + 1) & 15
      c.cmd_load = b(g.issue && g.is_load); c.cmd_cap = b(g.issue && g.is_cap); c.cmd_bot = b(g.issue && g.is_bot)
      c.cmd_pop = b(g.issue && g.is_mac && ((wi & 3) === 3 || g.is_last))
      if (g.job_accept) c.seq_done = 0
      else if (g.issue && g.row_end && lastrow && g.last_tile_in_band && g.last_band) c.seq_done = 1
      // shadows: the command's tile, kernel row and (base-style) step v + 7 of a MAC
      const step = u === 0 ? idx - s0 : idx + 7
      c.cmd_tag = g.issue ? cmdTag(r0, c0, u, Math.max(0, step) & 63) : -1
      c.cmd_last = b(g.issue && g.is_last)
    }
    if (rst || g.job_accept) { c.free_wait = 0; c.free_row = 0 }
    else {
      if (g.issue && g.row_end && lastrow && g.last_tile_in_band) c.free_wait = 15
      else if (free_wait !== 0) c.free_wait = (free_wait - 1) & 15
      if (free_wait === 1) c.free_row = r0
    }
  }

  // ---------------------------------------------------------------- input_side.v
  {
    const ii = st.inp
    const go = g.take_i && !ii.finished
    if (go) {
      ii.pend_bank = ii.row & 1
      ii.pend_addr = ((((ii.slot >> 1) << 4) | ((ii.col >> 2) & 15)) + 1) & 255
      ii.pend_data = g.combined[4] | (g.combined[5] << 8) | (g.combined[6] << 16)
      ii.pend_mask = g.bytes_now === 7 ? 0b0111 : g.bytes_now === 6 ? 0b0011 : 0b0001
    }
    if (rst || g.job_accept) {
      ii.k_count = 0; ii.row = 0; ii.slot = 0; ii.col = 0; ii.finished = 0; ii.pend_en = 0; ii.hold = 0
    } else {
      if (g.take_k) ii.k_count = (ii.k_count + 1) & 127
      if (go && g.row_ends && g.bytes_now > 4) ii.pend_en = 1
      else if (!g.pend_blocked) ii.pend_en = 0
      if (go) {
        ii.hold = g.row_ends ? shr32(inp.in_data >>> 0, 8 * g.m) & 0xffffff
                             : g.combined[4] | (g.combined[5] << 8) | (g.combined[6] << 16)
        if (!g.row_ends) ii.col = (ii.col + 4) & 127
        else if (ii.row === ((g.n - 1) & 127)) ii.finished = 1
        else {
          ii.row = (ii.row + 1) & 127
          ii.slot = ii.slot === 23 ? 0 : (ii.slot + 1) & 31
          ii.col = (4 - g.m) & 7
        }
      }
    }
  }

  // ---------------------------------------------------------------- bottom_feeder.v
  {
    const bt = st.bt, fd = st.fd
    const bank = bt.s1_bank
    if (bt.s1_lo) { bt.lo_q = bank ? st.img[1].dout1 : st.img[0].dout1; bt.lo_tag = bt.s1_tag }
    if (bt.s1_hi0) { bt.hi_q = bank ? st.img[1].dout0 : st.img[0].dout0; bt.hi_tag = bt.s1_tag < 0 ? -1 : bt.s1_tag + 4 }
    if (bt.s1_hi1) { bt.hi_q = bank ? st.img[1].dout1 : st.img[0].dout1; bt.hi_tag = bt.s1_tag < 0 ? -1 : bt.s1_tag + 4 }
    bt.s1_bank = g.bt_rd_bank
    // shadow: image row r0 + u + 8, column c0 of the bytes being read
    const bot = st.fd.next_bot[7], cap = st.fd.next_cap[7]
    if (bot || cap) {
      const c7 = bot ? fd.next_col[7] : (fd.next_col[7] - 1) & 127
      bt.s1_tag = posTag((fd.next_row[7] + 8) & 127, c7 & ~7)
    }
    if (rst) { bt.s1_lo = 0; bt.s1_hi0 = 0; bt.s1_hi1 = 0 }
    else { bt.s1_lo = bot; bt.s1_hi0 = g.bt_rd0_en; bt.s1_hi1 = b(cap && g.small_k) }
  }
  // ---------------------------------------------------------------- pixel_feeder.v x 8
  {
    const fd = st.fd
    for (let f = 0; f < 8; f++) {
      const sram = st.img[fd.s1_bank[f]]
      if (fd.s1_read[f]) fd.word_q[f] = f < 4 ? sram.dout0 : sram.dout1
      fd.s2_lane[f] = fd.s1_lane[f]; fd.s2_ptag[f] = fd.s1_ptag[f]
      fd.s1_bank[f] = g.px_rd_bank[f]; fd.s1_lane[f] = g.fd_lane[f]; fd.s1_ptag[f] = g.fd_ptag[f]
      fd.next_slot[f] = g.fd_cmd_slot[f]; fd.next_col[f] = g.fd_cmd_col[f]; fd.next_row[f] = g.fd_cmd_row[f]
      if (rst) { fd.s1_read[f] = 0; fd.next_shift[f] = 0; fd.next_bot[f] = 0; fd.next_cap[f] = 0 }
      else {
        fd.s1_read[f] = g.px_rd_en[f]; fd.next_shift[f] = g.fd_cmd_shift[f]
        fd.next_bot[f] = g.fd_cmd_bot[f]; fd.next_cap[f] = g.fd_cmd_cap[f]
      }
    }
  }

  st.wt_bank_q = g.wt_bank; st.wt_port_q = g.wt_port

  // ---------------------------------------------------------------- weight_feeder.v
  {
    const wf = st.wf
    wf.s2_lane = wf.s1_lane; wf.s1_lane = g.cmd_lane
    wf.tok_tag = wf.s1_tag; wf.s1_tag = g.cmd_tag
    wf.tok_last = wf.s1_last; wf.s1_last = g.cmd_last
    if (rst) {
      wf.s1_shift = 0; wf.s1_mac = 0; wf.s1_first = 0; wf.s1_drain = 0; wf.s1_load = 0; wf.s1_cap = 0; wf.s1_emit = 0; wf.s1_pop = 0
      wf.tok_shift = 0; wf.tok_mac = 0; wf.tok_first = 0; wf.tok_drain = 0; wf.tok_load = 0; wf.tok_cap = 0; wf.tok_emit = 0; wf.s2_pop = 0
    } else {
      wf.tok_shift = wf.s1_shift; wf.s1_shift = g.cmd_shift
      wf.tok_mac = wf.s1_mac; wf.s1_mac = g.cmd_mac
      wf.tok_first = wf.s1_first; wf.s1_first = g.cmd_first
      wf.tok_drain = wf.s1_drain; wf.s1_drain = g.cmd_drain
      wf.tok_load = wf.s1_load; wf.s1_load = g.cmd_load
      wf.tok_cap = wf.s1_cap; wf.s1_cap = g.cmd_cap
      wf.tok_emit = wf.s1_emit; wf.s1_emit = g.cmd_emit
      wf.s2_pop = wf.s1_pop; wf.s1_pop = g.cmd_pop
    }
    const { count, in_flight } = wf
    if (g.wf_pop) {
      wf.head = (count === 2 ? wf.next : g.wt_dout) >>> 0
      if (in_flight) wf.next = g.wt_dout
    } else if (in_flight) {
      if (count === 0) wf.head = g.wt_dout
      else wf.next = g.wt_dout
    }
    if (rst || g.job_accept) { wf.count = 0; wf.in_flight = 0; wf.fetch = 0 }
    else {
      wf.count = g.wf_after
      const gr = g.wt_req && g.wt_gnt
      wf.in_flight = b(gr)
      if (gr) wf.fetch = wf.fetch === ((g.kernel_words - 1) & 63) ? 0 : (wf.fetch + 1) & 63
    }
  }
  st.top_res_valid = rst ? 0 : g.tok_emit

  // ---------------------------------------------------------------- pe.v x 64
  {
    const pe = st.pe
    for (let n = 0; n < 64; n++) {
      const capOld = pe.cap_q[n], macOld = pe.mac_q[n], drainOld = pe.drain_q[n]
      pe.w_q[n] = g.pe_w_in[n]
      if (g.pe_load_in[n]) { pe.x_q[n] = pe.s_q[n]; pe.x_tag[n] = pe.s_tag[n] }
      else if (g.pe_shift_in[n]) { pe.x_q[n] = g.pe_x_in[n]; pe.x_tag[n] = g.pe_xtag_in[n] }
      if (capOld) { pe.s_q[n] = g.pe_x_dn[n]; pe.s_tag[n] = g.pe_xdn_tag[n] }
      // shadow: a finished sum sits in acc (set by the last MAC, moved up by drain)
      if (macOld) {
        pe.acc[n] = g.pe_acc_next[n]
        pe.res_valid_q[n] = g.pe_finish[n]
        if (g.pe_finish[n]) {
          const t = unCmdTag(pe.tag_q[n])
          pe.res_tag[n] = posTag(t.r0 + (n >> 3), t.c0 + (n & 7))
        }
      } else if (drainOld) {
        pe.acc[n] = g.pe_acc_dn[n]
        pe.res_valid_q[n] = n < 56 ? pe.res_valid_q[n + 8] : 0
        pe.res_tag[n] = n < 56 ? pe.res_tag[n + 8] : -1
      }
      pe.tag_q[n] = g.pe_tag_in[n]
      pe.last_q[n] = g.pe_last_in[n]
      if (rst) {
        pe.shift_q[n] = 0; pe.mac_q[n] = 0; pe.first_q[n] = 0; pe.load_q[n] = 0; pe.cap_q[n] = 0; pe.drain_q[n] = 0
      } else {
        pe.shift_q[n] = g.pe_shift_in[n]; pe.mac_q[n] = g.pe_mac_in[n]; pe.first_q[n] = g.pe_first_in[n]
        pe.load_q[n] = g.pe_load_in[n]; pe.cap_q[n] = g.pe_cap_in[n]; pe.drain_q[n] = g.pe_drain_in[n]
      }
    }
  }

  // ---------------------------------------------------------------- rescale.v x 8
  {
    const rs = st.rs
    const half = g.shift === 0 ? 0 : 2 ** (g.shift - 1)
    for (let j = 0; j < 8; j++) {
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
    const { row_idx, tile_r0, tile_c0, ready_update, new_ready } = wr
    if (rst || g.job_accept) {
      wr.row_idx = 0; wr.pend_en = 0; wr.ready_update = 0; wr.rows_ready = 0
    } else {
      wr.pend_en = b(g.row_valid && (g.wr_col_ok >> 4) !== 0)
      if (g.row_valid) {
        wr.row_idx = (row_idx + 1) & 7
        wr.ready_update = b(row_idx === 7 && g.wr_tile_last_in_band)
        wr.new_ready = g.wr_tile_last_band ? g.wout : (tile_r0 + 8) & 127
      } else wr.ready_update = 0
      if (ready_update) wr.rows_ready = new_ready
    }
    if (g.job_accept) { wr.tile_r0 = 0; wr.tile_c0 = 0 }
    else if (g.row_valid && row_idx === 7) {
      if (g.wr_tile_last_in_band) { wr.tile_c0 = 0; wr.tile_r0 = (tile_r0 + 8) & 127 }
      else wr.tile_c0 = (tile_c0 + 8) & 127
    }
    const addr_a = ((g.wr_r & 15) << 4) | ((tile_c0 >> 2) & 15)
    wr.pend_addr = (addr_a + 1) & 255
    wr.pend_data = pack4(Array.from(g.row_pixels), 4)
    wr.pend_mask = (g.wr_col_ok >> 4) & 15
  }

  // ---------------------------------------------------------------- output_side.v
  {
    const os = st.os
    const { in_flight, in_flush, rd_w, skid_valid } = os
    const comb7 = g.os_combined
    const lo4 = pack4(comb7, 0)
    if (g.os_can_read) { os.in_n = rd_w === g.os_last_w ? ((g.wout & 3) === 0 ? 4 : g.wout & 3) : 4; os.in_flush = 0 }
    if (g.os_do_flush) os.in_flush = 1
    if (g.job_accept) os.hold = 0
    else if (in_flight) os.hold = g.os_emit ? (comb7[4] | (comb7[5] << 8) | (comb7[6] << 16)) : (comb7[0] | (comb7[1] << 8) | (comb7[2] << 16))
    const oldSkid = os.skid_data
    if (g.os_transfer && skid_valid) os.out_data = oldSkid
    else if (g.os_emit && g.os_head_free) os.out_data = lo4
    if (g.os_emit && !(g.os_head_free && !(g.os_transfer && skid_valid))) os.skid_data = lo4
    if (rst || g.job_accept) {
      os.rows_read = 0; os.rd_w = 0; os.flushed = 0; os.in_flight = 0; os.out_valid = 0; os.skid_valid = 0; os.words_sent = 0; os.h = 0
    } else {
      os.in_flight = b(g.os_can_read || g.os_do_flush)
      if (g.os_can_read) {
        if (rd_w === g.os_last_w) { os.rd_w = 0; os.rows_read = (os.rows_read + 1) & 127 }
        else os.rd_w = (rd_w + 1) & 15
      }
      if (g.os_do_flush) os.flushed = 1
      if (in_flight) os.h = in_flush ? 0 : g.os_total & 3
      if (g.os_transfer) os.out_valid = b(skid_valid || g.os_emit)
      else if (g.os_emit) os.out_valid = 1
      if (g.os_emit && !g.os_head_free) os.skid_valid = 1
      else if (g.os_transfer) os.skid_valid = 0
      if (g.os_transfer) os.words_sent = (os.words_sent + 1) & 1023
    }
  }

  sramEdge(st.img[0], g.img_p0[0], g.img_p1[0])
  sramEdge(st.img[1], g.img_p0[1], g.img_p1[1])
  sramEdge(st.out, g.out_p0, g.out_p1)
  st.cycle++
}
