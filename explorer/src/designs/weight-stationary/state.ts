// =============================================================================
// state.ts - registers and wires of the WEIGHT-STATIONARY design (designs/weight-stationary/rtl)
// =============================================================================
// Each PE keeps one weight (w_act, with a shadow w_sh for the next kernel chunk). Partial sums
// follow a snake through the 64 PEs (snake position S = 8i + p); the pixels of image row
// r + u0 + i enter row i at p = 7 and move against the psums, so a psum meets a new pixel at
// every hop (W1). Two output rows (streams A and B) are interleaved cycle by cycle. For K <= 4
// the snake is split in two halves of 32 PEs (two more rows). For K > 8 the kernel is cut in
// four 8 x 8 chunks and the psums of chunks 0..2 wait in the output RAM.
// PE arrays are indexed by snake position S. *_tag / *_ci are shadows (not in the RTL).
// =============================================================================
import type { PortReq, Sram } from '../../sim/sram'
import { newSram } from '../../sim/sram'
export type { Inputs } from '../types'

export const S_IDLE = 0, S_LOAD_KERNEL = 1, S_LOAD_IMAGE = 2, S_COMPUTE = 3, S_FINISH = 4, S_DONE = 5
export const STATE_NAMES = ['IDLE', 'LOAD_KERNEL', 'LOAD_IMAGE', 'COMPUTE', 'FINISH', 'DONE']

export interface Packer { pnd_v: number; pnd_w: number; pnd_d: number; pnd_m: number; q: number; mw: number; asm_d: number; asm_m: number }

