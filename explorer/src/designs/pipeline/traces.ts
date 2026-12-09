// The wires recorded on every cycle (waveform) and the events of the pipeline design.
import type { TraceDef } from '../../sim/engine'
import { TRACES as BASE } from '../base/traces'
import { unCmdTag } from '../base/tags'
import type { Detector, Jump } from '../types'
import { phaseOf, STATE_NAMES, type Sig, type State } from './state'

const drop = new Set(['state', 'words_ready', 'words_sent'])
const at = (name: string) => BASE.findIndex((t) => t.name === name)

export const TRACES: TraceDef[] = [
  ...BASE.slice(0, at('state')),
  { group: 'controller', name: 'state', width: 3, get: (s: State) => phaseOf(s) },
  { group: 'controller', name: 'fstate', width: 2, get: (s: State) => s.ctrl.fstate },
  { group: 'controller', name: 'cstate', width: 2, get: (s: State) => s.ctrl.cstate },
  { group: 'controller', name: 'take', width: 1, get: (_s, g: Sig) => g.take },
  { group: 'controller', name: 'o_count', width: 2, get: (s: State) => s.ctrl.o_count },
  { group: 'controller', name: 'img_rel_row', width: 7, get: (s: State) => s.ctrl.img_rel_row },
  ...BASE.slice(at('state') + 1).filter((t) => !drop.has(t.name)),
  { group: 'output', name: 'words_ready', width: 16, get: (_s, g: Sig) => g.words_ready },
  { group: 'output', name: 'sent_abs', width: 16, get: (_s, g: Sig) => g.sent_abs },
]

export const JUMPS: Jump[] = [
  { label: 'Any event' },
  { label: 'Job stages', kinds: ['phase', 'accept', 'take', 'done'] },
  { label: 'Tile start', kinds: ['tile_start'] },
  { label: 'Tile results', kinds: ['result_out'] },
  { label: 'Rows released', kinds: ['release'] },
  { label: 'Output', kinds: ['band_ready', 'first_out', 'done'] },
]

/** Events: the combined phase, a job entering COMPUTE, tiles, results, released rows, bands. */
export function detector(): Detector {
  let prevPhase = -1, prevTopValid = 0, prevReady = 0, lastResult = -100, prevRel = 0
  return (c, { st, sig }, emit) => {
    const s = st as State, g = sig as Sig
    const ph = phaseOf(s)
    const cj = Math.max(0, s.ctrl.c_job)
    if (ph !== prevPhase && prevPhase !== -1) emit('phase', `Phase → ${STATE_NAMES[ph]}`)
    if (g.take) emit('take', `Job ${s.ctrl.l_job + 1} enters COMPUTE (output from word ${s.ctrl.next_base})`, s.ctrl.l_job)
    const pe = s.pe
    if (pe.mac_q[0] && pe.first_q[0]) {
      const t = unCmdTag(pe.tag_q[0])
      emit('tile_start', `Tile (r0=${t.r0}, c0=${t.c0}): first MAC reaches the array`, cj)
    }
    if (pe.mac_q[0] && pe.last_q[0]) {
      const t = unCmdTag(pe.tag_q[0])
      emit('tile_end', `Tile (r0=${t.r0}, c0=${t.c0}): last MAC in row 0`, cj)
    }
    if (g.top_res_valid && !prevTopValid && c - lastResult > 16) {
      lastResult = c
      emit('result_out', 'Finished sums of a tile leave the top of the array', cj)
    }
    if (s.ctrl.img_rel_row !== prevRel && s.ctrl.img_rel_row > 0)
      emit('release', `Image rows below ${s.ctrl.img_rel_row} are free for the next image`, cj)
    if (g.words_ready !== prevReady && c > 0) emit('band_ready', `Band complete: words up to ${g.words_ready} are ready`)
    prevPhase = ph; prevTopValid = g.top_res_valid; prevReady = g.words_ready; prevRel = s.ctrl.img_rel_row
  }
}
