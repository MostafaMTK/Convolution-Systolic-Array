// =============================================================================
// state.ts - every register of the design (State) and every wire of one cycle (Sig)
// =============================================================================
//
// The model is a two-phase, cycle-accurate copy of rtl/*.v:
//   comb(state, inputs) -> Sig     all wires of the cycle (only from registers + inputs)
//   tick(state, inputs, sig)       the rising edge: every register takes its next value,
//                                  computed ONLY from its own old value and Sig.
// Because every register's next value is read from Sig (never from another register that
// was already updated in this tick), the order of the module ticks does not matter.
//
// Cycle c = the time between rising edge c-1 and rising edge c. "State at cycle c" is the
// value of every register during that cycle. Sig of cycle c is what the wires settle to
// just before edge c (that is also when a VCD trace is sampled).
//
// Shadow tags (`*_tag`) are NOT in the RTL: they travel with the data only so the viewer can
// say "this PE holds pixel I[5][9]" or "this token is weight W[1][2] of tile (8,0)".
// =============================================================================

export const S_IDLE = 0, S_LOAD_KERNEL = 1, S_LOAD_IMAGE = 2, S_COMPUTE = 3, S_FINISH = 4, S_DONE = 5
export const STATE_NAMES = ['IDLE', 'LOAD_KERNEL', 'LOAD_IMAGE', 'COMPUTE', 'FINISH', 'DONE']

/** Top-level input ports for one cycle. */
export interface Inputs {
  rst_n: number
  cfg_image_size: number
  cfg_kernel_size: number
  cfg_scale: number
  cfg_shift: number
  start: number
  in_data: number
  in_valid: number
  out_ready: number
}

/** One SRAM macro: memory, the input registers latched on the last edge, and dout. */
export interface Sram {
  mem: Uint32Array
  // port 0 (read/write), latched on the edge
  csb0: number; web0: number; mask0: number; addr0: number; din0: number
  // port 1 (read only)
  csb1: number; addr1: number
  dout0: number; dout1: number
  /** dout is valid in this cycle (a read was latched on the last edge) */
  dout0_ok: number; dout1_ok: number
}

export function newSram(words: number): Sram {
  return {
    mem: new Uint32Array(words), csb0: 1, web0: 1, mask0: 0, addr0: 0, din0: 0,
    csb1: 1, addr1: 0, dout0: 0, dout1: 0, dout0_ok: 0, dout1_ok: 0,
  }
}

export interface State {
  // ---- controller.v ----
  ctrl: {
    state: number; ready: number
    n: number; k: number; scale: number; shift: number
    seq_done: number; phase: number
    cmd_shift: number; cmd_mac: number; cmd_first: number; cmd_last: number
    cmd_wi: number; cmd_row: number; cmd_col: number
    cmd_tag: number                     // shadow: packed (r0, c0, u, idx) of the command, -1 = none
    r0: number; c0: number; u: number; idx: number; wi: number
    tile_r0: number; tile_c0: number; tile_last_in_band: number; tile_last_band: number
  }
  // ---- input_side.v ----
  inp: {
    k_count: number; i_count: number
    row: number; col: number; hold: number; finished: number
    pend_en: number; pend_bank: number; pend_addr: number; pend_data: number; pend_mask: number
  }
  // ---- pixel_feeder.v x 8 (index = feeder / array row) ----
  fd: {
    next_shift: Uint8Array; next_row: Uint8Array; next_col: Uint8Array; next_tag: Int32Array
    s1_read: Uint8Array; s1_bank: Uint8Array; s1_lane: Uint8Array; s2_lane: Uint8Array
    word_q: Uint32Array
    s1_ptag: Int32Array; s2_ptag: Int32Array   // shadow: pixel (R*128 + C) in S1 / S2
  }
  // ---- weight_feeder.v ----
  wf: {
    s1_read: number; s1_bank: number; s1_lane: number; s2_lane: number
    s1_shift: number; s1_mac: number; s1_first: number; s1_last: number
    tok_shift: number; tok_mac: number; tok_first: number; tok_last: number
    word_q: number
    s1_tag: number; tok_tag: number       // shadow
  }
  // ---- pe.v x 64 (index n = 8*i + j) ----
  pe: {
    w_q: Uint8Array; shift_q: Uint8Array; mac_q: Uint8Array; first_q: Uint8Array; last_q: Uint8Array
    x_q: Uint8Array; res_q: Uint32Array; res_valid_q: Uint8Array; acc: Uint32Array
    tag_q: Int32Array; x_tag: Int32Array; res_tag: Int32Array   // shadow
  }
  // ---- rescale.v x 8 ----
  rs: {
    product: Float64Array; valid_1: Uint8Array; valid_out: Uint8Array; pixel: Uint8Array
    tag1: Int32Array; tag2: Int32Array      // shadow: output pixel (r*128 + c)
  }
  // ---- output_writer.v ----
  wr: {
    row_idx: number; pend_en: number; pend_word: number; pend_data: number; pend_mask: number
    ready_update: number; new_ready: number; words_ready: number
  }
  // ---- output_side.v ----
  os: {
    next_word: number; in_flight: number; in_flight_bank: number; in_flight_last: number
    out_valid: number; out_data: number; words_sent: number
  }
  // ---- SRAM macros ----
  img: [Sram, Sram]     // image_ram: 2 x 32x512
  out: [Sram, Sram]     // out_ram:   2 x 32x256
  cycle: number
}

