// The wires recorded on every cycle (waveform) and the events of the base-optimized design.
import type { TraceDef } from '../../sim/engine'
import { TRACES as BASE } from '../base/traces'
import { unCmdTag } from '../base/tags'
import type { Detector, Jump } from '../types'
import { S_COMPUTE, STATE_NAMES, type Sig, type State } from './state'

const drop = new Set(['words_ready', 'wt_rd_en', 'tok_last'])
export const TRACES: TraceDef[] = [
  ...BASE.filter((t) => !drop.has(t.name)),
  { group: 'controller', name: 'cmd_load', width: 1, get: (_s, g: Sig) => g.cmd_load },
  { group: 'controller', name: 'cmd_drain', width: 1, get: (_s, g: Sig) => g.cmd_drain },
  { group: 'memory', name: 'rows_done', width: 7, get: (_s, g: Sig) => g.rows_done },
  { group: 'memory', name: 'wt_gnt', width: 1, get: (_s, g: Sig) => b(g.wt_req && g.wt_gnt) },
  { group: 'memory', name: 'bt_rd1_en', width: 1, get: (_s, g: Sig) => g.bt_rd1_en },
  { group: 'output', name: 'rows_ready', width: 7, get: (_s, g: Sig) => g.rows_ready },
  { group: 'output', name: 'rows_read', width: 7, get: (_s, g: Sig) => g.rows_read },
]
function b(x: unknown) { return x ? 1 : 0 }

export const JUMPS: Jump[] = [
  { label: 'Any event' },
  { label: 'Phase change', kinds: ['phase', 'accept', 'done'] },
  { label: 'Tile start', kinds: ['tile_start'] },
  { label: 'Kernel row (load)', kinds: ['load'] },
  { label: 'Tile results', kinds: ['result_out'] },
  { label: 'Output', kinds: ['band_ready', 'first_out', 'done'] },
]

export function detector(): Detector {
  let prevState = -1, prevTopValid = 0, prevReady = 0, lastResult = -100
  return (c, { st, sig }, emit) => {
    const s = st as State, g = sig as Sig
    if (s.ctrl.state !== prevState && prevState !== -1) emit('phase', `Phase → ${STATE_NAMES[s.ctrl.state]}`)
    const pe = s.pe
    if (s.ctrl.state === S_COMPUTE || pe.mac_q[0]) {
      if (pe.mac_q[0] && pe.first_q[0]) { const t = unCmdTag(pe.tag_q[0]); emit('tile_start', `Tile (r0=${t.r0}, c0=${t.c0}): first MAC reaches the array`) }
      if (pe.mac_q[0] && pe.last_q[0]) { const t = unCmdTag(pe.tag_q[0]); emit('tile_end', `Tile (r0=${t.r0}, c0=${t.c0}): last MAC in row 0`) }
      if (pe.load_q[0]) { const t = unCmdTag(pe.tag_q[0]); emit('load', `Kernel row ${t.u}: row 0 loads its shadow window`) }
    }
    if (g.top_res_valid && !prevTopValid && c - lastResult > 14) { lastResult = c; emit('result_out', 'Finished sums of a tile leave the top of the array') }
    if (g.rows_ready !== prevReady && g.rows_ready > 0) emit('band_ready', `Band complete: ${g.rows_ready} output rows ready`)
    prevState = s.ctrl.state; prevTopValid = g.top_res_valid; prevReady = g.rows_ready
  }
}
