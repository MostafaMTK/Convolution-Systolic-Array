// =============================================================================
// state.ts - registers and wires of the WS-OPTIMIZED design (designs/ws-optimized/rtl)
// =============================================================================
// The weight-stationary dataflow (snake of 64 PEs, pixels against the psums, streams A/B
// interleaved, split snake for K <= 4, four 8 x 8 chunks for K > 8), with these changes:
//   A1  full-speed output side (one word per cycle, a 2-slot skid)
//   A2  registered job constants; the output-room check is a running sum
//   A3  the image streams in DURING compute, into a ring of 28 rows (2 x 1 KB)
//   A4  the kernel lives in the image macros; ONE 1 KB output macro (3 KB in all)
//   B2  no weight tag: a PE keeps the first token that reaches it while its shadow is free
//   B3  vertical pixel reuse: feeder i+1 takes feeder i's stream-B word as its stream A
//   B4  no valid / final bits in the PEs: the writer follows the segment order itself
// PE arrays are indexed by snake position S = 8i + p. Fields marked "shadow" are not in the
// RTL: the views use them (valid bits along the snake, image positions of pixels).
// =============================================================================
import type { PortReq, Sram } from '../../sim/sram'
import { newSram } from '../../sim/sram'
export type { Inputs } from '../types'

// state 2 is never used (the image loads during COMPUTE)
export const S_IDLE = 0, S_LOAD_KERNEL = 1, S_COMPUTE = 3, S_FINISH = 4, S_DONE = 5
export const STATE_NAMES = ['IDLE', 'LOAD_KERNEL', '(unused)', 'COMPUTE', 'FINISH', 'DONE']

export interface Packer { pnd_v: number; pnd_w: number; pnd_d: number; pnd_m: number; q: number; mw: number; asm_d: number; asm_m: number }

export interface State {
  ctrl: {
    state: number; ready: number; n: number; k: number; scale: number; shift: number
    kernel_words_r: number; image_words_r: number; wout_r: number; out_pixels: number; total_words_r: number
    phase: number; nx_r: number; nx_ci: number; pending: number; pend_cnt: number
    pd_r: number; pd_ci: number; cur_r: number; cur_ci: number; cur_valid: number; j: number; wl_quiet: number
    pair_end: number; hist: number; free_row: number; settle: number
    wl_start: number; wl_ci: number; fd_start: number; fd_ra: number; fd_v0w: number
    cmd_b: number; cmd_m: number; cmd_rd: number; cmd_sw: number
    cmd_v: number; cmd_v2: number; cmd_f: number; cmd_tag: number; cmd_tag2: number   // shadow
  }
  inp: {
    k_count: number; i_count: number; row: number; slot: number; col: number; hold: number; finished: number
    pend_en: number; pend_bank: number; pend_addr: number; pend_data: number; pend_mask: number
  }
  fd: {
    dly: Uint8Array; tc: Uint8Array; ra_q: Uint8Array; v0w_q: Uint8Array
    s1_read: Uint8Array; s2_read: Uint8Array; s1_bnk: Uint8Array; s2_bnk: Uint8Array
    s1_oka: Uint8Array; s1_okb: Uint8Array; s2_oka: Uint8Array; s2_okb: Uint8Array
    s1_col: Uint8Array; s2_col: Uint8Array
    nxt_a: Uint32Array; nxt_b: Uint32Array; cur_a: Uint32Array; cur_b: Uint32Array; pixel: Uint8Array
    // shadow: image position of byte 0 of each word (stream A / B), of the pixel
    s1_taga: Int32Array; s1_tagb: Int32Array; s2_taga: Int32Array; s2_tagb: Int32Array
    nxt_a_tag: Int32Array; nxt_b_tag: Int32Array; cur_a_tag: Int32Array; cur_b_tag: Int32Array; pixel_tag: Int32Array
  }
  img: [Sram, Sram]
  imgq: { p1_rd_q: number; p1_dout: Uint32Array; wt_rd_q: number; wt_bank_q: number; wt_dout: number }
  pf: {
    d_sw: number; d_rd: number; p: number; sw: number
    d_v: number; d_v2: number; d_f: number; pv: number; pv2: number; pf: number        // shadow
    d_tag: number; d_tag2: number; p_tag: number; p_tag2: number                     // shadow
  }
  wf: {
    u0: number; v0w: number; rd_n: number; lane: number; cnt: number; b0: number; b1: number
    s1_v: number; s2_v: number; s1_n: number; s2_n: number; tok_w: number; tok_v: number
    ci: number; tok_ci: number                 // shadow: chunk of the tokens
  }
  pe: {
    x_q: Uint8Array; p_q: Uint32Array; sw_q: Uint8Array; wt_q: Uint8Array; wv_q: Uint8Array
    w_act: Uint8Array; w_sh: Uint8Array; full: Uint8Array
    pv_q: Uint8Array; pf_q: Uint8Array                                               // shadow
    x_tag: Int32Array; p_tag: Int32Array; wt_ci: Uint8Array; sh_ci: Int8Array; act_ci: Int8Array  // shadow
  }
  wr: {
    xj: number; xr: number; nr: number; xci: number; nci: number; out_pixels: number
    me_a: number; me_b: number; b1: number; b2: number; age: Uint8Array
    rdy_cnt: number; words_ready: number; rdy_new: number
    pk: [Packer, Packer, Packer, Packer]
  }
  rs: { product: Float64Array; valid_1: Uint8Array; valid_out: Uint8Array; pixel: Uint8Array; tag1: Int32Array; tag2: Int32Array }
  out: Sram
  os: {
    next_word: number; in_flight: number; in_flight_last: number; skid_valid: number; skid_data: number
    out_valid: number; out_data: number; words_sent: number
  }
  cycle: number
}

