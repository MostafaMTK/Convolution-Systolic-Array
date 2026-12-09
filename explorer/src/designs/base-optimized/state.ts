// =============================================================================
// state.ts - registers and wires of the BASE-OPTIMIZED design (designs/base-optimized/rtl)
// =============================================================================
// Same job FSM as the base design, but a much faster datapath:
//   * the image loads WHILE computing, into a 24-row ring (image_ram), and the kernel lives
//     in the image macros too (addresses 192..255, both banks)
//   * every PE has a shadow pixel s_q: the next kernel row's window is captured from the PE
//     below (cap) and loaded in one cycle (load), so kernel rows 1..K-1 need no refill;
//     row 7 captures from the bottom feeder (image row r0 + u + 8)
//   * finished sums leave through acc itself (drain), no separate result chain
//   * a weight queue reads the kernel from the image RAM on free ports
//   * the output buffer is one 1 KB macro with row slots; the output side packs rows into
//     words with a hold register and a skid buffer, so it sends a word every cycle
// Field names follow the RTL; names shared with the base design keep the base meaning so the
// base array view can draw this array too. *_tag and last_q / res_valid_q are shadows.
// =============================================================================
import type { Sram } from '../../sim/sram'
import { newSram } from '../../sim/sram'
export type { Inputs } from '../types'

export const S_IDLE = 0, S_LOAD_KERNEL = 1, S_LOAD_IMAGE = 2, S_COMPUTE = 3, S_FINISH = 4, S_DONE = 5
export const STATE_NAMES = ['IDLE', 'LOAD_KERNEL', 'LOAD_IMAGE', 'COMPUTE', 'FINISH', 'DONE']

export interface State {
  ctrl: {
    state: number; ready: number; n: number; k: number; scale: number; shift: number
    kernel_words_r: number; wout_r: number; out_pixels: number; total_words_r: number
    r0: number; c0: number; u: number; idx: number; wi: number; phase: number
    len0: number; len: number; s0: number; s0p7: number; kps: number; km1: number; r0_slot: number
    drain_cnt: number; seq_done: number; free_wait: number; free_row: number
    cmd_shift: number; cmd_mac: number; cmd_first: number; cmd_drain: number; cmd_emit: number
    cmd_load: number; cmd_cap: number; cmd_bot: number; cmd_lane: number; cmd_pop: number
    cmd_slot: number; cmd_col: number
    cmd_tag: number; cmd_row: number; cmd_last: number     // shadow
  }
  inp: {
    k_count: number; row: number; col: number; hold: number; finished: number; slot: number
    pend_en: number; pend_bank: number; pend_addr: number; pend_data: number; pend_mask: number
  }
  fd: {
    next_shift: Uint8Array; next_bot: Uint8Array; next_cap: Uint8Array; next_slot: Uint8Array; next_col: Uint8Array
    s1_read: Uint8Array; s1_bank: Uint8Array; s1_lane: Uint8Array; s2_lane: Uint8Array; word_q: Uint32Array
    next_row: Uint8Array; next_tag: Int32Array; s1_ptag: Int32Array; s2_ptag: Int32Array   // shadow
  }
  bt: {
    s1_lo: number; s1_hi0: number; s1_hi1: number; s1_bank: number; lo_q: number; hi_q: number
    s1_tag: number; lo_tag: number; hi_tag: number          // shadow: pixel (R, c) of byte 0
  }
  img: [Sram, Sram]
  wt_bank_q: number; wt_port_q: number
  wf: {
    s1_shift: number; s1_mac: number; s1_first: number; s1_drain: number; s1_load: number; s1_cap: number
    s1_emit: number; s1_pop: number; s2_pop: number; s1_lane: number; s2_lane: number
    tok_shift: number; tok_mac: number; tok_first: number; tok_drain: number; tok_load: number
    tok_cap: number; tok_emit: number
    head: number; next: number; count: number; in_flight: number; fetch: number
    s1_tag: number; tok_tag: number; s1_last: number; tok_last: number    // shadow
  }
  top_res_valid: number
  pe: {
    w_q: Uint8Array; shift_q: Uint8Array; mac_q: Uint8Array; first_q: Uint8Array; load_q: Uint8Array
    cap_q: Uint8Array; drain_q: Uint8Array; x_q: Uint8Array; acc: Uint32Array; s_q: Uint8Array
    // shadow: last MAC bit, a finished sum sits here, tags; res_q is acc (the same array)
    last_q: Uint8Array; res_valid_q: Uint8Array; res_q: Uint32Array
    tag_q: Int32Array; x_tag: Int32Array; s_tag: Int32Array; res_tag: Int32Array
  }
  rs: {
    product: Float64Array; valid_1: Uint8Array; valid_out: Uint8Array; pixel: Uint8Array
    tag1: Int32Array; tag2: Int32Array
  }
  wr: {
    tile_r0: number; tile_c0: number; row_idx: number; pend_en: number; pend_addr: number
    pend_data: number; pend_mask: number; ready_update: number; new_ready: number; rows_ready: number
  }
  out: Sram
  os: {
    rows_read: number; rd_w: number; flushed: number; in_flight: number; in_flush: number; in_n: number
    skid_data: number; skid_valid: number; hold: number; h: number
    out_valid: number; out_data: number; words_sent: number
  }
  cycle: number
}

