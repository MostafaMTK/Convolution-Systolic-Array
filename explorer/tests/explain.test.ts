// The teaching layer must agree with the model: port pins, link kinds, the term-by-term sums,
// the tour, the handshake badge and the quiz.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { portNames } from '../src/data/repo'
import { question } from '../src/explain/quiz'
import { TOUR } from '../src/explain/tour'
import { handshakeState, LINKS } from '../src/graph/overview'
import { Engine } from '../src/sim/engine'
import { convSums, parseIn } from '../src/sim/jobs'
import { unCmdTag } from '../src/sim/tags'
import { termProgress } from '../src/views/OutputPixel'

const repo = new URL('../../', import.meta.url).pathname
const load = (t: string) => parseIn(t, readFileSync(`${repo}tests/public/${t}.in`, 'utf8'))

describe('block diagram links', () => {
  it('every wire end has at least one parsed port name, and it names a wire of the link', () => {
    for (const l of LINKS)
      for (const end of ['from', 'to'] as const) {
        const ports = portNames(l[end][0], l.wires.map((w) => w.name))
        expect(ports.length, `${l.id} at ${l[end][0]}`).toBeGreaterThan(0)
        for (const p of ports) expect(l.wires.some((w) => w.name === p.wire)).toBe(true)
      }
  })

  it('link kinds match their wires', () => {
    for (const l of LINKS) {
      const names = l.wires.map((w) => w.name)
      if (l.kind === 'handshake') expect(names.some((n) => /ready/.test(n)), l.id).toBe(true)
      if (l.kind === 'memory') expect([l.from[0], l.to[0]].some((b) => b.endsWith('_ram')), l.id).toBe(true)
      if (l.kind === 'bus') expect(l.wires.some((w) => w.dir !== -1 && w.width >= 8), l.id).toBe(true)
    }
    expect(LINKS.find((l) => l.id === 'in')!.kind).toBe('handshake')
    expect(LINKS.find((l) => l.id === 'tok')!.kind).toBe('bus')
  })

  it('the output handshake shows "wait" when the host holds out_ready low (p5 has stalls)', () => {
    const e = new Engine(load('p5'))
    const out = LINKS.find((l) => l.id === 'out')!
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
})

describe('output pixel, term by term', () => {
  for (const t of ['p1', 'p2'])
    it(`${t}: the sum of the products done equals acc at every MAC, and the last MAC gives the gold sum`, () => {
      const e = new Engine(load(t))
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
})

describe('guided tour', () => {
  for (const t of ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'])
    it(`${t}: every step lands on a real cycle, moving forward through the job`, () => {
      const e = new Engine(load(t))
      for (const k of ['tile_start', 'result_out', 'band_ready', 'first_out'] as const) expect(e.firstEvent(k, 0), k).toBeTruthy()
      const cycles = TOUR.map((s) => s.setup(e).cycle)
      for (const c of cycles) expect(c >= 0 && c < e.cycles).toBe(true)
      for (let i = 1; i < cycles.length; i++) expect(cycles[i], `step ${i + 1}`).toBeGreaterThanOrEqual(cycles[i - 1])
    })
})

describe('check yourself', () => {
  it('every answer is what the next clock edge really does', () => {
    const e = new Engine(load('p2'))
    let asked = 0
    for (let c = 0; c < e.cycles - 1; c++) {
      const q = question(e.at(c), null)
      if (!q) continue
      asked++
      expect(Number.isFinite(q.answer)).toBe(true)
      // MAC questions: compare with the PE's acc one cycle later
      const m = /^PE\((\d), (\d)\)/.exec(q.text)
      if (m) expect(e.at(c + 1).st.pe.acc[+m[1] * 8 + +m[2]]).toBe(q.answer)
    }
    expect(asked).toBeGreaterThan(100)
  })
})
