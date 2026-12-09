// The base design: the team's first RTL (output-stationary 8 x 8 array, 6 KB of SRAM).
import { RTL_BY_DESIGN } from '../../data/repo'
import { lazy } from 'react'
import type { DesignDef } from '../types'
import { BLOCKS, LINKS } from './blocks'
import { WIRING } from './wiring'
import { LOGIC_DESIGN } from './logic'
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

export const base: DesignDef<State, Sig> = {
  id: 'base',
  name: 'Base',
  tagline: 'An 8 × 8 output-stationary systolic convolution accelerator on sky130, running its real RTL cycle by cycle',
  about: 'The first design. Each PE keeps one output pixel of an 8 × 8 tile; pixels move left, weight tokens move down, finished sums move up. One job at a time; the image is loaded whole before computing. 6 KB of SRAM.',
  newState, newSig, cloneState, comb, tick,
  phaseOf: (st) => st.ctrl.state,
  STATE_NAMES,
  PHASE_COLOR: ['#26315f', '#d46ba8', '#b0559a', '#45c4e6', '#5fcf8c', '#e7a83c'],
  PHASE_WHAT: ['waits for the host to raise start', 'receives the kernel words', 'receives and realigns the image words',
    'issues one command per cycle to the array', 'waits for the last output words to be taken', 'pulses done'],
  PHASE_CYCLE: 'IDLE → LOAD_KERNEL → LOAD_IMAGE → COMPUTE → FINISH → DONE → IDLE, one job after the other.',
  TRACES, detector, JUMPS,
  RTL: RTL_BY_DESIGN.base ?? {},
  TAB_ORDER: ['controller.v', 'input_side.v', 'image_ram.v', 'pixel_feeder.v', 'weight_feeder.v', 'pe.v',
    'pe_array.v', 'rescale.v', 'output_writer.v', 'out_ram.v', 'output_side.v', 'conv_accel.v'],
  INSTANCE_START: {
    host_in: 'module conv_accel (', host_out: 'module conv_accel (',
    controller: 'controller u_ctrl (', input_side: 'input_side u_in (', image_ram: 'image_ram u_img (',
    pixel_feeder: 'u_feeder (', weight_feeder: 'weight_feeder u_wfeed (', pe_array: 'pe_array u_array (',
    rescale: 'rescale u_rescale (', output_writer: 'output_writer u_writer (', out_ram: 'out_ram u_out_ram (',
    output_side: 'output_side u_out (',
  },
  FOCUS: [
    { file: 'pe.v', label: 'PE', row: true, col: true },
    { file: 'pixel_feeder.v', label: 'Feeder of row', row: true, col: false },
    { file: 'rescale.v', label: 'Rescaler of column', row: false, col: true },
  ],
  PROBES,
  defaultFile: { overview: 'controller.v', array: 'pe.v', pe: 'pe.v' },
  BLOCKS, LINKS,
  miniCell: (s, n) => {
    const pe = (s.st as State).pe
    return pe.mac_q[n] ? 'mac' : pe.res_valid_q[n] ? 'res' : pe.shift_q[n] ? 'shift' : null
  },
  // loaded on first use: the view imports the store, which imports the designs
  ArrayView: lazy(() => import('./ArrayView').then((m) => ({ default: m.ArrayView }))),
  arrayTab: 'Systolic array',
  GLOSSARY, meaning, phaseStory, activities, progress, question, TOUR, hoverPe,
  WIRING, LOGIC: LOGIC_DESIGN,
  MEMORY: { View: lazy(() => import('../../views/MemoryView').then((m) => ({ default: m.MemoryView }))), map: MAP },
  PRESET_NOTES: {
    p1: 'Smallest job: a 16×16 image, a 3×3 kernel, small pixel values. Start here.',
    p2: '20×20 image, 4×4 kernel. N is not a multiple of 4, so rows are realigned on input.',
    p3: '32×32 image with a large 13×13 kernel: long kernel-row streams.',
    p4: 'Three jobs back to back, including a 40×40 image.',
    p5: 'Random stalls on both the input and the output handshakes.',
    p6: 'The largest jobs: 64×64 images, kernels of 3×3 and 16×16.',
  },
}
