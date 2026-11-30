// The browser engine (TS model + TS testbench) must produce the gold outputs of every
// public test, and at(c) must give the same state as the first pass.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { Engine } from '../src/sim/engine'
import { makeJob, parseIn } from '../src/sim/jobs'

const repo = new URL('../../', import.meta.url).pathname
const load = (t: string) => parseIn(t, readFileSync(`${repo}tests/public/${t}.in`, 'utf8'))

describe('engine', () => {
  for (const t of ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'])
    it(`${t}: outputs equal the gold model`, () => {
      const e = new Engine(load(t))
      expect(e.passed().every(Boolean)).toBe(true)
      expect(e.doneCycle.length).toBe(e.test.jobs.length)
    })

  it('random jobs, odd sizes, stalls', () => {
    const jobs = [makeJob(17, 5, 77, 9, 'random', 3), makeJob(23, 2, 200, 12, 'max', 4), makeJob(19, 16, 1, 31, 'ramp', 5)]
    const e = new Engine({ name: 'mix', jobs, stallIn: [30, 4], stallOut: [50, 8], startDelay: 5, seed: 9 })
    expect(e.passed()).toEqual([true, true, true])
  })

  it('seeking replays to the same state and traces', () => {
    const e = new Engine(load('p2'))
    for (const c of [0, 5, 130, 129, 64, 63, 500, e.cycles - 1, 7]) {
      const s = e.at(c)
      expect(s.cycle).toBe(c)
      expect(s.st.ctrl.state).toBe(e.traces.state[c])
      expect(s.sig.out_data >>> 0).toBe(e.traces.out_data[c])
      expect(s.sig.tok_w).toBe(e.traces.tok_w[c])
    }
  })
})
