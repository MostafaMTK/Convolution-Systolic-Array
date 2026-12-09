// =============================================================================
// state.ts - registers and wires of the PIPELINE design (designs/pipeline/rtl)
// =============================================================================
// The datapath (feeders, PE array, rescalers) is the base design's, so most of State and
// Sig is shared with ../base/state.ts. What is new:
//   * controller.v: a LOAD FSM (fstate) and a COMPUTE FSM (cstate) that hold different
//     jobs at once, each with its own copy of N, K, M, s; two kernel slots; row release
//   * output_writer.v / output_side.v: one shared 256-word output ring with ABSOLUTE word
//     numbers, and a 2-entry queue of jobs that are being sent
// Same two-phase scheme as the base: comb() fills Sig, tick() is the rising edge.
// =============================================================================
import type { Sig as BaseSig, State as BaseState } from '../base/state'
import { newState as baseNewState } from '../base/state'
export type { Inputs } from '../types'

export const F_IDLE = 0, F_KERNEL = 1, F_IMAGE = 2, F_WAIT = 3
export const C_IDLE = 0, C_RUN = 1, C_FLUSH = 2
export const F_NAMES = ['IDLE', 'KERNEL', 'IMAGE', 'WAIT']
export const C_NAMES = ['IDLE', 'RUN', 'FLUSH']

/** What the transport shows: one name for the combination of the three stages. */
export const P_IDLE = 0, P_LOAD = 1, P_COMPUTE = 2, P_OVERLAP = 3, P_FLUSH = 4, P_DRAIN = 5
export const STATE_NAMES = ['IDLE', 'LOAD', 'COMPUTE', 'COMPUTE+LOAD', 'FLUSH', 'DRAIN']

export interface Ctrl {
  // LOAD stage
  fstate: number; ready: number; l_slot: number
  l_n: number; l_k: number; l_scale: number; l_shift: number
  // COMPUTE stage (n/k/scale/shift are c_n, c_k, c_scale, c_shift of the RTL)
  cstate: number; n: number; k: number; scale: number; shift: number
  c_slot: number; c_base: number; next_base: number
  o_count: number; seq_done: number; flush: number; phase: number
  rel_pending: number; rel_wait: number; img_rel_row: number
  // the sequencer (as in the base design)
  cmd_shift: number; cmd_mac: number; cmd_first: number; cmd_last: number
  cmd_wi: number; cmd_row: number; cmd_col: number
  cmd_tag: number
  r0: number; c0: number; u: number; idx: number; wi: number
  // tile info, with the tile's own job numbers
  tile_r0: number; tile_c0: number; tile_last_in_band: number; tile_last_band: number
  tile_wout: number; tile_total: number; tile_base: number; tile_scale: number; tile_shift: number
  // shadow (not in the RTL): which job of the test each stage holds, -1 = none yet
  l_job: number; c_job: number
}

export interface OutSide {
  next_word: number; in_flight: number; in_flight_bank: number; in_flight_last: number; in_flight_lb: number
  out_valid: number; out_data: number; sent_abs: number; done: number
  q_count: number; e0_end: number; e1_end: number; e0_lb: number; e1_lb: number
}

export type State = Omit<BaseState, 'ctrl' | 'os'> & { ctrl: Ctrl; os: OutSide }

export function newState(): State {
  const b = baseNewState()
  return {
    ...b,
    ctrl: {
      fstate: F_IDLE, ready: 0, l_slot: 1, l_n: 0, l_k: 0, l_scale: 0, l_shift: 0,
      cstate: C_IDLE, n: 0, k: 0, scale: 0, shift: 0, c_slot: 0, c_base: 0, next_base: 0,
      o_count: 0, seq_done: 0, flush: 0, phase: 0, rel_pending: 0, rel_wait: 0, img_rel_row: 0,
      cmd_shift: 0, cmd_mac: 0, cmd_first: 0, cmd_last: 0, cmd_wi: 0, cmd_row: 0, cmd_col: 0,
      cmd_tag: -1, r0: 0, c0: 0, u: 0, idx: 0, wi: 0,
      tile_r0: 0, tile_c0: 0, tile_last_in_band: 0, tile_last_band: 0,
      tile_wout: 0, tile_total: 0, tile_base: 0, tile_scale: 0, tile_shift: 0,
      l_job: -1, c_job: -1,
    },
    os: {
      next_word: 0, in_flight: 0, in_flight_bank: 0, in_flight_last: 0, in_flight_lb: 0,
      out_valid: 0, out_data: 0, sent_abs: 0, done: 0,
      q_count: 0, e0_end: 0, e1_end: 0, e0_lb: 0, e1_lb: 0,
    },
  }
}

export const cloneState = (s: State): State => structuredClone(s)

/** The combined phase shown in the transport and the waveform. */
export function phaseOf(st: State): number {
  const c = st.ctrl
  const loading = c.fstate === F_KERNEL || c.fstate === F_IMAGE
  if (c.cstate === C_RUN) return loading ? P_OVERLAP : P_COMPUTE
  if (c.cstate === C_FLUSH) return P_FLUSH
  if (c.fstate !== F_IDLE) return P_LOAD
  if (c.o_count !== 0 || st.os.out_valid) return P_DRAIN
  return P_IDLE
}

/** Every wire of one cycle. Base names keep their meaning; the new ones follow the RTL. */
export interface Sig extends Omit<BaseSig, 'next_state' | 'out_active' | 'words_sent' | 'all_sent' | 'kernel_words' | 'image_words'> {
  // LOAD stage
  l_n: number; l_kernel_words: number; l_image_words: number; l_slot: number
  next_fstate: number; take: number
  // COMPUTE stage numbers of the job that is entering it
  t_wout: number; t_total: number
  q_push: number; q_end: number; q_last_bytes: number
  c_slot: number; band_end_w: number; ahead: number
  img_free_all: number; img_rel_row: number
  // tile info (the job of the tile whose rows come out)
  tile_wout: number; tile_total: number; tile_base: number; tile_scale: number; tile_shift: number
  // input side gating
  k_bank0_busy: number; k_bank1_busy: number; k_busy: number
  img_busy: number; row_free: number; bank_busy: number; pend_write: number
  // output side
  sent_abs: number; os_have: number; os_in_e0: number; os_job_end: number
}

export type Snap = import('../../sim/engine').Snapshot<State, Sig>