const packer = (): Packer => ({ pnd_v: 0, pnd_w: 0, pnd_d: 0, pnd_m: 0, q: 0, mw: 0, asm_d: 0, asm_m: 0 })

export function newState(): State {
  const u8 = (n: number) => new Uint8Array(n)
  const u32 = (n: number) => new Uint32Array(n)
  const m1 = (n: number) => new Int32Array(n).fill(-1)
  const tc = u8(8).fill(255)
  return {
    ctrl: {
      state: S_IDLE, ready: 0, n: 0, k: 0, scale: 0, shift: 0,
      kernel_words_r: 0, image_words_r: 0, wout_r: 0, out_pixels: 0, total_words_r: 0,
      phase: 0, nx_r: 0, nx_ci: 0, pending: 0, pend_cnt: 0,
      pd_r: 0, pd_ci: 0, cur_r: 0, cur_ci: 0, cur_valid: 0, j: 0, wl_quiet: 0,
      pair_end: 0, hist: 0, free_row: 0, settle: 0, wl_start: 0, wl_ci: 0,
      fd_start: 0, fd_ra: 0, fd_v0w: 0, cmd_b: 0, cmd_m: 0, cmd_rd: 0, cmd_sw: 0,
      cmd_v: 0, cmd_v2: 0, cmd_f: 0, cmd_tag: -1, cmd_tag2: -1,
    },
    inp: { k_count: 0, i_count: 0, row: 0, slot: 0, col: 0, hold: 0, finished: 0, pend_en: 0, pend_bank: 0, pend_addr: 0, pend_data: 0, pend_mask: 0 },
    fd: {
      dly: u8(8), tc, ra_q: u8(8), v0w_q: u8(8),
      s1_read: u8(8), s2_read: u8(8), s1_bnk: u8(8), s2_bnk: u8(8),
      s1_oka: u8(8), s1_okb: u8(8), s2_oka: u8(8), s2_okb: u8(8), s1_col: u8(8), s2_col: u8(8),
      nxt_a: u32(8), nxt_b: u32(8), cur_a: u32(8), cur_b: u32(8), pixel: u8(8),
      s1_taga: m1(8), s1_tagb: m1(8), s2_taga: m1(8), s2_tagb: m1(8),
      nxt_a_tag: m1(8), nxt_b_tag: m1(8), cur_a_tag: m1(8), cur_b_tag: m1(8), pixel_tag: m1(8),
    },
    img: [newSram(256), newSram(256)],
    imgq: { p1_rd_q: 0, p1_dout: u32(2), wt_rd_q: 0, wt_bank_q: 0, wt_dout: 0 },
    pf: { d_sw: 0, d_rd: 0, p: 0, sw: 0, d_v: 0, d_v2: 0, d_f: 0, pv: 0, pv2: 0, pf: 0, d_tag: -1, d_tag2: -1, p_tag: -1, p_tag2: -1 },
    wf: { u0: 0, v0w: 0, rd_n: 16, lane: 0, cnt: 0, b0: 0, b1: 0, s1_v: 0, s2_v: 0, s1_n: 0, s2_n: 0, tok_w: 0, tok_v: 0, ci: 0, tok_ci: 0 },
    pe: {
      x_q: u8(64), p_q: u32(64), sw_q: u8(64), wt_q: u8(64), wv_q: u8(64),
      w_act: u8(64), w_sh: u8(64), full: u8(64), pv_q: u8(64), pf_q: u8(64),
      x_tag: m1(64), p_tag: m1(64), wt_ci: u8(64),
      sh_ci: new Int8Array(64).fill(-1), act_ci: new Int8Array(64).fill(-1),
    },
    wr: {
      xj: 255, xr: 0, nr: 0, xci: 0, nci: 0, out_pixels: 0, me_a: 0, me_b: 0, b1: 0, b2: 0, age: u8(4),
      rdy_cnt: 0, words_ready: 0, rdy_new: 0, pk: [packer(), packer(), packer(), packer()],
    },
    rs: { product: new Float64Array(2), valid_1: u8(2), valid_out: u8(2), pixel: u8(2), tag1: m1(2), tag2: m1(2) },
    out: newSram(256),
    os: { next_word: 0, in_flight: 0, in_flight_last: 0, skid_valid: 0, skid_data: 0, out_valid: 0, out_data: 0, words_sent: 0 },
    cycle: 0,
  }
}

