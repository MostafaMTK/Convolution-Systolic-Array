// The memory view's address maps, traffic list and cases agree with the simulation.
import { describe, expect, it } from 'vitest'
import { findLine, PRESETS } from '../src/data/repo'
import { base as ds } from '../src/designs/base'
import { CASES, caseKey, findCases } from '../src/memory/cases'
import { byteOf, outWordLoc, pixelLoc, traffic, weightLoc } from '../src/memory/layout'
import { Engine } from '../src/sim/engine'
import { makeJob, type Test } from '../src/sim/jobs'
import { S_COMPUTE } from '../src/designs/base/state'

const RTL = ds.RTL

const job = (name: string, N: number, K: number, stall: boolean, seed: number): Test => ({
  name, jobs: [makeJob(N, K, 77, 9, 'random', seed)],
  stallIn: stall ? [30, 4] : [0, 1], stallOut: stall ? [40, 6] : [0, 1], startDelay: 0, seed,
})
const engines = [
  ...PRESETS.filter((t) => /^p[1-6]$/.test(t.name)).map((t) => new Engine(t, ds)),
  new Engine(job('n17-stall', 17, 5, true, 3), ds),
  new Engine(job('n40', 40, 3, false, 4), ds),
]

describe('memory layout and traffic', () => {
  it('every image pixel lands where pixelLoc says (checked when computing starts)', () => {
    for (const e of engines) {
      const j = e.test.jobs[0]
      let c = e.acceptCycle[0]
      while (e.at(c).st.ctrl.state !== S_COMPUTE) c++
      const s = e.at(c)
      for (let R = 0; R < j.N; R++) for (let C = 0; C < j.N; C++) {
        const L = pixelLoc(R, C)
        expect(byteOf(s.st.img[L.bank].mem[L.addr], L.byte), `${e.test.name} pixel (${R}, ${C})`).toBe(j.image[R * j.N + C])
      }
      for (let wi = 0; wi < j.K * j.K; wi++) {
        const L = weightLoc(wi)
        expect(byteOf(s.st.out[L.bank].mem[L.addr], L.byte), `${e.test.name} weight ${wi}`).toBe(j.kernel[wi])
      }
    }
  })

  it('every output word read is the expected output word', () => {
    for (const e of engines) {
      let checked = 0
      for (let c = 0; c < e.cycles; c++) {
        const s = e.at(c)
        if (!s.sig.os_rd_en) continue
        const w = s.st.os.next_word
        const L = outWordLoc(w)
        const ji = e.jobAtCycle(c)
        const want = e.expected[ji][w]
        let got = s.st.out[L.bank].mem[L.addr]
        if (w === e.expected[ji].length - 1 && s.sig.last_word_bytes) got &= (1 << (8 * s.sig.last_word_bytes)) - 1
        expect(got >>> 0, `${e.test.name} word ${w} at cycle ${c}`).toBe(want >>> 0)
        checked++
      }
      expect(checked).toBeGreaterThan(0)
    }
  })

  it('each write in the traffic changes exactly its masked bytes on the next edge', () => {
    for (const e of engines.slice(0, 3)) {
      for (let c = 0; c < e.cycles - 1; c++) {
        const writes = traffic(e.at(c)).filter((a) => a.kind === 'write').map((a) => ({ ...a, before: (a.ram === 'img' ? e.at(c).st.img : e.at(c).st.out)[a.bank].mem[a.addr] }))
        if (!writes.length) continue
        const n = e.at(c + 1)
        for (const a of writes) {
          const after = (a.ram === 'img' ? n.st.img : n.st.out)[a.bank].mem[a.addr]
          for (let b = 0; b < 4; b++) {
            const want = a.mask! & (1 << b) ? byteOf(a.data!, b) : byteOf(a.before, b)
            expect(byteOf(after, b), `${e.test.name} cycle ${c} ${a.who} byte ${b}`).toBe(want)
          }
        }
      }
    }
  })
})

describe('memory cases', () => {
  it('every case points at a line of its RTL file', () => {
    for (const k of CASES) expect(findLine(ds, k.code.file, k.code.find), `${k.unit}:${k.id} "${k.code.find}"`).toBeDefined()
    expect(Object.keys(RTL).length).toBeGreaterThan(0)
  })

  it('every case happens in at least one of the jobs', () => {
    const seen = new Set<string>()
    for (const e of engines) for (const [k, f] of findCases(e)) if (f.count) seen.add(k)
    expect(CASES.map(caseKey).filter((k) => !seen.has(k))).toEqual([])
  })
})
