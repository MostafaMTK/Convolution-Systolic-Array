// =============================================================================
// tour.ts - a guided walk through one job, step by step
// =============================================================================
// Each step moves the simulation to a real cycle of the loaded job (found from its events,
// so the tour works for any job), picks the view and what to highlight, and explains.
// =============================================================================
import type { Engine } from '../sim/engine'
import { S_COMPUTE, S_LOAD_IMAGE, S_LOAD_KERNEL } from '../sim/state'
import type { View } from '../store'

export interface TourSetup { cycle: number; view: View; select?: string | null; pe?: number | null; code?: string | null }
export interface TourStep { title: string; body: string; setup: (e: Engine) => TourSetup }

/** First cycle of job 0 where the controller is in `state`, plus `after` cycles. */
function inState(e: Engine, state: number, after = 0): number {
  const st = e.traces.state
  const from = e.acceptCycle[0] ?? 0
  for (let c = from; c < e.cycles; c++) if (st[c] === state) return Math.min(e.cycles - 1, c + after)
  return from
}
const ev = (e: Engine, kind: Parameters<Engine['firstEvent']>[0], after = 0, fallback = 0) =>
  Math.min(e.cycles - 1, (e.firstEvent(kind, 0)?.cycle ?? fallback) + after)

export const TOUR: TourStep[] = [
  {
    title: 'What this chip computes',
    body: 'A convolution: every output pixel is a weighted sum of a K × K patch of the image, out[r][c] = Σ I[r+u][c+v] × W[u][v], then scaled back to 8 bits. Image filters, blurs and the layers of neural networks are built from this. The diagram shows every block of the chip and the wires between them. Hover anything to read about it.',
    setup: (e) => ({ cycle: Math.max(0, (e.acceptCycle[0] ?? 1) - 1), view: 'overview', select: null }),
  },
  {
    title: 'Starting a job: a handshake',
    body: 'The host puts N, K, M and s on the cfg wires and raises start. The controller is idle, so ready is 1: on the edge where start and ready are both 1, the job is accepted and the configuration is copied. Every exchange with the host works this way, with valid/ready pairs.',
    setup: (e) => ({ cycle: e.acceptCycle[0] ?? 0, view: 'overview', select: 'controller' }),
  },
  {
    title: 'Loading the kernel',
    body: 'The kernel arrives first, 4 weights per 32-bit word. The input side writes each word straight into a spare area of the output RAM, where the weight feeder will read it during the computation.',
    setup: (e) => ({ cycle: inState(e, S_LOAD_KERNEL, 1), view: 'overview', select: 'input_side' }),
  },
  {
    title: 'Loading the image',
    body: 'Then the image, also 4 pixels per word. The input side realigns the words so each image row starts on a fresh word, and stores even rows in bank 0 and odd rows in bank 1. Two banks let two feeders read in the same cycle.',
    setup: (e) => ({ cycle: inState(e, S_LOAD_IMAGE, 6), view: 'overview', select: 'image_ram' }),
  },
  {
    title: 'One command per cycle',
    body: 'Now the controller walks four nested loops (band, tile, kernel row, step) and issues one command every cycle. The code panel follows the simulation: ▶ marks a line that runs on the coming clock edge, ● a line that is true now. Press → a few times and watch the loop counters advance.',
    setup: (e) => ({ cycle: inState(e, S_COMPUTE, 2), view: 'overview', select: 'controller', code: 'controller.v' }),
  },
  {
    title: 'Inside a PE: multiply and accumulate',
    body: 'Each of the 64 PEs owns one output pixel of the current 8 × 8 tile. When a token says mac, the PE adds pixel × weight to its sum, which never leaves the PE until it is complete. Hover any PE for its numbers; the selected one is followed in pe.v.',
    setup: (e) => ({ cycle: ev(e, 'tile_start', 2, inState(e, S_COMPUTE)), view: 'array', pe: 9, code: 'pe.v' }),
  },
  {
    title: 'Skew: every row one cycle later',
    body: 'Tokens enter at the top and move down one row per cycle, so row i does the work of row 0, i cycles later. The pixel feeders are chained the same way. Look at the input image on the right: the pixels being multiplied form a staircase, not a rectangle.',
    setup: (e) => ({ cycle: ev(e, 'tile_start', 9, inState(e, S_COMPUTE)), view: 'array', pe: 18 }),
  },
  {
    title: 'Finished sums leave the top',
    body: 'After the last MAC of a tile each PE copies its sum into a result register. The results climb one row per cycle, a tile row leaves the top every 2 cycles, and the rescalers turn each 24-bit sum into an 8-bit pixel: round(sum × M / 2^s), clamped to 255.',
    setup: (e) => ({ cycle: ev(e, 'result_out', 1, inState(e, S_COMPUTE)), view: 'array', pe: 0, code: 'rescale.v' }),
  },
  {
    title: 'The output buffer',
    body: 'The output writer places each row of 8 pixels at its final position in a circular buffer, using byte masks so tiles never overwrite each other. When a whole band of 8 output rows is complete, its words become ready to send.',
    // one cycle before the event: the edge on which words_ready moves up
    setup: (e) => ({ cycle: ev(e, 'band_ready', -1, inState(e, S_COMPUTE)), view: 'overview', select: 'output_writer', code: 'output_writer.v' }),
  },
  {
    title: 'Streaming the result out',
    body: 'The output side sends the ready words in order with out_valid; the host takes each with out_ready. It streams while the array already computes the next band. When the last word is taken, done pulses for one cycle and the chip is ready for the next job. That is the whole journey.',
    setup: (e) => ({ cycle: ev(e, 'first_out', 0, inState(e, S_COMPUTE)), view: 'overview', select: 'output_side', code: 'output_side.v' }),
  },
]
