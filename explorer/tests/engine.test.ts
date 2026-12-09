// The browser engine (TS model + TS testbench) must produce the gold outputs of every
// public test on every design, and at(c) must give the same state as the first pass.
import { describe, expect, it } from 'vitest'
import { Engine } from '../src/sim/engine'
import { makeJob } from '../src/sim/jobs'
import { ALL, load } from './designs'

for (const { design: ds } of ALL)
  describe(`engine, ${ds.id}`, () => {
    for (const t of ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'])
      it(`${t}: outputs equal the gold model`, () => {
        const e = new Engine(load(t), ds)
        expect(e.passed().every(Boolean)).toBe(true)
        expect(e.doneCycle.length).toBe(e.test.jobs.length)
      })

    it('random jobs, odd sizes, stalls', () => {
      const jobs = [makeJob(17, 5, 77, 9, 'random', 3), makeJob(23, 2, 200, 12, 'max', 4), makeJob(19, 16, 1, 31, 'ramp', 5)]
      const e = new Engine({ name: 'mix', jobs, stallIn: [30, 4], stallOut: [50, 8], startDelay: 5, seed: 9 }, ds)
      expect(e.passed()).toEqual([true, true, true])
    })

    it('seeking replays to the same state and traces', () => {
      const e = new Engine(load('p2'), ds)
      for (const c of [0, 5, 130, 129, 64, 63, Math.min(500, e.cycles - 2), e.cycles - 1, 7]) {
        const s = e.at(c)
        expect(s.cycle).toBe(c)
        expect(ds.phaseOf(s.st)).toBe(e.traces.state[c])
        expect(s.sig.out_data >>> 0).toBe(e.traces.out_data[c])
        for (const t of ds.TRACES) expect(t.get(s.st, s.sig, s.inp) >>> 0, t.name).toBe(e.traces[t.name][c])
      }
    })

    it('every trace the shell needs exists', () => {
      for (const n of ['state', 'macs', 'out_data']) expect(ds.TRACES.some((t) => t.name === n), n).toBe(true)
      expect(ds.STATE_NAMES.length).toBe(ds.PHASE_WHAT.length)
      expect(ds.PHASE_COLOR.length).toBeGreaterThanOrEqual(ds.STATE_NAMES.length)
    })
  })
