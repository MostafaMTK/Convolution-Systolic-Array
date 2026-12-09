// The base design in the Optimizations tab: the baseline, and where its cycles go (the
// losses the other three designs win back).
import { DESIGNS } from '../active'
import { OptimView } from '../../optim/OptimView'
import { JobTimeline } from '../../optim/Race'
import { EdgeDemo, StreamDemo } from '../../optim/demos/os'
import type { OptimDesign } from '../../optim/types'

const Phases = () => <div className="pl-7"><JobTimeline designs={DESIGNS.filter((d) => d.id === 'base')} /></div>

export const OPTIM: OptimDesign = {
  headline: 'The baseline: correct and simple. Here is where its cycles go.',
  intro: 'Each PE keeps the running sum of one output pixel of an 8 × 8 tile (output stationary): weights come down from the top, pixels move left, finished sums go up. The reference workload (two 64 × 64 jobs, K = 3 and K = 16) takes 23,501 cycles, while 64 PEs could do its multiplications in 10,145. These steps show where the difference goes. The other three designs each attack some of these losses.',
  steps: [
    {
      id: 'stream', title: 'Every kernel row refills the pixel row',
      problem: 'For each kernel row u the feeders push a fresh image row into the array: 7 shift-only cycles before the first MAC, then K MACs, then padding up to a multiple of 4. At K = 3 only 3 of 12 cycles do work; at K = 16, 16 of 24.',
      idea: 'Kept simple on purpose: every stream starts on a fresh word and a cycle ≡ 0 (mod 4), so the 8 feeders read the image RAM without ever colliding and need no arbiter.',
      gain: 'A clean, provable schedule: a tile takes exactly K·P cycles. Its cost: 33–75 % of the array time is fill and padding.',
      Demo: () => <StreamDemo />,
      sim: { label: 'See a fill cycle', view: 'array', find: (s) => !!s.st.ctrl.cmd_shift && !s.st.ctrl.cmd_mac, preset: 'p1' },
    },
    {
      id: 'edges', title: 'Edge tiles leave PEs without work',
      problem: 'The output is (N − K + 1) × (N − K + 1) pixels, cut into 8 × 8 tiles. When that is not a multiple of 8, the last tile row and column hold PEs with no output pixel, which still spend every cycle.',
      idea: 'Accepted in every design here: the tile is the unit of the schedule, and a ragged tile costs as much as a full one.',
      gain: 'At N = 64, K = 16 the output is 49 × 49 in 7 × 7 tiles: 77 % of the PE slots do useful work. With the refill (67 %) that leaves about 51 % array use.',
      Demo: EdgeDemo,
    },
    {
      id: 'phases', title: 'Load all, then compute, then send',
      problem: 'A job runs in phases: the kernel, then the whole image (N²/4 words), then every tile, then the last output words. The array is idle while the image loads, and the next job cannot start until done.',
      idea: 'The simplest controller: one job in the chip, one phase at a time. The output buffer streams band by band while the array works on the next band.',
      gain: 'Easy to verify. For K = 3 the 1,027 input cycles are longer than the MACs (541 cycles at 64 MACs per cycle), so loading decides that job.',
      Demo: Phases,
      sim: { label: 'See the image loading', view: 'overview', find: (s) => !!s.sig.load_image, preset: 'p1' },
    },
  ],
}

export const Optim = () => <OptimView data={OPTIM} />