export function newState(): State {
  const u8 = (n: number) => new Uint8Array(n)
  const i32m1 = (n: number) => new Int32Array(n).fill(-1)
  return {
    ctrl: {
      state: S_IDLE, ready: 0, n: 0, k: 0, scale: 0, shift: 0, seq_done: 0, phase: 0,
      cmd_shift: 0, cmd_mac: 0, cmd_first: 0, cmd_last: 0, cmd_wi: 0, cmd_row: 0, cmd_col: 0,
      cmd_tag: -1, r0: 0, c0: 0, u: 0, idx: 0, wi: 0,
      tile_r0: 0, tile_c0: 0, tile_last_in_band: 0, tile_last_band: 0,
    },
    inp: {
      k_count: 0, i_count: 0, row: 0, col: 0, hold: 0, finished: 0,
      pend_en: 0, pend_bank: 0, pend_addr: 0, pend_data: 0, pend_mask: 0,
    },
    fd: {
      next_shift: u8(8), next_row: u8(8), next_col: u8(8), next_tag: i32m1(8),
      s1_read: u8(8), s1_bank: u8(8), s1_lane: u8(8), s2_lane: u8(8), word_q: new Uint32Array(8),
      s1_ptag: i32m1(8), s2_ptag: i32m1(8),
    },
    wf: {
      s1_read: 0, s1_bank: 0, s1_lane: 0, s2_lane: 0,
      s1_shift: 0, s1_mac: 0, s1_first: 0, s1_last: 0,
      tok_shift: 0, tok_mac: 0, tok_first: 0, tok_last: 0, word_q: 0, s1_tag: -1, tok_tag: -1,
    },
    pe: {
      w_q: u8(64), shift_q: u8(64), mac_q: u8(64), first_q: u8(64), last_q: u8(64),
      x_q: u8(64), res_q: new Uint32Array(64), res_valid_q: u8(64), acc: new Uint32Array(64),
      tag_q: i32m1(64), x_tag: i32m1(64), res_tag: i32m1(64),
    },
    rs: {
      product: new Float64Array(8), valid_1: u8(8), valid_out: u8(8), pixel: u8(8),
      tag1: i32m1(8), tag2: i32m1(8),
    },
    wr: {
      row_idx: 0, pend_en: 0, pend_word: 0, pend_data: 0, pend_mask: 0,
      ready_update: 0, new_ready: 0, words_ready: 0,
    },
    os: {
      next_word: 0, in_flight: 0, in_flight_bank: 0, in_flight_last: 0,
      out_valid: 0, out_data: 0, words_sent: 0,
    },
    img: [newSram(512), newSram(512)],
    out: [newSram(256), newSram(256)],
    cycle: 0,
  }
}

