// The weight-stationary design in the Optimizations tab: its dataflow, step by step.
import { OptimView } from '../../optim/OptimView'
import { ChunkDemo, InterleaveDemo, SnakeDemo, SplitDemo, SwapDemo } from '../../optim/demos/ws'
import type { OptimDesign } from '../../optim/types'

const any = (a: ArrayLike<number>) => { for (let i = 0; i < a.length; i++) if (a[i]) return true; return false }

export const OPTIM: OptimDesign = {
  headline: 'A different dataflow: each PE keeps a weight, partial sums walk a snake through all 64 PEs.',
  intro: 'Same ports, memories (6 KB) and flow as the base, but the array keeps the kernel and moves the sums. One output pixel leaves every cycle (two for K ≤ 4), with no fill between kernel rows. Measured: 64 × 64 with K = 16 takes 12,401 cycles (base 19,957, −38 %), the reference workload 15,843 (base 23,501). Small or odd kernels pay for the 8 × 8 chunks: K = 13 uses 4 chunks of 64 weights for 169, and p3 takes 3,892 cycles (base 2,708).',
  steps: [
    {
      id: 'snake', title: 'Weights stay, partial sums walk a snake',
      problem: 'Output stationary keeps sums in place and must stream a new pixel row through the array for every kernel row (the refill).',
      idea: 'Each PE keeps one weight of an 8 × 8 kernel chunk. A partial sum enters PE 0 and follows a snake through all 64 PEs; in each row the pixels flow the other way (Kung\'s W1), so the sum meets a new pixel at every hop and adds its product.',
      gain: 'After 64 hops the sum holds the whole 8 × 8 chunk: no refill, no fill per kernel row, and weights move only when the chunk changes.',
      Demo: SnakeDemo,
      sim: { label: 'See psums in the snake', view: 'array', find: (s) => any(s.st.pe.pv_q), preset: 'p1' },
    },
    {
      id: 'interleave', title: 'Two output rows interleaved: one output per cycle',
      problem: 'With pixels and sums moving against each other, one stream of sums can use each PE only every other cycle.',
      idea: 'Two output rows (r and r + 1, streams A and B) are interleaved cycle by cycle: B\'s sums fill the cycles A leaves free.',
      gain: 'Every PE works every cycle, and one finished output pixel leaves the snake each cycle.',
      Demo: InterleaveDemo,
      sim: { label: 'See a finished output leave the snake', view: 'array', find: (s) => !!s.sig.out_pv && !!s.sig.out_pf, preset: 'p1' },
    },
    {
      id: 'split', title: 'Split mode for K ≤ 4',
      problem: 'A 4 × 4 kernel fills only 4 of the 8 rows: half the snake would multiply by zero.',
      idea: 'The snake is cut in two halves of 32 PEs: PE 31 hands its sum out and PE 32 takes a fresh one. Each half computes its own pair of output rows.',
      gain: 'Two output pixels per cycle for small kernels.',
      Demo: SplitDemo,
      sim: { label: 'See split mode', view: 'array', find: (s) => !!s.sig.split && any(s.st.pe.pv_q), preset: 'p1' },
    },
    {
      id: 'chunks', title: 'Big kernels: four chunks, psums parked in the output RAM',
      problem: 'A 16 × 16 kernel has 256 weights for 64 PEs. Keeping the partial sums of the whole image between passes would need about 7 KB: over the 8 KB budget with the image.',
      idea: 'For K > 8 the kernel is cut into four 8 × 8 chunks, run back to back for one row pair at a time. Between chunks each psum waits at 160 + column of the output RAM and comes back into the snake start for the next chunk.',
      gain: 'Only one row pair of psums is kept (at most 2 × 56 × 24 bits), in RAM that was free. The additions across chunks all happen in the array.',
      Demo: ChunkDemo,
      sim: { label: 'See a psum parked', view: 'memory', memUnit: 'writer', find: (s) => !!s.sig.ps_wr, preset: 'p3' },
    },
    {
      id: 'swap', title: 'Shadow weights: the next chunk loads while this one computes',
      problem: 'Changing the 64 weights between chunks would stop the array for at least 64 cycles each time.',
      idea: 'Weight tokens {w, tag} travel the snake into a shadow weight w_sh while the active weights work. A swap bit travels one slot ahead of the next chunk\'s first psum and copies w_sh into w_act just as that psum arrives.',
      gain: 'Chunks follow each other with no pause for weights.',
      Demo: SwapDemo,
      sim: { label: 'See weight tokens during a compute', view: 'array', find: (s) => any(s.st.pe.wv_q) && !!s.st.ctrl.cur_valid, preset: 'p3' },
    },
  ],
}

export const Optim = () => <OptimView data={OPTIM} />