export const cloneState = (s: State): State => structuredClone(s)

export interface Sig {
  // controller
  ready: number; done: number; job_accept: number; load_kernel: number; load_image: number; out_active: number
  n: number; k: number; scale: number; shift: number; wout: number; kernel_words: number; image_words: number
  total_words: number; last_word_bytes: number; out_pixels: number; next_state: number; init: number
  big: number; split: number; seg_len: number; seg_left: number; nx_final: number
  band_step: number; band_end: number; room_end: number; room_ok: number
  rows_need: number; rows_ok: number; free_row: number
  cur_open: number; wl_ok: number; decide: number; seq_done: number; switch: number
  s_r: number; s_ci: number; s_j: number; s_on: number; s_b: number; s_m: number; s_v: number; s_v2: number; parity: number
  wl_start: number; wl_ci: number; fd_start: number; fd_ra: number; fd_v0w: number
  cmd_b: number; cmd_m: number; cmd_rd: number; cmd_sw: number
  cmd_v: number; cmd_v2: number; cmd_f: number; cmd_tag: number; cmd_tag2: number   // shadow
  // input side
  in_ready: number; kernel_in: number; image_in: number; kernel_done: number; image_done: number
  ahead: number; ring_ok: number; port_ok: number; rows_done: number
  take_k: number; take_i: number; take_r: number; k2: number
  row_ends: number; m: number; bytes_now: number; held: number; combined: number[]; word_addr: number
  ia_en: number; ia_bank: number; ia_addr: number; ia_data: number; ia_mask: number
  ib_en: number; ib_bank: number; ib_addr: number; ib_data: number; ib_mask: number
  pend_busy: number; pend_busy_bank: number
  // pixel feeders (requests 0..7: stream B of feeder f; 8 / 9: stream A of feeder 0 / 4)
  fd_st_in: Uint8Array; fd_ra_in: Uint8Array; fd_v0w_in: Uint8Array; fd_head: Uint8Array; fd_active: Uint8Array
  fd_row_a: Uint8Array; fd_row_b: Uint8Array; fd_word: Uint8Array
  fd_masked_a: Uint32Array; fd_masked_b: Uint32Array
  px_rd_en: Uint8Array; px_rd_bank: Uint8Array; px_rd_addr: Uint16Array; feeder_px: Uint8Array; ch_word: Uint32Array
  img_p0: [PortReq, PortReq]; img_p1: [PortReq, PortReq]
  img_p1_bank0: number; img_p1_bank1: number; wt_dout: number
  // psum feeder
  ps_rd_en: number; ps_rd_addr: number; in_p: number; in_sw: number
  in_pv: number; in_pf: number; in2_pv: number                                       // shadow
  // weight feeder
  wl_busy: number; wt_rd_en: number; wt_rd_bank: number; wt_rd_addr: number; wt_want: number; wt_masked: number
  wt_push: number; wt_pop: number; tok_w: number; tok_v: number
  // PE array (by snake position)
  pe_x_in: Uint8Array; pe_p_in: Uint32Array; pe_sw_in: Uint8Array; pe_wt_in: Uint8Array; pe_wv_in: Uint8Array
  pe_mine: Uint8Array; pe_product: Uint32Array; pe_p_next: Uint32Array
  pe_pv_in: Uint8Array; pe_pf_in: Uint8Array; pe_xtag_in: Int32Array; pe_ptag_in: Int32Array; pe_ci_in: Uint8Array  // shadow
  mid_p: number; out_p: number; out_sw: number
  mid_pv: number; mid_pf: number; out_pv: number; out_pf: number                     // shadow
  // output writer
  w_last: number; xm: number; col_ok: number; row0: number; row1: number; pv0: number; pv1: number; pf1: number
  me: number; ps_wr: number; step: number
  rv0: number; rv1: number; rp0: number; rp1: number
  pk_px_v: Uint8Array; pk_eor: Uint8Array; pk_cand: Uint16Array; pk_flush: Uint8Array; pk_dnew: Uint32Array; pk_mnew: Uint8Array
  gsel: number; g_any: number; grant: number
  c_en: number; c_addr: number; c_data: number; c_mask: number; cmax: number; words_ready: number
  out_p0: PortReq; out_p1: PortReq
  // output side
  port_busy: number; os_rd_en: number; os_rd_addr: number; os_transfer: number; occupied: number; head_free: number
  out_p1_dout: number; words_sent: number; all_sent: number; out_valid: number; out_data: number
}

export type Snap = import('../../sim/engine').Snapshot<State, Sig>
