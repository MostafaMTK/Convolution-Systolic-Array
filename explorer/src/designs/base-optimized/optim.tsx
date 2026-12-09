// The base-optimized design in the Optimizations tab: what it changes in the base, step by step.
import { OptimView } from '../../optim/OptimView'
import { DrainDemo, MemDemo, OutDemo, RingDemo, ShadowColumnDemo, StreamDemo } from '../../optim/demos/os'
import type { OptimDesign } from '../../optim/types'

const any = (a: ArrayLike<number>) => { for (let i = 0; i < a.length; i++) if (a[i]) return true; return false }

export const OPTIM: OptimDesign = {
  headline: 'The base array, made faster and smaller: 33 % fewer cycles on the reference workload, half the SRAM.',
  intro: 'Same 8 × 8 output-stationary array and the same output rule. The image streams through a 24-row ring while the array computes, each PE keeps a shadow pixel so kernel rows need no refill, finished sums drain through acc, and the output side sends a word every cycle. Measured on the public tests: 64 × 64 with K = 3 takes 2,064 cycles (base 3,544) and with K = 16 13,700 (base 19,957), with 3 KB of SRAM instead of 6 KB.',
  steps: [
    {
      id: 'ring', title: 'Compute while the image loads: a 24-row ring',
      problem: 'The base loads the whole image before the first MAC, and keeps all 64 rows in 4 KB of SRAM.',
      idea: 'A band of 8 output rows reads only image rows 8b … 8b + K + 6 (at most 23). The image goes into a ring of 24 row slots; a band starts as soon as its rows are in, and the input writes row R only once row R − 24 is no longer read.',
      gain: 'The array starts after K + 7 rows instead of N. 64 × 64, K = 3: 3,544 → 2,064 cycles. The image needs 2 KB instead of 4 KB.',
      Demo: RingDemo,
      sim: { label: 'See a pixel read while the image loads', view: 'memory', memUnit: 'feeder', find: (s) => !!s.sig.load_image && any(s.sig.px_rd_en), preset: 'p1' },
    },
    {
      id: 'shadow', title: 'Shadow pixels: no refill between kernel rows',
      problem: 'In the base, each of the K kernel rows of a tile starts with 7 fill cycles (and padding): at K = 16 a third of the array time.',
      idea: 'While kernel row u runs, each PE also catches, in a shadow register, the pixel its lower neighbour holds: exactly its own window for row u + 1. At the end of the row it swaps the shadow in and goes on with no fill.',
      gain: 'A tile takes about 7 + K·K cycles instead of K·(K + 7, rounded up to 4). 64 × 64, K = 16: 19,957 → 13,700 cycles (−31 %).',
      Demo: () => <StreamDemo compare />,
      sim: { label: 'See a shadow capture', view: 'array', find: (s) => !!s.st.ctrl.cmd_cap, preset: 'p1' },
    },
    {
      id: 'bottom', title: 'The bottom feeder fills the last row\'s shadow',
      problem: 'PE row 7 has no lower neighbour: its next window (image row r0 + u + 8) is not in the array.',
      idea: 'A ninth feeder at the bottom edge reads that row (one word, or two for K ≥ 5, on both ports) and hands it to row 7\'s shadow registers. Its reads are timed so they never collide with the 8 pixel feeders.',
      gain: 'The shadow scheme works for every row of the array, with no stall.',
      Demo: ShadowColumnDemo,
      sim: { label: 'See a bottom-feeder read', view: 'memory', memUnit: 'feeder', find: (s) => !!s.sig.bt_rd1_en, preset: 'p1' },
    },
    {
      id: 'drain', title: 'Finished sums drain through acc',
      problem: 'The base copies each finished sum into a separate res register that carries it up the column: 25 more flip-flops in each of the 64 PEs.',
      idea: 'The sums move up through acc itself. A PE starts its next tile\'s sum only after its finished sum has left (the drain command travels with the tokens).',
      gain: '1,600 fewer flip-flops in the array, which pays for the shadow pixels\' 512.',
      Demo: DrainDemo,
      sim: { label: 'See a drain', view: 'array', find: (s) => !!s.st.ctrl.cmd_drain, preset: 'p1' },
    },
    {
      id: 'out', title: 'A word out every cycle',
      problem: 'The base output side reads a word only when nothing is in flight and its register is free: one word every 2 cycles at best. Rows are also written at packed stream positions, which needs two write ports.',
      idea: 'Output rows live in row slots (row r in slot r mod 16), so one write port is enough. The output side packs the rows into one stream and keeps a read going every cycle; a skid register catches the word that lands when the host pauses.',
      gain: 'The last band streams out twice as fast, and the output RAM shrinks to one 1 KB macro.',
      Demo: OutDemo,
      sim: { label: 'See the skid register in use', view: 'memory', memUnit: 'output', find: (s) => !!s.st.os.skid_valid, preset: 'p5' },
    },
    {
      id: 'mem', title: 'Half the SRAM: 6 KB → 3 KB',
      problem: 'SRAM macros are the largest blocks on the die: the base uses four of them (2 × 2 KB image, 2 × 1 KB output).',
      idea: 'The 24-row ring fits in two 1 KB macros, with the kernel stored at 192–255 of both (a weight read takes any free port), and the row-slot output buffer needs one 1 KB macro.',
      gain: 'Three macros instead of four, about 0.57 mm² of macro area instead of 0.94. After the flow: 33 % utilization (base 43 %) and 20.6 mW (base 26.6 mW), at the same clock.',
      Demo: MemDemo,
      sim: { label: 'See a kernel word go to the image RAM', view: 'memory', memUnit: 'input', find: (s) => !!s.sig.k_wr_en, preset: 'p1' },
    },
  ],
}

export const Optim = () => <OptimView data={OPTIM} />
