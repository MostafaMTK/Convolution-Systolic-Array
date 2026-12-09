// The pipeline design: overlapped jobs on the base datapath (designs/pipeline/rtl).
import { lazy } from 'react'
import { RTL_BY_DESIGN } from '../../data/repo'
import { hoverPe } from '../base/hovers'
import { base } from '../base'
import type { DesignDef } from '../types'
import { BLOCKS, LINKS } from './blocks'
import { WIRING } from './wiring'
import { LOGIC_DESIGN } from './logic'
import { MAP } from './memory/map'
import { GLOSSARY } from './glossary'
import { comb, newSig, tick } from './model'
import { activities, phaseStory, progress } from './now'
import { PROBES } from './probes'
import { question } from './quiz'
import { meaning } from './signals'
import { cloneState, newState, phaseOf, STATE_NAMES, type Sig, type State } from './state'
import { TOUR } from './tour'
import { detector, JUMPS, TRACES } from './traces'

export const pipeline: DesignDef<State, Sig> = {
  id: 'pipeline',
  name: 'Pipeline',
  dataflow: 'Output Stationary Pipelined',
  tagline: 'The base 8 × 8 array with overlapped jobs: load the next job and stream out the last while computing',
  about: 'The base datapath with three job stages (LOAD, COMPUTE, OUTPUT) that each hold a different job. Two kernel slots, row-by-row image release, one shared 256-word output ring with absolute word numbers, and a 2-entry output job queue. Same 6 KB of SRAM.',
  newState, newSig, cloneState, comb, tick, phaseOf,
  STATE_NAMES,
  PHASE_COLOR: ['#26315f', '#d46ba8', '#45c4e6', '#8a7cf0', '#5fcf8c', '#e7a83c'],
  PHASE_WHAT: ['every stage is idle; ready = 1', 'a job loads its kernel or image; the array is idle',
    'the array computes one job', 'the array computes one job while the next one loads',
    'the last commands of a job leave the feeders (16 cycles)', 'only output words are left to send'],
  PHASE_CYCLE: 'Three stages work at once: LOAD (job n+1) → COMPUTE (job n) → OUTPUT (jobs n and n-1). The phase shown combines them.',
  TRACES, detector, JUMPS,
  RTL: RTL_BY_DESIGN.pipeline ?? {},
  TAB_ORDER: base.TAB_ORDER,
  INSTANCE_START: base.INSTANCE_START,
  FOCUS: base.FOCUS,
  PROBES,
  defaultFile: base.defaultFile,
  BLOCKS, LINKS,
  miniCell: base.miniCell,
  ArrayView: lazy(() => Promise.all([import('../base/ArrayView'), import('./story')]).then(([v, s]) =>
    ({ default: v.makeArrayView(s.arrayStory as unknown as Parameters<typeof v.makeArrayView>[0]) }))),
  arrayTab: 'Systolic array',
  GLOSSARY, meaning, phaseStory, activities, progress, question, TOUR, hoverPe,
  WIRING, LOGIC: LOGIC_DESIGN,
  MEMORY: { View: lazy(() => import('../../views/MemoryView').then((m) => ({ default: m.MemoryView }))), map: MAP },
  PRESET_NOTES: {
    ...base.PRESET_NOTES,
    p4: 'Three jobs back to back: the best place to watch jobs overlap (COMPUTE+LOAD).',
    p6: 'The largest jobs, back to back: compare the cycle count with the base design.',
  },
}
