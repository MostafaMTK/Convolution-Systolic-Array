// The debugger view must point at real RTL lines of each design, and its probes must fire
// when the model does.
import { describe, expect, it } from 'vitest'
import { brokenProbes } from '../src/explain/probes'
import { Engine } from '../src/sim/engine'
import { makeJob, type Test } from '../src/sim/jobs'
import { ALL, design, load } from './designs'

// p1 has N = 16: no image row ends inside a word, so the realigner's tail never runs; the
// N = 17 job covers it. The K = 11 job covers kernels of more than 8 (several chunks / tiles).
// p4 (three jobs back to back) covers jobs that overlap in the pipeline design.
const odd: Test = { name: 'n17', jobs: [makeJob(17, 5, 77, 9, 'random', 3)], stallIn: [0, 1], stallOut: [0, 1], startDelay: 0, seed: 1 }
const big: Test = { name: 'k11', jobs: [makeJob(20, 11, 30, 14, 'random', 2), makeJob(18, 2, 90, 9, 'random', 6)], stallIn: [20, 3], stallOut: [40, 6], startDelay: 0, seed: 3 }

for (const { design: ds } of ALL)
  describe(`code probes, ${ds.id}`, () => {
    it('every anchor is found exactly once in its RTL file (or at its nth place)', () => {
      expect(brokenProbes(ds)).toEqual([])
    })

    it('every probe is active on some cycle, and its values render', () => {
      const fired = new Set<number>()
      for (const e of [new Engine(load('p1'), ds), new Engine(load('p4'), ds), new Engine(odd, ds), new Engine(big, ds)])
        for (let c = 0; c < e.cycles; c++) {
          const s = e.at(c)
          ds.PROBES.forEach((p, k) => {
            for (const pe of [0, 63]) if (p.active(s, { pe })) { fired.add(k); p.values?.(s, { pe }) }
          })
        }
      const silent = ds.PROBES.filter((_, k) => !fired.has(k)).map((p) => `${p.file}: ${p.anchor}`)
      expect(silent).toEqual([])
    })

    it('every tab and focus file exists', () => {
      for (const f of ds.TAB_ORDER) expect(ds.RTL[f], f).toBeTruthy()
      for (const f of ds.FOCUS) expect(ds.RTL[f.file], f.file).toBeTruthy()
      expect(ds.PROBES.length).toBeGreaterThan(20)
    })
  })

describe('base: the MAC line of the followed PE', () => {
  it('is active exactly when that PE has mac_q = 1', () => {
    const ds = design('base')
    const e = new Engine(load('p1'), ds)
    const mac = ds.PROBES.find((p) => p.file === 'pe.v' && p.anchor === 'acc <= acc_next;')!
    for (const pe of [0, 9, 63])
      for (let c = 0; c < e.cycles; c++) {
        const s = e.at(c)
        expect(mac.active(s, { pe })).toBe(!!s.st.pe.mac_q[pe])
      }
  })
})
