// The logic views are drawn from the RTL itself (src/logic/rtl): every register's next value,
// computed from the drawn elements, must be what the simulation holds one cycle later, and
// every output port must carry the simulation's value.
import { describe, expect, it } from 'vitest'
import type { LogicDesign } from '../src/logic/bind'
import { leavesOf as leavesOfL } from '../src/logic/bind'
import { evaluate } from '../src/logic/rtl/evaluate'
import { parseModule } from '../src/logic/rtl/parse'
import { toSchematic } from '../src/logic/rtl/schematic'
import { Engine } from '../src/sim/engine'
import { makeJob } from '../src/sim/jobs'
import { ALL, load } from './designs'

const odd = { name: 'n17', jobs: [makeJob(17, 5, 77, 9, 'random', 3)], stallIn: [20, 3] as [number, number], stallOut: [30, 4] as [number, number], startDelay: 0, seed: 2 }
const COPIES: Record<string, number[]> = { pe: [0, 9, 63], row: [0, 5, 7], col: [0, 3, 7] }

for (const { design: ds } of ALL.filter((d) => d.design.LOGIC)) {
const L: LogicDesign = ds.LOGIC!
const { LOGIC } = L
const RTL = ds.RTL
const engines = [new Engine(load('p1'), ds), new Engine(odd, ds), ...(ds.id === 'pipeline' ? [new Engine(load('p4'), ds)] : [])]
const leavesOf = (file: string, s: ReturnType<Engine['at']>, k: number) => leavesOfL(L, file, s, k)
const OUT_EXPECT = { get: (file: string, n: string, s: ReturnType<Engine['at']>, k: number) => L.outExpect?.(file, n, s, k) }

describe(`${ds.id}: schematics drawn from the RTL agree with the simulation`, () => {
  for (const def of LOGIC) {
    const sch = toSchematic(parseModule(def.file, RTL[def.file]))
    const regs = sch.nodes.filter((n) => n.kind === 'reg')
    it(`${def.file}: registers' next values`, () => {
      const bad = new Map<string, string>()
      let checked = 0
      for (const e of engines)
        for (const k of def.focus ? COPIES[def.focus] : [0])
          for (let c = 0; c < e.cycles - 1; c++) {
            const v = evaluate(sch, leavesOf(def.file, e.at(c), k))
            const nexts = regs.map((r) => v.next(r))
            const later = leavesOf(def.file, e.at(c + 1), k)
            regs.forEach((r, i) => {
              const want = later.reg(r.label)
              if (want === undefined) return
              checked++
              if (nexts[i] !== want && !bad.has(r.label)) bad.set(r.label, `${e.test.name} copy ${k} cycle ${c}: drawn ${nexts[i]}, simulation ${want}`)
            })
          }
      expect([...bad.entries()].map(([r, m]) => `${r}: ${m}`)).toEqual([])
      if (regs.length) expect(checked).toBeGreaterThan(0)
    })
    it(`${def.file}: output ports`, () => {
      const outs = sch.nodes.filter((n) => n.kind === 'out')
      const bad = new Map<string, string>()
      let checked = 0
      for (const e of engines)
        for (const k of def.focus ? COPIES[def.focus] : [0])
          for (let c = 0; c < e.cycles; c++) {
            const s = e.at(c)
            const v = evaluate(sch, leavesOf(def.file, s, k))
            for (const o of outs) {
              const want = OUT_EXPECT.get(def.file, o.label, s, k) ?? leavesOf(def.file, s, k).input(o.label)
              if (want === undefined) continue
              checked++
              const got = v.node(o.id)
              if (got !== want && !bad.has(o.label)) bad.set(o.label, `${e.test.name} copy ${k} cycle ${c}: drawn ${got}, simulation ${want}`)
            }
          }
      expect([...bad.entries()].map(([r, m]) => `${r}: ${m}`)).toEqual([])
      expect(checked).toBeGreaterThan(0)
    })
  }
})
}
