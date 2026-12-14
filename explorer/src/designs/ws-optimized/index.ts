// The ws-optimized design: weight-stationary in 3 KB, the image streaming in during compute (designs/ws-optimized/rtl).
import { lazy } from 'react'
import { RTL_BY_DESIGN } from '../../data/repo'
import { base } from '../base'
import type { DesignDef } from '../types'
import { BLOCKS, LINKS } from './blocks'
import { LOGIC_DESIGN } from './logic'
import { WIRING } from './wiring'
import { MAP } from './memory/map'
import { GLOSSARY } from './glossary'
import { hoverPe } from './hovers'
import { comb, newSig, tick } from './model'
import { activities, phaseStory, progress } from './now'
import { PROBES } from './probes'
import { question } from './quiz'
import { meaning } from './signals'
import { cloneState, newState, STATE_NAMES, type Sig, type State } from './state'
import { TOUR } from './tour'
import { detector, JUMPS, TRACES } from './traces'

export const wsOptimized: DesignDef<State, Sig> = {
  id: 'ws-optimized',
  name: 'WS optimized',
  dataflow: 'Weight Stationary, optimized',
  tagline: 'The weight-stationary snake in 3 KB of SRAM: the image streams into a 28-row ring while the array computes',
  about: 'The weight-stationary array (psums walk a snake of 64 PEs, one output pixel per cycle) with seven changes: the image streams into a ring of 28 rows during compute, the kernel shares the image macros (3 KB of SRAM), feeders reuse each other\'s pixel words, the PEs carry no weight tags or valid bits, the job constants are registered and the output side sends a word per cycle. 14,021 cycles on the reference workload.',
  newState, newSig, cloneState, comb, tick,
  phaseOf: (st) => st.ctrl.state,
  STATE_NAMES,
  PHASE_COLOR: base.PHASE_COLOR,
  PHASE_WHAT: base.PHASE_WHAT.map((t, i) => (i === 2 ? 'not used: the image loads during COMPUTE' : i === 3 ? 'runs segments while the image streams into the 28-row ring' : t)),
  PHASE_CYCLE: 'IDLE → LOAD_KERNEL → COMPUTE (the image streams in) → FINISH → DONE → IDLE.',
  TRACES, detector, JUMPS,
  RTL: RTL_BY_DESIGN['ws-optimized'] ?? {},
  TAB_ORDER: ['controller.v', 'input_side.v', 'image_ram.v', 'pixel_feeder.v', 'psum_feeder.v', 'weight_feeder.v', 'pe.v',
    'pe_array.v', 'output_writer.v', 'rescale.v', 'out_ram.v', 'output_side.v', 'conv_accel.v'],
  INSTANCE_START: {
    host_in: 'module conv_accel (', host_out: 'module conv_accel (',
    controller: 'controller u_ctrl (', input_side: 'input_side u_in (', image_ram: 'image_ram u_img (',
    pixel_feeder: 'u_feeder (', psum_feeder: 'psum_feeder u_pfeed (', weight_feeder: 'weight_feeder u_wfeed (',
    pe_array: 'pe_array u_array (', output_writer: 'output_writer u_writer (', out_ram: 'out_ram u_out_ram (',
    output_side: 'output_side u_out (',
  },
  FOCUS: [
    { file: 'pe.v', label: 'PE', row: true, col: true },
    { file: 'pixel_feeder.v', label: 'Feeder of row', row: true, col: false },
  ],
  PROBES,
  defaultFile: { overview: 'controller.v', array: 'pe.v', pe: 'pe.v' },
  BLOCKS, LINKS,
  miniCell: (s, n) => {
    const pe = (s.st as State).pe
    return pe.pv_q[n] ? 'mac' : pe.wv_q[n] ? 'shift' : null
  },
  ArrayView: lazy(() => import('./ArrayView').then((m) => ({ default: m.ArrayView }))),
  arrayTab: 'Snake array',
  GLOSSARY, meaning, phaseStory, activities, progress, question, TOUR, hoverPe,
  WIRING, LOGIC: LOGIC_DESIGN,
  MEMORY: { View: lazy(() => import('../../views/MemoryView').then((m) => ({ default: m.MemoryView }))), map: MAP },
  PRESET_NOTES: base.PRESET_NOTES,
}
