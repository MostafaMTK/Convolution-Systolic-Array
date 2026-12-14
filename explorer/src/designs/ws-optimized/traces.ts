// The wires recorded on every cycle (waveform) and the events of the ws-optimized design.
import type { TraceDef } from '../../sim/engine'
import type { Inputs } from '../types'
import type { Detector, Jump } from '../types'
import { S_COMPUTE, STATE_NAMES, type Sig, type State } from './state'

const t = (group: string, name: string, width: number, get: (s: State, g: Sig, i: Inputs) => number): TraceDef => ({ group, name, width, get })
export const TRACES: TraceDef[] = [
  t('ports', 'rst_n', 1, (_s, _g, i) => i.rst_n), t('ports', 'start', 1, (_s, _g, i) => i.start),
  t('ports', 'ready', 1, (_s, g) => g.ready), t('ports', 'done', 1, (_s, g) => g.done),
  t('ports', 'in_valid', 1, (_s, _g, i) => i.in_valid), t('ports', 'in_ready', 1, (_s, g) => g.in_ready),
  t('ports', 'in_data', 32, (_s, _g, i) => i.in_data >>> 0), t('ports', 'out_valid', 1, (_s, g) => g.out_valid),
  t('ports', 'out_ready', 1, (_s, _g, i) => i.out_ready), t('ports', 'out_data', 32, (_s, g) => g.out_data >>> 0),
  t('controller', 'state', 3, (s) => s.ctrl.state), t('controller', 'fd_start', 1, (_s, g) => g.fd_start),
  t('controller', 'rows_done', 7, (_s, g) => g.rows_done), t('controller', 'free_row', 7, (_s, g) => g.free_row),
  t('controller', 'cmd_v', 1, (_s, g) => g.cmd_v), t('controller', 'cmd_b', 1, (_s, g) => g.cmd_b),
  t('controller', 'cmd_m', 6, (_s, g) => g.cmd_m), t('controller', 'cmd_sw', 1, (_s, g) => g.cmd_sw),
  t('controller', 'wl_start', 1, (_s, g) => g.wl_start),
  t('array', 'tok_v', 1, (_s, g) => g.tok_v), t('array', 'in_pv', 1, (_s, g) => g.in_pv),
  t('array', 'macs', 7, (s) => { let n = 0; for (let k = 0; k < 64; k++) n += s.pe.pv_q[k]; return n }),
  t('array', 'out_sw', 1, (_s, g) => g.out_sw), t('array', 'pv1', 1, (_s, g) => g.pv1), t('array', 'pf1', 1, (_s, g) => g.pf1),
  t('output', 'words_ready', 10, (_s, g) => g.words_ready), t('output', 'words_sent', 10, (_s, g) => g.words_sent),
  t('memory', 'ia_en', 1, (_s, g) => g.ia_en), t('memory', 'px_rd_en', 10, (_s, g) => { let v = 0; for (let k = 0; k < 10; k++) v |= g.px_rd_en[k] << k; return v }),
  t('memory', 'wt_rd_en', 1, (_s, g) => g.wt_rd_en), t('memory', 'ps_rd_en', 1, (_s, g) => g.ps_rd_en),
  t('memory', 'os_rd_en', 1, (_s, g) => g.os_rd_en),
]

export const JUMPS: Jump[] = [
  { label: 'Any event' },
  { label: 'Phase change', kinds: ['phase', 'accept', 'done'] },
  { label: 'Segment start', kinds: ['tile_start'] },
  { label: 'Chunk swap', kinds: ['swap'] },
  { label: 'Final sums out', kinds: ['result_out'] },
  { label: 'Output', kinds: ['band_ready', 'first_out', 'done'] },
]

export function detector(): Detector {
  let prevState = -1, prevOut = 0, prevReady = 0, lastResult = -100
  return (c, { st, sig }, emit) => {
    const s = st as State, g = sig as Sig
    if (s.ctrl.state !== prevState && prevState !== -1) emit('phase', `Phase → ${STATE_NAMES[s.ctrl.state]}`)
    if (s.ctrl.state === S_COMPUTE && g.switch)
      emit('tile_start', `Segment: output rows ${s.ctrl.pd_r}..${s.ctrl.pd_r + (g.split ? 3 : 1)}${g.big ? `, chunk ${s.ctrl.pd_ci}` : ''}`)
    if (s.ctrl.state === S_COMPUTE && s.ctrl.cur_valid && s.ctrl.j === g.seg_len - 1)
      emit('tile_end', `Segment of rows ${s.ctrl.cur_r}.. sends its last psum`)
    if (g.in_sw) emit('swap', 'The swap bit enters the snake: PEs switch to the next chunk')
    const fin = g.pv1 && g.pf1
    if (fin && !prevOut && c - lastResult > 8) { lastResult = c; emit('result_out', 'Final sums leave the end of the snake') }
    if (g.words_ready !== prevReady && g.words_ready > 0) emit('band_ready', `Rows complete: ${g.words_ready} output words ready`)
    prevState = s.ctrl.state; prevOut = fin; prevReady = g.words_ready
  }
}
