// The teaching layer must agree with the model: port pins, link kinds, the tour, the
// handshake badge and the quiz, on every design; plus the base design's term-by-term sums.
import { describe, expect, it } from 'vitest'
import { portNames } from '../src/data/repo'
import { handshakeState } from '../src/graph/overview'
import { Engine } from '../src/sim/engine'
import { convSums } from '../src/sim/jobs'
import { unCmdTag } from '../src/designs/base/tags'
import { termProgress } from '../src/designs/base/OutputPixel'
import { ALL, design, load } from './designs'

for (const { design: ds } of ALL) {
  describe(`${ds.id}: block diagram links`, () => {
    it('every wire end has at least one parsed port name, and it names a wire of the link', () => {
      for (const l of ds.LINKS)
        for (const end of ['from', 'to'] as const) {
          const ports = portNames(ds, l[end][0], l.wires.map((w) => w.name))
          expect(ports.length, `${l.id} at ${l[end][0]}`).toBeGreaterThan(0)
          for (const p of ports) expect(l.wires.some((w) => w.name === p.wire)).toBe(true)
        }
    })

    it('link kinds match their wires', () => {
      for (const l of ds.LINKS) {
        const names = l.wires.map((w) => w.name)
        if (l.kind === 'handshake') expect(names.some((n) => /ready/.test(n)), l.id).toBe(true)
        if (l.kind === 'memory') expect([l.from[0], l.to[0]].some((b) => b.endsWith('_ram')), l.id).toBe(true)
        if (l.kind === 'bus') expect(l.wires.some((w) => w.dir !== -1 && w.width >= 8), l.id).toBe(true)
      }
      expect(ds.LINKS.find((l) => l.id === 'in')!.kind).toBe('handshake')
    })

    it('the output handshake shows "wait" when the host holds out_ready low (p5 has stalls)', () => {
      const e = new Engine(load('p5'), ds)
      const out = ds.LINKS.find((l) => l.id === 'out')!
      const seen = new Set<string>()
      for (let c = 0; c < e.cycles; c++) {
        const s = e.at(c)
        const h = handshakeState(out, s)
        seen.add(h)
        if (h === 'wait') expect(s.sig.out_valid && !s.inp.out_ready).toBeTruthy()
        if (h === 'move') expect(s.sig.out_valid && s.inp.out_ready).toBeTruthy()
      }
      expect([...seen].sort()).toEqual(['idle', 'move', 'wait'])
    })

    it('every block badge and wire value renders on every cycle of p1', () => {
      const e = new Engine(load('p1'), ds)
      for (let c = 0; c < e.cycles; c += 7) {
        const s = e.at(c)
        for (const b of ds.BLOCKS) { b.badge?.(s); b.busy?.(s) }
        for (const l of ds.LINKS) { l.live(s); for (const w of l.wires) w.get(s) }
        ds.phaseStory(s, e.test.jobs[e.jobAtCycle(c)])
        ds.activities(s)
        ds.progress(s, e)
        for (const n of [0, 27, 63]) { ds.hoverPe(n).make(s, e); ds.miniCell(s, n) }
      }
    })
  })

  describe(`${ds.id}: guided tour`, () => {
    for (const t of ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'])
      it(`${t}: every step lands on a real cycle, moving forward through the job`, () => {
        const e = new Engine(load(t), ds)
        const cycles = ds.TOUR.map((s) => s.setup(e).cycle)
        for (const c of cycles) expect(c >= 0 && c < e.cycles).toBe(true)
        for (let i = 1; i < cycles.length; i++) expect(cycles[i], `step ${i + 1}`).toBeGreaterThanOrEqual(cycles[i - 1])
        for (const s of ds.TOUR) { const u = s.setup(e); if (u.code) expect(ds.RTL[u.code], u.code).toBeTruthy() }
      })
  })

  describe(`${ds.id}: check yourself`, () => {
    it('questions come up, with finite answers', () => {
      const e = new Engine(load('p2'), ds)
      let asked = 0
      for (let c = 0; c < e.cycles - 1; c++) {
        const q = ds.question(e.at(c), null)
        if (!q) continue
        asked++
        expect(Number.isFinite(q.answer)).toBe(true)
      }
      expect(asked).toBeGreaterThan(100)
    })
  })
}

describe('base: output pixel, term by term', () => {
  const ds = design('base')
  for (const t of ['p1', 'p2'])
    it(`${t}: the sum of the products done equals acc at every MAC, and the last MAC gives the gold sum`, () => {
      const e = new Engine(load(t), ds)
      const job = e.test.jobs[0]
      const { K, N } = job, wout = N - K + 1
      const gold = convSums(job)
      let checked = 0
      for (let c = 0; c < e.cycles; c++) {
        const s = e.at(c)
        for (let n = 0; n < 64; n++) {
          if (!s.st.pe.mac_q[n]) continue
          const tg = unCmdTag(s.st.pe.tag_q[n])
          const r = tg.r0 + (n >> 3), col = tg.c0 + (n & 7)
          if (r >= wout || col >= wout) continue
          const prog = termProgress(s, n, K)!
          let partial = 0
          for (let k = 0; k < prog.done; k++) {
            const u = Math.floor(k / K), v = k % K
            partial += job.image[(r + u) * N + col + v] * job.kernel[u * K + v]
          }
          if (!s.st.pe.first_q[n]) expect(s.st.pe.acc[n]).toBe(partial)
          if (s.sig.pe_finish[n]) expect(s.sig.pe_acc_next[n]).toBe(gold[r * wout + col])
          checked++
        }
      }
      expect(checked).toBeGreaterThan(1000)
    })

  it('base: every MAC question is what the next clock edge really does', () => {
    const e = new Engine(load('p2'), ds)
    for (let c = 0; c < e.cycles - 1; c++) {
      const q = ds.question(e.at(c), null)
      const m = q && /^PE\((\d), (\d)\)/.exec(q.text)
      if (m) expect(e.at(c + 1).st.pe.acc[+m[1] * 8 + +m[2]]).toBe(q!.answer)
    }
  })

  it('base: the tour finds its events', () => {
    const e = new Engine(load('p6'), ds)
    for (const k of ['tile_start', 'result_out', 'band_ready', 'first_out'] as const) expect(e.firstEvent(k, 0), k).toBeTruthy()
  })
})
