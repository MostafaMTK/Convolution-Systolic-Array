// =============================================================================
// driver.ts - the testbench (tb/tb_conv_accel.v) as a per-cycle state machine
// =============================================================================
// Same protocol as the Verilog testbench: inputs change on the falling edge, outputs are
// sampled on the rising edge. after(sig) runs at the falling edge that follows a cycle:
// it looks at the handshakes of that cycle and sets the inputs of the next one.
// The random stalls use their own PRNG, so a test with stalls does not stall on exactly the
// same cycles as in iverilog (the protocol is the same).
// =============================================================================
import type { Test } from './jobs'
import { pack } from './jobs'
import type { Inputs, PortSig as Sig } from '../designs/types'

export interface DriverState {
  mode: 'reset' | 'delay' | 'starting' | 'install' | 'sending' | 'end'
  job: number; word: number; wait: number
  outStall: number
  seedIn: number; seedOut: number
  cur: Inputs
  cycle: number
}

/** One PRNG step on a seed stored in the state (cloneable), 0..n-1. */
function rnd(d: DriverState, which: 'seedIn' | 'seedOut', n: number): number {
  let a = (d[which] + 0x6d2b79f5) >>> 0
  d[which] = a
  a = Math.imul(a ^ (a >>> 15), a | 1)
  a ^= a + Math.imul(a ^ (a >>> 7), a | 61)
  return Math.floor((((a ^ (a >>> 14)) >>> 0) / 4294967296) * n)
}

export class Driver {
  readonly words: number[][]       // input words per job: kernel, then image
  constructor(readonly test: Test) {
    this.words = test.jobs.map((j) => [...pack(j.kernel), ...pack(j.image)])
  }

  initial(): DriverState {
    return {
      mode: 'reset', job: 0, word: 0, wait: 0, outStall: 0,
      seedIn: this.test.seed * 7 + 1, seedOut: this.test.seed * 13 + 7919,
      cur: { rst_n: 0, cfg_image_size: 0, cfg_kernel_size: 0, cfg_scale: 0, cfg_shift: 0,
             start: 0, in_data: 0, in_valid: 0, out_ready: 0 },
      cycle: 0,
    }
  }

  /** The falling edge after cycle d.cycle: sets the inputs of the next cycle. */
  after(d: DriverState, g: Sig): void {
    const t = this.test
    const inp = d.cur
    const accepted = inp.start && g.ready && inp.rst_n
    const taken = inp.in_valid && g.in_ready
    d.cycle++

    // ---- out_ready, with random stalls ----
    if (d.outStall > 0) { inp.out_ready = 0; d.outStall-- }
    else if (t.stallOut[0] > 0 && rnd(d, 'seedOut', 100) < t.stallOut[0]) {
      inp.out_ready = 0; d.outStall = rnd(d, 'seedOut', t.stallOut[1])
    } else inp.out_ready = d.cycle >= 1 ? 1 : 0

    // ---- reset is released between the edges ending cycles 2 and 3 ----
    if (d.mode === 'reset') {
      if (d.cycle >= 3) inp.rst_n = 1
      if (d.cycle >= 4) this.beginJob(d)
      return
    }
    switch (d.mode) {
      case 'delay':
        if (--d.wait <= 0) this.raiseStart(d)
        break
      case 'starting':
        if (accepted) {
          inp.start = 0
          // the configuration may change after acceptance (the testbench does this too)
          inp.cfg_image_size = rnd(d, 'seedIn', 128); inp.cfg_kernel_size = rnd(d, 'seedIn', 32)
          inp.cfg_scale = rnd(d, 'seedIn', 256); inp.cfg_shift = rnd(d, 'seedIn', 32)
          d.word = 0
          this.nextWord(d)
        }
        break
      case 'install':
        if (--d.wait <= 0) this.offerWord(d)
        break
      case 'sending':
        if (taken) {
          d.word++
          if (d.word >= this.words[d.job].length) {
            inp.in_valid = 0
            d.job++
            if (d.job < t.jobs.length) this.beginJob(d)
            else d.mode = 'end'
          } else this.nextWord(d)
        }
        break
    }
  }

  private beginJob(d: DriverState) {
    if (this.test.startDelay > 0) {
      const w = rnd(d, 'seedIn', this.test.startDelay + 1)
      if (w > 0) { d.mode = 'delay'; d.wait = w; return }
    }
    this.raiseStart(d)
  }

  private raiseStart(d: DriverState) {
    const j = this.test.jobs[d.job]
    Object.assign(d.cur, { cfg_image_size: j.N, cfg_kernel_size: j.K, cfg_scale: j.M, cfg_shift: j.s, start: 1 })
    d.mode = 'starting'
  }

  private nextWord(d: DriverState) {
    const [p, l] = this.test.stallIn
    if (p > 0 && rnd(d, 'seedIn', 100) < p) {
      d.cur.in_valid = 0
      d.cur.in_data = rnd(d, 'seedIn', 2 ** 32) >>> 0
      d.wait = 1 + rnd(d, 'seedIn', l)
      d.mode = 'install'
    } else this.offerWord(d)
  }

  private offerWord(d: DriverState) {
    d.cur.in_valid = 1
    d.cur.in_data = this.words[d.job][d.word]
    d.mode = 'sending'
  }
}
