// A guided walk through one job of the base-optimized design.
import type { Engine } from '../../sim/engine'
import type { TourStep } from '../types'
import { S_COMPUTE, S_LOAD_KERNEL } from './state'

const cache = new WeakMap<Engine, number[]>()
function points(e: Engine): number[] {
  let p = cache.get(e)
  if (p) return p
  const st = e.traces.state
  const a0 = e.acceptCycle[0] ?? 0
  const inState = (x: number, after = 0) => { for (let c = a0; c < e.cycles; c++) if (st[c] === x) return c + after; return a0 }
  const ev = (k: string, after = 0) => (e.events.find((x) => x.kind === k && x.job === 0)?.cycle ?? inState(S_COMPUTE)) + after
  const raw = [Math.max(0, a0 - 1), inState(S_LOAD_KERNEL, 1), inState(S_COMPUTE, 2), ev('tile_start', 2), ev('load', 0),
    ev('load', -2), ev('result_out', 1), ev('band_ready', -1), ev('first_out', 0)]
  p = []
  let m = 0
  for (const c of raw) { m = Math.max(m, Math.min(e.cycles - 1, Math.max(0, c))); p.push(m) }
  cache.set(e, p)
  return p
}
const at = (i: number) => (e: Engine) => points(e)[i]

export const TOUR: TourStep[] = [
  { title: 'The base design, made faster',
    body: 'Same job, same 8 × 8 output-stationary array, far fewer cycles. Four ideas: the image loads while the array computes; a shadow pixel in every PE starts each kernel row without a refill; finished sums leave through acc itself; and the output side sends a word every cycle.',
    setup: (e) => ({ cycle: at(0)(e), view: 'overview', select: null }) },
  { title: 'The kernel lives in the image RAM',
    body: 'Kernel words go to addresses 192 and up of both image macros. The output RAM is now a single 1 KB macro: the design needs 3 KB of SRAM instead of 6 KB.',
    setup: (e) => ({ cycle: at(1)(e), view: 'overview', select: 'input_side', code: 'input_side.v' }) },
  { title: 'Computing while the image streams in',
    body: 'There is no LOAD_IMAGE phase. Image rows go into a ring of 24 slots, and a kernel row starts as soon as the rows it reads are in (rows_ok). The first band starts after about 9 rows, not after the whole image.',
    setup: (e) => ({ cycle: at(2)(e), view: 'overview', select: 'controller', code: 'controller.v' }) },
  { title: 'Kernel row 0: fill, then multiply',
    body: 'The first kernel row of a tile works like the base design: each row takes 7 pixels, then shifts and multiplies. During its MACs, every PE also captures the pixel of the PE below into its shadow register.',
    setup: (e) => ({ cycle: at(3)(e), view: 'array', pe: 9, code: 'pe.v' }) },
  { title: 'The shadow window',
    body: 'For kernel row u+1, PE(i, j) needs the pixels PE(i+1, j) just used. So it captured them (cap) and now loads them in one cycle (load). Row 7 captures from the bottom feeder, which reads image row r0 + u + 8.',
    setup: (e) => ({ cycle: at(4)(e), view: 'array', pe: 18, code: 'pe.v' }) },
  { title: 'The bottom feeder',
    body: 'It reads the 8 pixels of the row below the array, two words, through whichever ports are free.',
    setup: (e) => ({ cycle: at(5)(e), view: 'overview', select: 'bottom_feeder', code: 'bottom_feeder.v' }) },
  { title: 'Sums drain through acc',
    body: 'After the last MAC, drain commands copy every sum one row up, every two cycles, and emit tells the rescalers when the top row is a finished tile row. No separate result chain is needed.',
    setup: (e) => ({ cycle: at(6)(e), view: 'array', pe: 0, code: 'rescale.v' }) },
  { title: 'Row slots in the output buffer',
    body: 'Output row r goes into slot r mod 16. When a band is complete, rows_ready moves up.',
    setup: (e) => ({ cycle: at(7)(e), view: 'overview', select: 'output_writer', code: 'output_writer.v' }) },
  { title: 'A word every cycle',
    body: 'The output side packs rows into the stream (up to 3 bytes wait in hold) and reads ahead into a skid buffer, so out_valid can stay 1 every cycle while the host is ready.',
    setup: (e) => ({ cycle: at(8)(e), view: 'overview', select: 'output_side', code: 'output_side.v' }) },
]