export const cloneState = (s: State): State => structuredClone(s)

/** One SRAM port request, as the RAM wrappers drive it (csb/web active low). */
export interface PortReq { csb: number; web: number; mask: number; addr: number; din: number }

/** Every wire of one cycle. Names follow the RTL (top-level wire names where they exist). */
export interface Sig {
  // controller registers seen as wires (top-level wires of conv_accel.v)
  n: number; k: number; scale: number; shift: number
  cmd_shift: number; cmd_mac: number; cmd_first: number; cmd_last: number
  cmd_wi: number; cmd_row: number; cmd_col: number; cmd_tag: number
  tile_r0: number; tile_c0: number; tile_last_in_band: number; tile_last_band: number
  // controller
  job_accept: number; load_kernel: number; load_image: number; out_active: number; done: number
  wout: number; kernel_words: number; image_words: number; total_words: number; last_word_bytes: number
  stream_len: number; period: number
  issue: number; is_shift: number; is_mac: number; is_first: number; is_last: number
  band_start: number; room_ok: number; last_tile_in_band: number; last_band: number
  next_state: number
  // input side
  in_ready: number; kernel_done: number; image_done: number; image_in: number
  take_k: number; take_i: number
  k_wr_en: number; k_wr_bank: number; k_wr_addr: number; k_wr_data: number
  ia_en: number; ia_bank: number; ia_addr: number; ia_data: number; ia_mask: number
  ib_en: number; ib_bank: number; ib_addr: number; ib_data: number; ib_mask: number
  row_ends: number; m: number; bytes_now: number; held: number; combined: number[]
  // pixel feeders (per feeder)
  fd_cmd_shift: Uint8Array; fd_cmd_row: Uint8Array; fd_cmd_col: Uint8Array; fd_cmd_tag: Int32Array
  px_rd_en: Uint8Array; px_rd_bank: Uint8Array; px_rd_addr: Uint16Array; fd_lane: Uint8Array
  fd_ptag: Int32Array                  // shadow: pixel asked for in S0
  feeder_px: Uint8Array; feeder_ptag: Int32Array
  // image RAM ports, per bank
  img_p0: [PortReq, PortReq]; img_p1: [PortReq, PortReq]
  // weight feeder
  wt_rd_en: number; wt_rd_bank: number; wt_rd_addr: number
  tok_w: number; tok_shift: number; tok_mac: number; tok_first: number; tok_last: number; tok_tag: number
  // PE array: inputs of every PE (index 8*i + j)
  pe_w_in: Uint8Array; pe_shift_in: Uint8Array; pe_mac_in: Uint8Array; pe_first_in: Uint8Array
  pe_last_in: Uint8Array; pe_x_in: Uint8Array; pe_res_in: Uint32Array; pe_res_valid_in: Uint8Array
  pe_tag_in: Int32Array; pe_xtag_in: Int32Array; pe_restag_in: Int32Array
  pe_product: Uint32Array; pe_acc_next: Uint32Array; pe_finish: Uint8Array
  top_res: Uint32Array; top_res_valid: number; top_res_tag: Int32Array
  // rescalers and writer
  row_valid: number; row_pixels: Uint8Array
  wa_en: number; wa_bank: number; wa_addr: number; wa_data: number; wa_mask: number
  wb_en: number; wb_bank: number; wb_addr: number; wb_data: number; wb_mask: number
  wr_q: number; wr_w0: number; wr_col_ok: number
  wr_pend_en_next: number; wr_pend_word: number; wr_pend_data: number; wr_pend_mask: number
  band_end_q: number
  // out RAM ports, per bank (port 0 after the kernel / result mux)
  out_p0: [PortReq, PortReq]; out_p1: [PortReq, PortReq]
  // output side
  os_rd_en: number; os_rd_bank: number; os_rd_addr: number; os_transfer: number; os_port_taken: number
  words_ready: number; words_sent: number; all_sent: number
  // ports
  ready: number; out_valid: number; out_data: number
}
