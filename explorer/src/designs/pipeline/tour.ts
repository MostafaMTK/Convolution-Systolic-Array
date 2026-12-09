// =============================================================================
// tour.ts - a guided walk through overlapped jobs (pipeline design)
// =============================================================================
import type { Engine } from '../../sim/engine'
import type { TourStep } from '../types'
import { P_COMPUTE, P_LOAD, P_OVERLAP } from './state'

/** First cycle at or after `from` whose combined phase is one of `phases`. */
function inPhase(e: Engine, phases: number[], from = 0): number | undefined {
  const st = e.traces.state
  for (let c = from; c < e.cycles; c++) if (phases.includes(st[c])) return c
  return undefined
}
const first = (e: Engine, kind: string, job = 0) => e.events.find((x) => x.kind === kind && (job < 0 || x.job === job))?.cycle

/** The cycle of every step, found once per engine and made non-decreasing. */
const cache = new WeakMap<Engine, number[]>()
function points(e: Engine): number[] {
  let p = cache.get(e)
  if (p) return p
  const a0 = e.acceptCycle[0] ?? 0
  const take0 = first(e, 'take', 0) ?? a0
  const raw = [
    Math.max(0, a0 - 1),
    a0,
    (inPhase(e, [P_LOAD], a0) ?? a0) + 1,
    take0,
    (first(e, 'tile_start', 0) ?? take0) + 2,
    e.acceptCycle[1] ?? inPhase(e, [P_OVERLAP], take0) ?? take0,
    first(e, 'release', -1) ?? take0,
    (first(e, 'result_out', 0) ?? take0) + 1,
    (first(e, 'band_ready', -1) ?? take0) - 1,
    first(e, 'take', 1) ?? inPhase(e, [P_COMPUTE], take0) ?? take0,
    e.doneCycle[0] ?? e.cycles - 1,
  ]
  p = []
  let m = 0
  for (const c of raw) { m = Math.max(m, Math.min(e.cycles - 1, Math.max(0, c))); p.push(m) }
  cache.set(e, p)
  return p
}
const at = (i: number) => (e: Engine) => points(e)[i]

export const TOUR: TourStep[] = [
  {
    title: 'One array, three jobs at once',
    body: 'This is the base accelerator turned into a pipeline of jobs. A job now moves through three stages: LOAD (kernel and image come in), COMPUTE (the array works) and OUTPUT (results stream out). Each stage can hold a different job, so the array keeps working while the host sends the next job and takes the last results.',
    setup: (e) => ({ cycle: at(0)(e), view: 'overview', select: null }),
  },
  {
    title: 'Accepting a job: only LOAD must be free',
    body: 'ready is 1 whenever the LOAD stage is idle, not when the whole chip is. The job\'s N, K, M and s are copied into the LOAD stage\'s own registers (l_n, l_k, ...), and the job gets the next kernel slot.',
    setup: (e) => ({ cycle: at(1)(e), view: 'overview', select: 'controller', code: 'controller.v' }),
  },
  {
    title: 'Two kernel slots',
    body: 'The kernel goes into slot 0 or slot 1 of the output RAM (addresses 128.. or 160..). Jobs alternate slots, so job n+1\'s kernel can load while job n\'s weights are still read. A kernel word waits one cycle if the output writer uses its bank.',
    setup: (e) => ({ cycle: at(2)(e), view: 'overview', select: 'input_side', code: 'input_side.v' }),
  },
  {
    title: 'COMPUTE takes the job',
    body: 'When the image is in, the job waits in F_WAIT until COMPUTE is idle and fewer than two jobs are still streaming out. Then it moves on: COMPUTE copies N, K, M, s and the slot, and gets the first ring word of the job\'s output (c_base). The LOAD stage is free again.',
    setup: (e) => ({ cycle: at(3)(e), view: 'overview', select: 'controller', code: 'controller.v' }),
  },
  {
    title: 'The array, as in the base design',
    body: 'The datapath is unchanged: 64 output-stationary PEs, tokens moving down, pixels moving left, one command per cycle. What changed is everything around it.',
    setup: (e) => ({ cycle: at(4)(e), view: 'array', pe: 9, code: 'pe.v' }),
  },
  {
    title: 'The next job arrives while this one computes',
    body: 'The host can start the next job now. Its kernel loads into the other slot and its image into the image RAM, while the array is busy: watch the phase say COMPUTE+LOAD.',
    setup: (e) => ({ cycle: at(5)(e), view: 'overview', select: 'input_side' }),
  },
  {
    title: 'Releasing image rows',
    body: 'There is room for only one image. So the new image may write row R only once the computing job no longer needs it: when a band starts, the rows above it are released 16 cycles later (img_rel_row). An image word for a row that is still in use simply waits (in_ready = 0).',
    setup: (e) => ({ cycle: at(6)(e), view: 'overview', select: 'image_ram', code: 'controller.v' }),
  },
  {
    title: 'Each tile carries its own job',
    body: 'Results leave the array several cycles after their commands. By then COMPUTE may hold another job, so every tile carries its job\'s numbers (tile_wout, tile_base, tile_scale, tile_shift) to the rescalers and the writer.',
    setup: (e) => ({ cycle: at(7)(e), view: 'array', pe: 0, code: 'rescale.v' }),
  },
  {
    title: 'One output ring for every job',
    body: 'All jobs share one 256-word circular buffer. Output words have absolute numbers: job n+1\'s words start where job n\'s end. A band may start only if its last word is at most 256 words ahead of the words already sent.',
    setup: (e) => ({ cycle: at(8)(e), view: 'overview', select: 'output_writer', code: 'output_writer.v' }),
  },
  {
    title: 'Two jobs in the output queue',
    body: 'The output side keeps a queue of up to two jobs: where each one ends in the ring and how many bytes its last word holds. It just sends word after word; at the end of the first queued job it clears the unused bytes, pulses done and drops the entry.',
    setup: (e) => ({ cycle: at(9)(e), view: 'overview', select: 'output_side', code: 'output_side.v' }),
  },
  {
    title: 'done, job by job',
    body: 'done still pulses once per job, in order, one cycle after its last word. Between the jobs the array was never idle for long: compare the waveform of this design with the base design on p4 or p6.',
    setup: (e) => ({ cycle: at(10)(e), view: 'overview', select: 'output_side', code: 'output_side.v' }),
  },
]