export function newState(): State {
  const u8 = (n: number) => new Uint8Array(n)
  const m1 = (n: number) => new Int32Array(n).fill(-1)
  const acc = new Uint32Array(64)
  return {
    ctrl: {
      state: S_IDLE, ready: 0, n: 0, k: 0, scale: 0, shift: 0,
      kernel_words_r: 0, wout_r: 0, out_pixels: 0, total_words_r: 0,
      r0: 0, c0: 0, u: 0, idx: 0, wi: 0, phase: 0, len0: 0, len: 0, s0: 0, s0p7: 0, kps: 0, km1: 0, r0_slot: 0,
      drain_cnt: 0, seq_done: 0, free_wait: 0, free_row: 0,
      cmd_shift: 0, cmd_mac: 0, cmd_first: 0, cmd_drain: 0, cmd_emit: 0, cmd_load: 0, cmd_cap: 0, cmd_bot: 0,
      cmd_lane: 0, cmd_pop: 0, cmd_slot: 0, cmd_col: 0, cmd_tag: -1, cmd_row: 0, cmd_last: 0,
    },
    inp: { k_count: 0, row: 0, col: 0, hold: 0, finished: 0, slot: 0, pend_en: 0, pend_bank: 0, pend_addr: 0, pend_data: 0, pend_mask: 0 },
    fd: {
      next_shift: u8(8), next_bot: u8(8), next_cap: u8(8), next_slot: u8(8), next_col: u8(8),
      s1_read: u8(8), s1_bank: u8(8), s1_lane: u8(8), s2_lane: u8(8), word_q: new Uint32Array(8),
      next_row: u8(8), next_tag: m1(8), s1_ptag: m1(8), s2_ptag: m1(8),
    },
    bt: { s1_lo: 0, s1_hi0: 0, s1_hi1: 0, s1_bank: 0, lo_q: 0, hi_q: 0, s1_tag: -1, lo_tag: -1, hi_tag: -1 },
    img: [newSram(256), newSram(256)],
    wt_bank_q: 0, wt_port_q: 0,
    wf: {
      s1_shift: 0, s1_mac: 0, s1_first: 0, s1_drain: 0, s1_load: 0, s1_cap: 0, s1_emit: 0, s1_pop: 0, s2_pop: 0,
      s1_lane: 0, s2_lane: 0, tok_shift: 0, tok_mac: 0, tok_first: 0, tok_drain: 0, tok_load: 0, tok_cap: 0, tok_emit: 0,
      head: 0, next: 0, count: 0, in_flight: 0, fetch: 0, s1_tag: -1, tok_tag: -1, s1_last: 0, tok_last: 0,
    },
    top_res_valid: 0,
    pe: {
      w_q: u8(64), shift_q: u8(64), mac_q: u8(64), first_q: u8(64), load_q: u8(64), cap_q: u8(64), drain_q: u8(64),
      x_q: u8(64), acc, s_q: u8(64), last_q: u8(64), res_valid_q: u8(64), res_q: acc,
      tag_q: m1(64), x_tag: m1(64), s_tag: m1(64), res_tag: m1(64),
    },
    rs: { product: new Float64Array(8), valid_1: u8(8), valid_out: u8(8), pixel: u8(8), tag1: m1(8), tag2: m1(8) },
    wr: { tile_r0: 0, tile_c0: 0, row_idx: 0, pend_en: 0, pend_addr: 0, pend_data: 0, pend_mask: 0, ready_update: 0, new_ready: 0, rows_ready: 0 },
    out: newSram(256),
    os: {
      rows_read: 0, rd_w: 0, flushed: 0, in_flight: 0, in_flush: 0, in_n: 0, skid_data: 0, skid_valid: 0,
      hold: 0, h: 0, out_valid: 0, out_data: 0, words_sent: 0,
    },
    cycle: 0,
  }
}

