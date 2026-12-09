// The logic views (src/logic/gen/*.json, made by tools/schematics.ts from rtl/*.v) are complete,
// tied to their code, laid out cleanly, and up to date with the RTL.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { functionOf } from '../src/logic/functions'
import { ALL } from './designs'
import { parseModule } from '../src/logic/rtl/parse'
import { toSchematic, type SNode } from '../src/logic/rtl/schematic'

type GNode = SNode & { x: number; y: number; w: number; h: number }
interface Gen { nodes: GNode[]; edges: { from: string; to: string; points: [number, number][] }[] }

const genOf = (id: string, file: string): Gen => JSON.parse(readFileSync(new URL(`../src/logic/gen/${id}/${file.replace('.v', '.json')}`, import.meta.url), 'utf8'))

for (const { design: ds } of ALL.filter((d) => d.design.LOGIC)) {
const { LOGIC, FUNCTIONS } = ds.LOGIC!
const RTL = ds.RTL
describe(`${ds.id}: logic views drawn from the RTL`, () => {
  for (const def of LOGIC) {
    const m = parseModule(def.file, RTL[def.file])
    const g = genOf(ds.id, def.file)
    describe(def.file, () => {
      it(`is up to date with the RTL (run npm run schematics -- ${ds.id} after changing its rtl/)`, () => {
        const s = toSchematic(m)
        expect(g.nodes.map((n) => `${n.id}:${n.kind}:${n.label}`)).toEqual(s.nodes.map((n) => `${n.id}:${n.kind}:${n.label}`))
      })

      it('draws every port, every register and every assign of the code', () => {
        const ins = g.nodes.filter((n) => n.kind === 'in').map((n) => n.label)
        const outs = g.nodes.filter((n) => n.kind === 'out').map((n) => n.label)
        expect(ins.sort()).toEqual(m.ports.filter((p) => p.dir === 'input').map((p) => p.name).sort())
        expect(outs.sort()).toEqual(m.ports.filter((p) => p.dir === 'output').map((p) => p.name).sort())
        // every register written in a clocked block is a register symbol
        const regs = new Set(g.nodes.filter((n) => n.kind === 'reg').map((n) => n.label))
        const written = new Set<string>()
        const walk = (s: unknown): void => {
          const x = s as { k: string; lhs?: { k: string; name?: string; a?: unknown }; body?: unknown; t?: unknown; e?: unknown; items?: { body: unknown }[] }
          if (!x) return
          if (x.k === 'asg') { let l = x.lhs as { k: string; name?: string; a?: unknown }; while (l.k !== 'id') l = l.a as typeof l; written.add(l.name!) }
          if (x.k === 'blk') (x.body as unknown[]).forEach(walk)
          if (x.k === 'if') { walk(x.t); walk(x.e) }
          if (x.k === 'case') x.items!.forEach((it) => walk(it.body))
          if (x.k === 'for') walk(x.body)
        }
        m.always.filter((a) => a.seq).forEach((a) => walk(a.body))
        expect([...written].filter((r) => !regs.has(r))).toEqual([])
        // every assign / wire initialiser gives its name to something drawn
        const names = new Set<string>()
        for (const n of g.nodes) {
          if (n.name) names.add(n.name)
          // a renamed bit range (wire kword = cmd_wi[7:2]) shows as kword[0], kword[5:1]
          for (const p of n.pins) if (p.ref.k === 'node' && p.ref.name) { names.add(p.ref.name); names.add(p.ref.name.replace(/\[.*$/, '')) }
        }
        const missing = m.assigns.map((a) => { let l = a.lhs; while (l.k !== 'id') l = (l as { a: typeof l }).a; return (l as { name: string }).name })
          .filter((n) => !names.has(n))
        expect(missing).toEqual([])
      })

      it('puts every element in a named function group, and every group names real signals', () => {
        const owners = new Set(g.nodes.map((n) => n.owner).filter(Boolean))
        for (const fg of FUNCTIONS[def.file]) for (const sig of fg.signals) expect(owners.has(sig), `${fg.title}: ${sig}`).toBe(true)
        const loose = g.nodes.filter((n) => n.kind !== 'in' && n.kind !== 'out' && functionOf(FUNCTIONS, def.file, n.owner) < 0).map((n) => `${n.owner}:${n.label}`)
        expect(loose).toEqual([])
      })

      it('ties every element to a line of the code', () => {
        const lines = RTL[def.file].split('\n').length
        for (const n of g.nodes) {
          expect(n.line, `${n.id}`).toBeGreaterThan(0)
          expect(n.line).toBeLessThanOrEqual(lines)
          expect(n.text.length, `${n.id} quotes its code`).toBeGreaterThan(0)
          expect(n.about.length, `${n.id} is explained`).toBeGreaterThan(0)
        }
      })

      it('lays out cleanly: no symbols overlap, wires are orthogonal and go around symbols', () => {
        const ns = g.nodes
        for (let i = 0; i < ns.length; i++) for (let j = i + 1; j < ns.length; j++) {
          const a = ns[i], b = ns[j]
          const hit = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
          expect(hit, `${a.id} overlaps ${b.id}`).toBe(false)
        }
        const byId = new Map(ns.map((n) => [n.id, n]))
        for (const e of g.edges) {
          for (let k = 0; k < e.points.length - 1; k++) {
            const [p, q] = [e.points[k], e.points[k + 1]]
            expect(p[0] === q[0] || p[1] === q[1], `${e.from} -> ${e.to}: a slanted segment`).toBe(true)
            for (const n of ns) {
              if (n.id === e.from || n.id === e.to) continue
              const x0 = Math.min(p[0], q[0]), x1 = Math.max(p[0], q[0]), y0 = Math.min(p[1], q[1]), y1 = Math.max(p[1], q[1])
              const through = x0 < n.x + n.w - 1 && x1 > n.x + 1 && y0 < n.y + n.h - 1 && y1 > n.y + 1
              expect(through, `${e.from} -> ${e.to} passes through ${n.id}`).toBe(false)
            }
          }
          expect(byId.has(e.from) && byId.has(e.to)).toBe(true)
        }
      })
    })
  }
})
}
