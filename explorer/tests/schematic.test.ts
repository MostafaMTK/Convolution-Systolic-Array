// The logic views are drawn from the RTL itself (src/logic/rtl): every register's next value,
// computed from the drawn elements, must be what the simulation holds one cycle later, and
// every output port must carry the simulation's value.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { RTL } from '../src/data/repo'
import { leavesOf, LOGIC } from '../src/logic/bind'
import { evaluate } from '../src/logic/rtl/evaluate'
import { parseModule } from '../src/logic/rtl/parse'
import { toSchematic } from '../src/logic/rtl/schematic'
import { Engine } from '../src/sim/engine'
import { makeJob, parseIn } from '../src/sim/jobs'

const repo = new URL('../../', import.meta.url).pathname
const p1 = parseIn('p1', readFileSync(`${repo}tests/public/p1.in`, 'utf8'))
const odd = { name: 'n17', jobs: [makeJob(17, 5, 77, 9, 'random', 3)], stallIn: [20, 3] as [number, number], stallOut: [30, 4] as [number, number], startDelay: 0, seed: 2 }
const engines = [new Engine(p1), new Engine(odd)]
const COPIES: Record<string, number[]> = { pe: [0, 9, 63], row: [0, 5, 7], col: [0, 3, 7] }
const big = (x: number) => BigInt(x >>> 0)
/** Output ports whose simulation value is not the top-level net of the same name. */
const OUT_EXPECT: Record<string, (name: string, s: ReturnType<Engine['at']>, k: number) => bigint | undefined> = {
  'image_ram.v': (n, s) => ({ p0_dout_bank0: big(s.st.img[0].dout0), p0_dout_bank1: big(s.st.img[1].dout0), p1_dout_bank0: big(s.st.img[0].dout1), p1_dout_bank1: big(s.st.img[1].dout1) } as Record<string, bigint>)[n],
  'out_ram.v': (n, s) => ({ p1_dout_bank0: big(s.st.out[0].dout1), p1_dout_bank1: big(s.st.out[1].dout1) } as Record<string, bigint>)[n],
  'pixel_feeder.v': (n, s, k) => ({ rd_en: big(s.sig.px_rd_en[k]), rd_bank: big(s.sig.px_rd_bank[k]), rd_addr: big(s.sig.px_rd_addr[k]), pixel: big(s.sig.feeder_px[k]),
    next_shift: big(s.st.fd.next_shift[k]), next_row: big(s.st.fd.next_row[k]), next_col: big(s.st.fd.next_col[k]) } as Record<string, bigint>)[n],
  'weight_feeder.v': (n, s) => ({ rd_en: big(s.sig.wt_rd_en), rd_bank: big(s.sig.wt_rd_bank), rd_addr: big(s.sig.wt_rd_addr) } as Record<string, bigint>)[n],
  'pe.v': (n, s, k) => { const p = s.st.pe as unknown as Record<string, ArrayLike<number>>; return p[n] ? big(p[n][k]) : undefined },
  'rescale.v': (n, s, k) => (n === 'valid_out' ? big(s.st.rs.valid_out[k]) : n === 'pixel' ? big(s.st.rs.pixel[k]) : undefined),
  'output_side.v': (n, s) => ({ rd_en: big(s.sig.os_rd_en), rd_bank: big(s.sig.os_rd_bank), rd_addr: big(s.sig.os_rd_addr) } as Record<string, bigint>)[n],
}

describe('schematics drawn from the RTL agree with the simulation', () => {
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
              const want = OUT_EXPECT[def.file]?.(o.label, s, k) ?? leavesOf(def.file, s, k).input(o.label)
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
