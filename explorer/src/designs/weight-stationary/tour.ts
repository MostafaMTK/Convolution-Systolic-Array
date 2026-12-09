// A guided walk through one job of the weight-stationary design.
import type { Engine } from '../../sim/engine'
import type { TourStep } from '../types'
import { S_LOAD_IMAGE, S_LOAD_KERNEL } from './state'

const cache = new WeakMap<Engine, number[]>()
function points(e: Engine): number[] {
  let p = cache.get(e)
  if (p) return p
  const st = e.traces.state
  const a0 = e.acceptCycle[0] ?? 0
  const inState = (x: number, after = 0) => { for (let c = a0; c < e.cycles; c++) if (st[c] === x) return c + after; return a0 }
  const ev = (k: string, after = 0) => (e.events.find((x) => x.kind === k && x.job === 0)?.cycle ?? a0) + after
  const raw = [Math.max(0, a0 - 1), inState(S_LOAD_KERNEL, 2), inState(S_LOAD_IMAGE, 4), ev('tile_start', 0), ev('tile_start', 20),
    ev('tile_start', 60), ev('result_out', 0), ev('band_ready', 0), ev('first_out', 0)]
  p = []
  let m = 0
  for (const c of raw) { m = Math.max(m, Math.min(e.cycles - 1, Math.max(0, c))); p.push(m) }
  cache.set(e, p)
  return p
}
const at = (i: number) => (e: Engine) => points(e)[i]

export const TOUR: TourStep[] = [
  { title: 'Weights stay, sums move', body: 'Same job, a different dataflow: each of the 64 PEs keeps one kernel weight. Partial sums walk a snake through all of them, and pixels walk along each row the other way.',
    setup: (e) => ({ cycle: at(0)(e), view: 'overview', select: null }) },
  { title: 'The kernel goes to the output RAM', body: 'Each kernel row takes exactly 2 words at addresses 128..159, so an 8 × 8 chunk is 16 words.',
    setup: (e) => ({ cycle: at(1)(e), view: 'overview', select: 'input_side', code: 'input_side.v' }) },
  { title: 'Weight tokens find their PE', body: 'The weight feeder sends 64 tokens down the snake, each tagged with its target position. A PE takes the token whose tag has counted down to 0.',
    setup: (e) => ({ cycle: at(2)(e), view: 'array', pe: 9, code: 'pe.v' }) },
  { title: 'A segment starts', body: 'One segment = two output rows (A and B) with one kernel chunk. The controller decides it 16 cycles ahead and starts the pixel feeders.',
    setup: (e) => ({ cycle: at(3)(e), view: 'overview', select: 'controller', code: 'controller.v' }) },
  { title: 'Psums enter the snake', body: 'The psum feeder puts one psum per cycle into position 0, alternating streams A and B.',
    setup: (e) => ({ cycle: at(4)(e), view: 'array', pe: 0, code: 'psum_feeder.v' }) },
  { title: 'Counter-flow', body: 'Pixels and psums move in opposite directions, one PE per cycle, so each psum meets a new pixel at every hop: after a row of 8 PEs it has a whole kernel row of products.',
    setup: (e) => ({ cycle: at(5)(e), view: 'array', pe: 12, code: 'pe.v' }) },
  { title: 'Finished sums', body: 'After 64 hops a psum holds a whole output pixel. It is rescaled and packed into words per output row.',
    setup: (e) => ({ cycle: at(6)(e), view: 'overview', select: 'output_writer', code: 'output_writer.v' }) },
  { title: 'Rows ready', body: 'When a row is complete, words_ready moves up and the output side may read its words.',
    setup: (e) => ({ cycle: at(7)(e), view: 'overview', select: 'output_side', code: 'output_side.v' }) },
  { title: 'The output stream', body: 'Words leave in row-major order, one every two cycles.',
    setup: (e) => ({ cycle: at(8)(e), view: 'overview', select: 'host_out', code: 'output_side.v' }) },
]
