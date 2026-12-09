// The base-optimized design: the base array, much faster (designs/base-optimized/rtl).
import { lazy } from 'react'
import { RTL_BY_DESIGN } from '../../data/repo'
import { base } from '../base'
import { hoverPe } from '../base/hovers'
import type { DesignDef } from '../types'
import { BLOCKS, LINKS } from './blocks'
import { WIRING } from './wiring'
import { MAP } from './memory/map'
import { LOGIC_DESIGN } from './logic'
import { GLOSSARY } from './glossary'
import { comb, newSig, tick } from './model'
import { activities, phaseStory, progress } from './now'
import { PROBES } from './probes'
import { question } from './quiz'
import { meaning } from './signals'
import { cloneState, newState, STATE_NAMES, type Sig, type State } from './state'
import { TOUR } from './tour'
import { detector, JUMPS, TRACES } from './traces'

export const baseOptimized: DesignDef<State, Sig> = {
  id: 'base-optimized',
  name: 'Base optimized',
  dataflow: 'Output Stationary Optimized',
  tagline: 'The base 8 × 8 array, much faster: compute while loading, shadow pixels, drain through acc, a word out every cycle',
  about: 'Same output-stationary array as the base. The image streams into a 24-row ring while the array computes; each PE has a shadow pixel so kernel rows 1..K-1 need no refill; sums drain out through acc; the output side packs and sends a word every cycle. 3 KB of SRAM.',
  newState, newSig, cloneState, comb, tick,
  phaseOf: (st) => st.ctrl.state,
  STATE_NAMES,
  PHASE_COLOR: base.PHASE_COLOR,
  PHASE_WHAT: ['waits for the host to raise start', 'receives the kernel words', '(not used: the image loads during COMPUTE)',
    'issues one command per cycle while the image keeps streaming in', 'waits for the last output words to be taken', 'pulses done'],
  PHASE_CYCLE: 'IDLE → LOAD_KERNEL → COMPUTE (image loads meanwhile) → FINISH → DONE → IDLE.',
  TRACES, detector, JUMPS,
  RTL: RTL_BY_DESIGN['base-optimized'] ?? {},
  TAB_ORDER: ['controller.v', 'input_side.v', 'image_ram.v', 'pixel_feeder.v', 'bottom_feeder.v', 'weight_feeder.v', 'pe.v',
    'pe_array.v', 'rescale.v', 'output_writer.v', 'out_ram.v', 'output_side.v', 'conv_accel.v'],
  INSTANCE_START: { ...base.INSTANCE_START, bottom_feeder: 'bottom_feeder u_bottom (' },
  FOCUS: base.FOCUS,
  PROBES,
  defaultFile: base.defaultFile,
  BLOCKS, LINKS,
  miniCell: (s, n) => {
    const pe = (s.st as State).pe
    return pe.mac_q[n] ? 'mac' : pe.drain_q[n] || pe.res_valid_q[n] ? 'res' : pe.shift_q[n] || pe.load_q[n] ? 'shift' : null
  },
  ArrayView: lazy(() => Promise.all([import('../base/ArrayView'), import('./story')]).then(([v, s]) =>
    ({ default: v.makeArrayView(s.arrayStory as unknown as Parameters<typeof v.makeArrayView>[0]) }))),
  arrayTab: 'Systolic array',
  GLOSSARY, meaning, phaseStory, activities, progress, question, TOUR, hoverPe,
  MEMORY: { View: lazy(() => import('../../views/MemoryView').then((m) => ({ default: m.MemoryView }))), map: MAP },
  WIRING, LOGIC: LOGIC_DESIGN,
  PRESET_NOTES: base.PRESET_NOTES,
}
