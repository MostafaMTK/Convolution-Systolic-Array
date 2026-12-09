// The wires recorded on every cycle (waveform) and the events of the base design.
import type { TraceDef } from '../../sim/engine'
import type { Detector, Jump } from '../types'
import { S_COMPUTE, STATE_NAMES, type Sig, type State } from './state'
import { unCmdTag } from './tags'

/** Wires recorded on every cycle (waveform). Names match the RTL. */
export const TRACES: TraceDef[] = [
  { group: 'ports', name: 'rst_n', width: 1, get: (_s, _g, i) => i.rst_n },
  { group: 'ports', name: 'start', width: 1, get: (_s, _g, i) => i.start },
  { group: 'ports', name: 'ready', width: 1, get: (_s, g: Sig) => g.ready },
  { group: 'ports', name: 'done', width: 1, get: (_s, g: Sig) => g.done },
  { group: 'ports', name: 'in_valid', width: 1, get: (_s, _g, i) => i.in_valid },
  { group: 'ports', name: 'in_ready', width: 1, get: (_s, g: Sig) => g.in_ready },
  { group: 'ports', name: 'in_data', width: 32, get: (_s, _g, i) => i.in_data },
  { group: 'ports', name: 'out_valid', width: 1, get: (_s, g: Sig) => g.out_valid },
  { group: 'ports', name: 'out_ready', width: 1, get: (_s, _g, i) => i.out_ready },
  { group: 'ports', name: 'out_data', width: 32, get: (_s, g: Sig) => g.out_data },
  { group: 'controller', name: 'state', width: 3, get: (s: State) => s.ctrl.state },
  { group: 'controller', name: 'cmd_shift', width: 1, get: (_s, g: Sig) => g.cmd_shift },
  { group: 'controller', name: 'cmd_mac', width: 1, get: (_s, g: Sig) => g.cmd_mac },
  { group: 'controller', name: 'cmd_first', width: 1, get: (_s, g: Sig) => g.cmd_first },
  { group: 'controller', name: 'cmd_last', width: 1, get: (_s, g: Sig) => g.cmd_last },
  { group: 'controller', name: 'cmd_wi', width: 8, get: (_s, g: Sig) => g.cmd_wi },
  { group: 'array', name: 'tok_mac', width: 1, get: (_s, g: Sig) => g.tok_mac },
  { group: 'array', name: 'tok_w', width: 8, get: (_s, g: Sig) => g.tok_w },
  { group: 'array', name: 'macs', width: 7, get: (s: State) => { let n = 0; for (let k = 0; k < 64; k++) n += s.pe.mac_q[k]; return n } },
  { group: 'array', name: 'top_res_valid', width: 1, get: (_s, g: Sig) => g.top_res_valid },
  { group: 'output', name: 'row_valid', width: 1, get: (_s, g: Sig) => g.row_valid },
  { group: 'output', name: 'words_ready', width: 10, get: (_s, g: Sig) => g.words_ready },
  { group: 'output', name: 'words_sent', width: 10, get: (_s, g: Sig) => g.words_sent },
  { group: 'memory', name: 'ia_en', width: 1, get: (_s, g: Sig) => g.ia_en },
  { group: 'memory', name: 'k_wr_en', width: 1, get: (_s, g: Sig) => g.k_wr_en },
  { group: 'memory', name: 'px_rd_en', width: 8, get: (_s, g: Sig) => { let v = 0; for (let f = 0; f < 8; f++) v |= g.px_rd_en[f] << f; return v } },
  { group: 'memory', name: 'wt_rd_en', width: 1, get: (_s, g: Sig) => g.wt_rd_en },
  { group: 'memory', name: 'os_rd_en', width: 1, get: (_s, g: Sig) => g.os_rd_en },
]

export const JUMPS: Jump[] = [
  { label: 'Any event' },
  { label: 'Phase change', kinds: ['phase', 'accept', 'done'] },
  { label: 'Tile start', kinds: ['tile_start'] },
  { label: 'Tile results', kinds: ['result_out'] },
  { label: 'Output', kinds: ['band_ready', 'first_out', 'done'] },
]

/** The events of the base design: phases, tiles, results leaving the array, bands ready. */
export function detector(): Detector {
  let prevState = -1, prevTopValid = 0, prevReady = 0, lastResult = -100
  return (c, { st, sig }, emit) => {
    const s = st as State, g = sig as Sig
    if (s.ctrl.state !== prevState && prevState !== -1) emit('phase', `Phase → ${STATE_NAMES[s.ctrl.state]}`)
    const pe = s.pe
    if (s.ctrl.state === S_COMPUTE || pe.mac_q[0]) {
      if (pe.mac_q[0] && pe.first_q[0]) {
        const t = unCmdTag(pe.tag_q[0])
        emit('tile_start', `Tile (r0=${t.r0}, c0=${t.c0}): first MAC reaches the array`)
      }
      if (pe.mac_q[0] && pe.last_q[0]) {
        const t = unCmdTag(pe.tag_q[0])
        emit('tile_end', `Tile (r0=${t.r0}, c0=${t.c0}): last MAC in row 0`)
      }
    }
    // a tile's 8 result rows leave 2 cycles apart: one event per tile
    if (g.top_res_valid && !prevTopValid && c - lastResult > 16) {
      lastResult = c
      emit('result_out', 'Finished sums of a tile leave the top of the array')
    }
    if (g.words_ready !== prevReady && g.words_ready > 0) emit('band_ready', `Band complete: ${g.words_ready} output words ready`)
    prevState = s.ctrl.state; prevTopValid = g.top_res_valid; prevReady = g.words_ready
  }
}
