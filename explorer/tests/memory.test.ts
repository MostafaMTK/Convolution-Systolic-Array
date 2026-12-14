// The memory view's address maps, traffic list and cases agree with the simulation, for
// every design that has a memory view.
import { describe, expect, it } from 'vitest'
import { findLine, PRESETS } from '../src/data/repo'
import { caseKey, findCases } from '../src/memory/cases'
import { byteOf, outWordLoc, pixelLoc, weightLoc } from '../src/memory/layout'
import { macroOf } from '../src/memory/types'
import { Engine } from '../src/sim/engine'
import { makeJob, type Test } from '../src/sim/jobs'
import { ALL } from './designs'

const job = (name: string, N: number, K: number, stall: boolean, seed: number): Test => ({
  name, jobs: [makeJob(N, K, 77, 9, 'random', seed)],
  stallIn: stall ? [30, 4] : [0, 1], stallOut: stall ? [40, 6] : [0, 1], startDelay: 0, seed,
})

for (const { design: ds } of ALL.filter((d) => d.design.MEMORY)) {
  const M = ds.MEMORY!.map
  const engines = [
    ...PRESETS.filter((t) => /^p[1-6]$/.test(t.name)).map((t) => new Engine(t, ds)),
    new Engine(job('n17-stall', 17, 5, true, 3), ds),
    new Engine(job('n40', 40, 3, false, 4), ds),
  ]
  /** output word w (as the output side numbers it) -> [job, word of that job] */
  const wordOf = (e: Engine, c: number, w: number): [number, number] => {
    if (!M.absoluteWords) return [e.jobAtCycle(c), w]
    let base = 0
    for (let j = 0; j < e.expected.length; j++) {
      if (w < base + e.expected[j].length) return [j, w - base]
      base += e.expected[j].length
    }
    return [-1, -1]
  }

  describe(`${ds.id}: memory layout and traffic`, () => {
    it('every image pixel and kernel weight lands where the maps say (checked at the first pixel read)', () => {
      for (const e of engines) {
        const j = e.test.jobs[0]
        // the first cycle a pixel feeder reads: the job's kernel and image are in place
        let c = e.acceptCycle[0]
        while (c < e.cycles - 1 && !Array.from(e.at(c).sig.px_rd_en as ArrayLike<number>).some((x) => x)) c++
        const s = e.at(c)
        let pixels = 0
        for (let R = 0; R < j.N; R++) for (let C = 0; C < j.N; C++) {
          const L = (M.rows?.pixelLoc ?? pixelLoc)(R, C)
          // an image ring holds only some rows: those written completely and not yet overwritten
          if (M.rows && (M.rows.imgRowOf(L.bank, L.addr, s) !== R || !(R < s.st.inp.row || s.st.inp.finished))) continue
          expect(byteOf(macroOf(M, s, 'img', L.bank).mem[L.addr], L.byte), `${e.test.name} pixel (${R}, ${C})`).toBe(j.image[R * j.N + C])
          pixels++
        }
        expect(pixels).toBeGreaterThan(0)
        const kb = M.kernelBase(s, 'compute'), kram = M.rows?.kernelRam ?? 'out'
        for (let wi = 0; wi < j.K * j.K; wi++) {
          const L = M.weightLoc ? M.weightLoc(wi, j.K, kb) : weightLoc(wi, kb)
          expect(byteOf(macroOf(M, s, kram, L.bank).mem[L.addr], L.byte), `${e.test.name} weight ${wi}`).toBe(j.kernel[wi])
        }
      }
    })

    it('every output word read is the expected output word', () => {
      for (const e of engines) {
        let checked = 0
        for (let c = 0; c < e.cycles; c++) {
          const s = e.at(c)
          if (!s.sig.os_rd_en) continue
          if (M.rows) {
            // row slots: the word read holds pixels 4w..4w+3 of output row r
            const addr = s.sig.os_rd_addr, r = M.rows.outRowOf(0, addr, s), ji = e.jobAtCycle(c)
            const jb = e.test.jobs[ji], wo = jb.N - jb.K + 1
            const got = macroOf(M, s, 'out', 0).mem[addr]
            for (let b = 0; b < 4; b++) {
              const at = M.rows.outByteAt ? M.rows.outByteAt(0, addr, b, s) : { r, c: (addr & 15) * 4 + b }
              if (!at) continue
              const col = at.c
              if (col >= wo) continue
              const q = at.r * wo + col
              expect(byteOf(got, b), `${e.test.name} pixel (${r}, ${col}) at cycle ${c}`).toBe(byteOf(e.expected[ji][q >> 2], q & 3))
            }
            checked++
            continue
          }
          const w = s.st.os.next_word
          const L = outWordLoc(w)
          const [ji, wj] = wordOf(e, c, w)
          const want = e.expected[ji][wj]
          let got = s.st.out[L.bank].mem[L.addr]
          const jb = e.test.jobs[ji], wo = jb.N - jb.K + 1, lb = (wo * wo) & 3
          if (wj === e.expected[ji].length - 1 && lb) got &= (1 << (8 * lb)) - 1
          expect(got >>> 0, `${e.test.name} word ${w} at cycle ${c}`).toBe(want >>> 0)
          checked++
        }
        expect(checked).toBeGreaterThan(0)
      }
    })

    it('each write in the traffic changes exactly its masked bytes on the next edge', () => {
      for (const e of engines.slice(0, 3)) {
        for (let c = 0; c < e.cycles - 1; c++) {
          const writes = M.traffic(e.at(c)).filter((a) => a.kind === 'write').map((a) => ({ ...a, before: macroOf(M, e.at(c), a.ram, a.bank).mem[a.addr] }))
          if (!writes.length) continue
          const n = e.at(c + 1)
          for (const a of writes) {
            const after = macroOf(M, n, a.ram, a.bank).mem[a.addr]
            for (let b = 0; b < 4; b++) {
              const want = a.mask! & (1 << b) ? byteOf(a.data!, b) : byteOf(a.before, b)
              expect(byteOf(after, b), `${e.test.name} cycle ${c} ${a.who} byte ${b}`).toBe(want)
            }
          }
        }
      }
    })
  })

  describe(`${ds.id}: memory cases`, () => {
    it('every case points at a line of its RTL file', () => {
      for (const k of M.CASES) expect(findLine(ds, k.code.file, k.code.find), `${k.unit}:${k.id} "${k.code.find}"`).toBeDefined()
    })

    it('every case happens in at least one of the jobs', () => {
      const seen = new Set<string>()
      for (const e of engines) for (const [k, f] of findCases(e, M.CASES)) if (f.count) seen.add(k)
      expect(M.CASES.map(caseKey).filter((k) => !seen.has(k))).toEqual([])
    })
  })
}