export interface State {
  ctrl: {
    state: number; ready: number; n: number; k: number; scale: number; shift: number
    phase: number; nx_r: number; nx_ci: number; pending: number; pend_cnt: number
    pd_r: number; pd_ci: number; cur_r: number; cur_ci: number; cur_valid: number; j: number; wl_quiet: number
    wl_start: number; wl_ci: number; fd_start: number; fd_ra: number; fd_v0w: number
    cmd_v: number; cmd_v2: number; cmd_b: number; cmd_m: number; cmd_rd: number; cmd_f: number; cmd_sw: number
    cmd_tag: number; cmd_tag2: number         // shadow: output pixel (r, m) of the psum / of the 2nd half
  }
  inp: {
    k_count: number; i_count: number; row: number; col: number; hold: number; finished: number
    pend_en: number; pend_bank: number; pend_addr: number; pend_data: number; pend_mask: number
  }
  fd: {
    dly: Uint8Array; tc: Uint8Array; ra_q: Uint8Array; v0w_q: Uint8Array
    s1_read: Uint8Array; s1_b: Uint8Array; s1_bank: Uint8Array; s1_rowok: Uint8Array; s1_col: Uint8Array
    s2_read: Uint8Array; s2_b: Uint8Array; s2_bank: Uint8Array; s2_rowok: Uint8Array; s2_col: Uint8Array
    nxt_a: Uint32Array; nxt_b: Uint32Array; cur_a: Uint32Array; cur_b: Uint32Array; pixel: Uint8Array
    // shadow: image position of byte 0 of each word, of the pixel
    s1_tag: Int32Array; s2_tag: Int32Array; nxt_a_tag: Int32Array; nxt_b_tag: Int32Array
    cur_a_tag: Int32Array; cur_b_tag: Int32Array; pixel_tag: Int32Array
  }
  img: [Sram, Sram]
  imgq: { p0_rd_q: number; p1_rd_q: number; p0_dout: Uint32Array; p1_dout: Uint32Array }
  pf: {
    d_v: number; d_v2: number; d_f: number; d_sw: number; d_rd: number; d_b: number
    p: number; pv: number; pf: number; sw: number; pv2: number
    d_tag: number; d_tag2: number; p_tag: number; p_tag2: number   // shadow
  }
  wf: {
    u0: number; v0w: number; rd_n: number; em_n: number; lane: number; cnt: number; b0: number; b1: number
    s1_v: number; s1_n: number; tok_w: number; tok_tag: number; tok_v: number
    ci: number; tok_ci: number                 // shadow: chunk of the tokens
  }
  pe: {
    x_q: Uint8Array; p_q: Uint32Array; pv_q: Uint8Array; pf_q: Uint8Array; sw_q: Uint8Array
    wt_q: Uint8Array; tag_q: Uint8Array; wv_q: Uint8Array; w_act: Uint8Array; w_sh: Uint8Array
    x_tag: Int32Array; p_tag: Int32Array; wt_ci: Uint8Array; sh_ci: Int8Array; act_ci: Int8Array  // shadow
  }
  wr: {
    me_a: number; me_b: number; b1: number; b2: number; rdy_cnt: number; words_ready: number; rdy_new: number
    pk: [Packer, Packer, Packer, Packer]
  }
  rs: { product: Float64Array; valid_1: Uint8Array; valid_out: Uint8Array; pixel: Uint8Array; tag1: Int32Array; tag2: Int32Array }
  out: [Sram, Sram]
  os: { next_word: number; in_flight: number; in_flight_bank: number; in_flight_last: number; out_valid: number; out_data: number; words_sent: number }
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
      state: S_IDLE, ready: 0, n: 0, k: 0, scale: 0, shift: 0, phase: 0, nx_r: 0, nx_ci: 0, pending: 0, pend_cnt: 0,
      pd_r: 0, pd_ci: 0, cur_r: 0, cur_ci: 0, cur_valid: 0, j: 0, wl_quiet: 0, wl_start: 0, wl_ci: 0,
      fd_start: 0, fd_ra: 0, fd_v0w: 0, cmd_v: 0, cmd_v2: 0, cmd_b: 0, cmd_m: 0, cmd_rd: 0, cmd_f: 0, cmd_sw: 0,
      cmd_tag: -1, cmd_tag2: -1,
    },
    inp: { k_count: 0, i_count: 0, row: 0, col: 0, hold: 0, finished: 0, pend_en: 0, pend_bank: 0, pend_addr: 0, pend_data: 0, pend_mask: 0 },
    fd: {
      dly: u8(8), tc, ra_q: u8(8), v0w_q: u8(8),
      s1_read: u8(8), s1_b: u8(8), s1_bank: u8(8), s1_rowok: u8(8), s1_col: u8(8),
      s2_read: u8(8), s2_b: u8(8), s2_bank: u8(8), s2_rowok: u8(8), s2_col: u8(8),
      nxt_a: u32(8), nxt_b: u32(8), cur_a: u32(8), cur_b: u32(8), pixel: u8(8),
      s1_tag: m1(8), s2_tag: m1(8), nxt_a_tag: m1(8), nxt_b_tag: m1(8), cur_a_tag: m1(8), cur_b_tag: m1(8), pixel_tag: m1(8),
    },
    img: [newSram(512), newSram(512)],
    imgq: { p0_rd_q: 0, p1_rd_q: 0, p0_dout: u32(2), p1_dout: u32(2) },
    pf: { d_v: 0, d_v2: 0, d_f: 0, d_sw: 0, d_rd: 0, d_b: 0, p: 0, pv: 0, pf: 0, sw: 0, pv2: 0, d_tag: -1, d_tag2: -1, p_tag: -1, p_tag2: -1 },
    wf: { u0: 0, v0w: 0, rd_n: 16, em_n: 0, lane: 0, cnt: 0, b0: 0, b1: 0, s1_v: 0, s1_n: 0, tok_w: 0, tok_tag: 0, tok_v: 0, ci: 0, tok_ci: 0 },
    pe: {
      x_q: u8(64), p_q: u32(64), pv_q: u8(64), pf_q: u8(64), sw_q: u8(64), wt_q: u8(64), tag_q: u8(64), wv_q: u8(64),
      w_act: u8(64), w_sh: u8(64), x_tag: m1(64), p_tag: m1(64), wt_ci: u8(64),
      sh_ci: new Int8Array(64).fill(-1), act_ci: new Int8Array(64).fill(-1),
    },
    wr: { me_a: 0, me_b: 0, b1: 0, b2: 0, rdy_cnt: 0, words_ready: 0, rdy_new: 0, pk: [packer(), packer(), packer(), packer()] },
    rs: { product: new Float64Array(2), valid_1: u8(2), valid_out: u8(2), pixel: u8(2), tag1: m1(2), tag2: m1(2) },
    out: [newSram(256), newSram(256)],
    os: { next_word: 0, in_flight: 0, in_flight_bank: 0, in_flight_last: 0, out_valid: 0, out_data: 0, words_sent: 0 },
    cycle: 0,
  }
}

