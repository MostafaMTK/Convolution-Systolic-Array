// The ws-optimized design in the Optimizations tab: what it changes in weight-stationary, step by step
// (docs/ws_optimized.md of the team repo: RTL cycle counts, Yosys flop counts, and the full flow).
import { OptimView } from '../../optim/OptimView'
import { SnakeDemo, SwapDemo } from '../../optim/demos/ws'
import type { OptimDesign } from '../../optim/types'

const any = (a: ArrayLike<number>) => { for (let i = 0; i < a.length; i++) if (a[i]) return true; return false }

export const OPTIM: OptimDesign = {
  headline: 'Weight stationary in 3 KB of SRAM: the image loads while the array computes, and the PEs carry less.',
  intro: 'The weight-stationary dataflow (each PE keeps a weight, psums walk a snake of 64 PEs) with seven changes. The reference workload (N = 64 with K = 3, then K = 16) takes 14,021 cycles (weight-stationary 15,841, base-optimized 15,762); the clock it meets improves to 15.10 ns of effective period (base-optimized 16.95 ns). Area is 1.208 mm² (weight-stationary 1.608, base-optimized 1.267). The cost is power: 40.6 mW at the graded corner (base-optimized 20.6 mW).',
  steps: [
    {
      id: 'dataflow', title: 'The starting point: weights stay, psums walk a snake',
      problem: 'This design keeps the weight-stationary dataflow; the steps below change how it is fed and what it stores.',
      idea: 'Each PE keeps one weight of an 8 × 8 kernel chunk; a partial sum follows a snake through all 64 PEs while pixels flow the other way along each row. Two output rows are interleaved, so one output pixel leaves per cycle (two for K ≤ 4).',
      gain: 'No refill per kernel row; the next chunk\'s weights load into shadow registers while the current chunk computes.',
      Demo: SnakeDemo,
      sim: { label: 'See psums in the snake', view: 'array', find: (s) => any(s.st.pe.pv_q), preset: 'p1' },
    },
    {
      id: 'ring', title: 'A3 + A4: the image streams in during compute; 3 KB of SRAM',
      problem: 'Weight-stationary stores the whole image (2 × 2 KB) before computing and keeps the kernel in a second pair of macros: 6 KB, and the array waits for the whole image to arrive.',
      idea: 'The image goes into a ring of 28 rows in two 1 KB macros; row R lives in slot R mod 28. A segment starts as soon as the rows it reads are written (rows_done), and the input side writes row R only once row R − 28 is no longer read (free_row). The kernel moves to the top of the same macros (224..255), and one 1 KB macro holds the output ring and the parked psums.',
      gain: '−1,776 cycles on the reference workload (the image load overlaps the compute), and the macros shrink from 0.951 to 0.572 mm².',
      sim: { label: 'See the image stream in during compute', view: 'memory', memUnit: 'input', find: (s) => !!s.sig.load_image && !!s.sig.take_i && !!s.st.ctrl.cur_valid, preset: 'p6' },
    },
    {
      id: 'reuse', title: 'B3: vertical pixel reuse',
      problem: 'Every feeder read both of its streams from the image RAM: 16 reads per 8 cycles, spread over both ports of both macros.',
      idea: 'Stream B of array row i is image row r + u0 + i + 1, exactly stream A of row i + 1, which runs 8 cycles later. So feeder i + 1 takes feeder i\'s stream-B word as its stream A; only the head of a chain (feeder 0, and feeder 4 in split mode) reads stream A.',
      gain: '8 or 10 reads per 8 cycles, all on port 1, so port 0 is free for the image writes and kernel reads of A3/A4. −278 flops.',
      sim: { label: 'See a chained stream-A word', view: 'memory', memUnit: 'feeder', find: (s) => any(s.sig.px_rd_en) && !s.sig.px_rd_en[8] && !!s.sig.fd_active[1], preset: 'p1' },
    },
    {
      id: 'tags', title: 'B2 + B4: no weight tags, no valid or final bits in the PEs',
      problem: 'Every PE carried a 6-bit tag for the weight tokens and valid/final bits with every psum: 66 flops per PE.',
      idea: 'Tokens leave in snake order and a PE keeps the first token that reaches it while its shadow register is free (one "full" bit). The output writer follows the segment order itself: the swap bit leaving the snake marks slot 0, and from the slot number it knows each psum\'s row, column and chunk.',
      gain: '−436 flops: 59 per PE instead of 66.',
      Demo: SwapDemo,
      sim: { label: 'See tokens pass full PEs', view: 'array', find: (s) => any(s.st.pe.wv_q) && any(s.st.pe.full), preset: 'p3' },
    },
    {
      id: 'consts', title: 'A2: registered job constants, the room check as a running sum',
      problem: 'Wout², the word counts and (r + r_step) · Wout were computed with multipliers on the in_ready, SRAM and segment-decision paths.',
      idea: 'The word counts are taken from the configuration when the job is accepted; Wout, Wout² and the word total settle in registers a few cycles later (init holds the writer meanwhile). The end of the next row pair is a running sum (pair_end += r_step · Wout).',
      gain: 'No multiplier on a timing path: part of the clock gain (effective period 15.10 ns against 16.95 ns for base-optimized).',
      sim: { label: 'See the room check', view: 'overview', find: (s) => !!s.sig.decide, preset: 'p1' },
    },
    {
      id: 'out', title: 'A1: the output side at full speed',
      problem: 'The output side sent one word every 2 cycles: it waited for each read before starting the next.',
      idea: 'A read starts whenever the two slots (out_data and a skid register) cannot overflow, so a word leaves every cycle; under back-pressure at most two words wait.',
      gain: '−44 cycles on the reference workload, more when the output is the bottleneck.',
      sim: { label: 'See a word wait in the skid register', view: 'memory', memUnit: 'output', find: (s) => !!s.st.os.skid_valid, preset: 'p5' },
    },
  ],
}

export const Optim = () => <OptimView data={OPTIM} />
