// The debugger view must point at real RTL lines, and its probes must fire when the model does.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { brokenProbes, PROBES } from '../src/explain/probes'
import { Engine } from '../src/sim/engine'
import { makeJob, parseIn } from '../src/sim/jobs'

const repo = new URL('../../', import.meta.url).pathname
const p1 = parseIn('p1', readFileSync(`${repo}tests/public/p1.in`, 'utf8'))

describe('code probes', () => {
  it('every anchor is found exactly once in its RTL file (or at its nth place)', () => {
    expect(brokenProbes()).toEqual([])
  })

  it('every probe is active on some cycle (p1, plus N = 17 for the row-tail writes), and its values render', () => {
    const fired = new Set<number>()
    // p1 has N = 16: no image row ends inside a word, so the realigner's tail never runs
    const odd = { name: 'n17', jobs: [makeJob(17, 5, 77, 9, 'random', 3)], stallIn: [0, 1] as [number, number], stallOut: [0, 1] as [number, number], startDelay: 0, seed: 1 }
    for (const e of [new Engine(p1), new Engine(odd)])
    for (let c = 0; c < e.cycles; c++) {
      const s = e.at(c)
      PROBES.forEach((p, k) => {
        if (p.active(s, { pe: 0 })) { fired.add(k); p.values?.(s, { pe: 0 }) }
      })
    }
    const silent = PROBES.filter((_, k) => !fired.has(k)).map((p) => `${p.file}: ${p.anchor}`)
    expect(silent).toEqual([])
  })

  it('the MAC line of the followed PE is active exactly when that PE has mac_q = 1', () => {
    const e = new Engine(p1)
    const mac = PROBES.find((p) => p.file === 'pe.v' && p.anchor === 'acc <= acc_next;')!
    for (const pe of [0, 9, 63])
      for (let c = 0; c < e.cycles; c++) {
        const s = e.at(c)
        expect(mac.active(s, { pe })).toBe(!!s.st.pe.mac_q[pe])
      }
  })
})