export const cloneState = (s: State): State => structuredClone(s)

export interface Sig {
  // controller
  ready: number; done: number; job_accept: number; load_kernel: number; load_image: number; out_active: number
  n: number; k: number; scale: number; shift: number; wout: number; kernel_words: number; image_words: number
  total_words: number; last_word_bytes: number; out_pixels: number; next_state: number
  big: number; split: number; seg_len: number; seg_left: number; nx_final: number; band_end: number; room_end: number
  room_ok: number; cur_open: number; wl_ok: number; decide: number; seq_done: number; switch: number
  s_r: number; s_ci: number; s_j: number; s_on: number; s_b: number; s_m: number; s_v: number; s_v2: number; parity: number
  wl_start: number; wl_ci: number; fd_start: number; fd_ra: number; fd_v0w: number
  cmd_v: number; cmd_v2: number; cmd_b: number; cmd_m: number; cmd_rd: number; cmd_f: number; cmd_sw: number
  cmd_tag: number; cmd_tag2: number
  // input side
  in_ready: number; kernel_in: number; image_in: number; kernel_done: number; image_done: number
  take_k: number; take_i: number; take_r: number; k2: number
  row_ends: number; m: number; bytes_now: number; held: number; combined: number[]; word_addr: number
  ia_en: number; ia_bank: number; ia_addr: number; ia_data: number; ia_mask: number
  ib_en: number; ib_bank: number; ib_addr: number; ib_data: number; ib_mask: number
  // pixel feeders
  fd_st_in: Uint8Array; fd_ra_in: Uint8Array; fd_v0w_in: Uint8Array; fd_active: Uint8Array
  fd_rd_b: Uint8Array; fd_img_row: Uint8Array; fd_word: Uint8Array; fd_masked: Uint32Array
  px_rd_en: Uint8Array; px_rd_bank: Uint8Array; px_rd_addr: Uint16Array; feeder_px: Uint8Array
  img_p0: [PortReq, PortReq]; img_p1: [PortReq, PortReq]
  // psum feeder
  ps_rd_en: number; ps_rd_bank: number; ps_rd_addr: number
  in_p: number; in_pv: number; in_pf: number; in_sw: number; in2_pv: number
  // weight feeder
  wl_busy: number; wt_rd_en: number; wt_rd_bank: number; wt_rd_addr: number; wt_want: number; wt_masked: number
  wt_push: number; wt_pop: number; tok_w: number; tok_tag: number; tok_v: number
  // PE array (by snake position)
  pe_x_in: Uint8Array; pe_p_in: Uint32Array; pe_pv_in: Uint8Array; pe_pf_in: Uint8Array; pe_sw_in: Uint8Array
  pe_wt_in: Uint8Array; pe_tag_in: Uint8Array; pe_wv_in: Uint8Array; pe_mine: Uint8Array
  pe_product: Uint32Array; pe_p_next: Uint32Array
  pe_xtag_in: Int32Array; pe_ptag_in: Int32Array; pe_ci_in: Uint8Array
  mid_p: number; mid_pv: number; mid_pf: number; out_p: number; out_pv: number; out_pf: number
  // output writer
  w_last: number; me: number; ps_wr: number; step: number
  rv0: number; rv1: number; rp0: number; rp1: number
  pk_px_v: Uint8Array; pk_eor: Uint8Array; pk_cand: Uint16Array; pk_flush: Uint8Array; pk_dnew: Uint32Array; pk_mnew: Uint8Array
  grant: number; c0_en: number; c0_addr: number; c0_data: number; c0_mask: number
  c1_en: number; c1_addr: number; c1_data: number; c1_mask: number; cmax: number; words_ready: number
  out_p0: [PortReq, PortReq]; out_p1: [PortReq, PortReq]
  // output side
  port_busy: number; os_rd_en: number; os_rd_bank: number; os_rd_addr: number; os_transfer: number
  words_sent: number; all_sent: number; out_valid: number; out_data: number
}

export type Snap = import('../../sim/engine').Snapshot<State, Sig>