/** structuredClone keeps res_q and acc the same array. */
export const cloneState = (s: State): State => structuredClone(s)

import type { PortReq } from '../../sim/sram'

export interface Sig {
  // controller
  ready: number; done: number; job_accept: number; load_kernel: number; load_image: number; out_active: number
  n: number; k: number; scale: number; shift: number; wout: number; kernel_words: number; total_words: number
  next_state: number; room_ok: number; slot: number; rows_needed: number; rows_ok: number
  row_start: number; band_start: number; issue: number; row_end: number
  is_shift: number; is_mac: number; is_v0: number; is_v1: number; is_load: number; is_first: number; is_last: number
  is_cap: number; is_bot: number; col: number; last_tile_in_band: number; last_band: number
  cmd_shift: number; cmd_mac: number; cmd_first: number; cmd_drain: number; cmd_emit: number; cmd_load: number
  cmd_cap: number; cmd_bot: number; cmd_lane: number; cmd_last: number; cmd_pop: number; cmd_slot: number; cmd_col: number; cmd_tag: number
  free_row: number; rows_read: number; all_sent: number
  // input side
  in_ready: number; kernel_done: number; image_done: number; image_in: number; rows_done: number
  ring_room: number; image_ok: number; pend_blocked: number; take_k: number; take_i: number
  k_wr_en: number; k_wr_word: number; k_wr_data: number
  ia_en: number; ia_bank: number; ia_addr: number; ia_data: number; ia_mask: number
  ib_en: number; ib_bank: number; ib_addr: number; ib_data: number; ib_mask: number
  row_ends: number; m: number; bytes_now: number; held: number; combined: number[]
  // pixel feeders
  fd_cmd_shift: Uint8Array; fd_cmd_row: Uint8Array; fd_cmd_bot: Uint8Array; fd_cmd_cap: Uint8Array; fd_cmd_slot: Uint8Array; fd_cmd_col: Uint8Array
  fd_slot: Uint8Array; px_rd_en: Uint8Array; px_rd_bank: Uint8Array; px_rd_addr: Uint16Array; fd_lane: Uint8Array
  fd_ptag: Int32Array; feeder_px: Uint8Array; feeder_ptag: Int32Array
  // bottom feeder
  small_k: number; bt_rd0_en: number; bt_rd1_en: number; bt_rd_bank: number; bt_rd0_addr: number; bt_rd1_addr: number
  bottom_px: Uint8Array; bottom_tag: Int32Array
  // image RAM and the weight port
  p0_rd: number; p1_rd: number; img_p0_busy: number
  wt_req: number; wt_gnt: number; wt_bank: number; wt_port: number; wt_word: number; wt_dout: number
  img_p0: [PortReq, PortReq]; img_p1: [PortReq, PortReq]
  // weight feeder
  wf_pop: number; wf_after: number
  tok_w: number; tok_shift: number; tok_mac: number; tok_first: number; tok_drain: number; tok_load: number
  tok_cap: number; tok_emit: number; tok_last: number; tok_tag: number
  // PE array (index 8*i + j)
  pe_w_in: Uint8Array; pe_shift_in: Uint8Array; pe_mac_in: Uint8Array; pe_first_in: Uint8Array
  pe_load_in: Uint8Array; pe_cap_in: Uint8Array; pe_drain_in: Uint8Array; pe_last_in: Uint8Array
  pe_x_in: Uint8Array; pe_x_dn: Uint8Array; pe_acc_dn: Uint32Array
  pe_tag_in: Int32Array; pe_xtag_in: Int32Array; pe_xdn_tag: Int32Array
  pe_product: Uint32Array; pe_acc_next: Uint32Array; pe_finish: Uint8Array
  top_res: Uint32Array; top_res_valid: number; top_res_tag: Int32Array
  // rescalers, writer, output side
  row_valid: number; row_pixels: Uint8Array
  wr_en: number; wr_addr: number; wr_data: number; wr_mask: number; wr_r: number; wr_col_ok: number
  wr_tile_last_in_band: number; wr_tile_last_band: number; rows_ready: number
  out_p0: PortReq; out_p1: PortReq
  os_rd_en: number; os_rd_addr: number; os_dout: number; os_transfer: number; os_room: number
  os_can_read: number; os_do_flush: number; os_emit: number; os_head_free: number; os_total: number
  os_last_w: number; os_combined: number[]
  words_sent: number; out_valid: number; out_data: number
  // compatibility with the base views (not wires of this RTL)
  image_words: number
}

export type Snap = import('../../sim/engine').Snapshot<State, Sig>
