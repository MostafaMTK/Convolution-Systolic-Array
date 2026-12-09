// =============================================================================
// evaluate.ts - the value on every element of a schematic, for one cycle
// =============================================================================
// The leaves (input ports, registers, SRAM outputs, the feeder's ROW) come from the
// simulation; everything else is computed from the drawn elements themselves, so the
// values shown are the drawing's own. tests/schematic.test.ts checks that every
// register's next value is what the simulation holds one cycle later.
// =============================================================================
import type { Ref, Schematic, SNode } from './schematic.ts'

export type V = bigint | undefined

export interface Leaves {
  input(name: string): V
  reg(name: string): V
  param(name: string): V
  sram(inst: string, port: string): V
}

export interface Values {
  /** an element's output (for an element in a loop frame: at the chosen index) */
  node(id: string): V
  /** the value on a pin's wire */
  ref(r: Ref): V
  /** a register's value after the coming clock edge */
  next(reg: SNode): V
}

const mask = (w: number) => (1n << BigInt(w)) - 1n
const b = (x: boolean) => (x ? 1n : 0n)

export function evaluate(s: Schematic, leaves: Leaves, loopAt: Record<string, number> = {}): Values {
  const byId = new Map(s.nodes.map((n) => [n.id, n]))
  const loops = new Map(s.loops.map((l) => [l.v, l]))
  const memo = new Map<string, V>()
  // where each loop target sits in its vector: x[mul*v +: w]
  const loopPos = new Map<string, { mul: number; w: number }>()
  for (const n of s.nodes) if (n.loop && n.name) {
    const m = /\[(?:(\d+)\s*\*\s*)?(\w+)(?:\s*\+:\s*(\d+))?\]$/.exec(n.name)
    if (m) loopPos.set(n.id, { mul: Number(m[1] ?? 1), w: Number(m[3] ?? 1) })
  }

  type Env = Record<string, number>
  const ref = (r: Ref, env: Env): V => {
    switch (r.k) {
      case 'const': return BigInt(r.value)
      case 'param': return r.name in env ? BigInt(env[r.name]) : leaves.param(r.name)
      case 'hold': return leaves.reg(r.reg)
      case 'node': {
        let v: V
        if (r.port) v = leaves.sram(byId.get(r.id)!.label, r.port)
        else if (r.at === 'all') {
          // a whole vector written in a loop: assemble it element by element
          const n = byId.get(r.id)!
          const l = loops.get(n.loop!)!
          const pos = loopPos.get(r.id) ?? { mul: 1, w: 1 }
          v = 0n
          for (let i = l.from; i <= l.to; i++) {
            const x = node(r.id, { ...env, [l.v]: i })
            if (x === undefined) { v = undefined; break }
            v |= (x & mask(pos.w)) << BigInt(pos.mul * i)
          }
        } else if (r.at !== undefined) {
          const n = byId.get(r.id)!
          v = node(r.id, { ...env, [n.loop!]: r.at })
        } else v = node(r.id, env)
        if (v !== undefined && r.slice) v = (v >> BigInt(r.slice[1])) & mask(r.slice[0] - r.slice[1] + 1)
        return v
      }
    }
  }

  function node(id: string, env: Env): V {
    const n = byId.get(id)!
    const key = n.loop ? `${id}@${env[n.loop] ?? loopAt[n.loop] ?? 0}` : id
    if (memo.has(key)) return memo.get(key)
    const e = n.loop && !(n.loop in env) ? { ...env, [n.loop]: loopAt[n.loop] ?? loops.get(n.loop)!.from } : env
    memo.set(key, undefined) // guards against a loop through an undrawn path
    let v = compute(n, e)
    if (v !== undefined && (n.name || n.kind === 'mux' || n.kind === 'case' || n.kind === 'out')) v &= mask(n.width)
    memo.set(key, v)
    return v
  }

  function compute(n: SNode, env: Env): V {
    const p = (k: number) => ref(n.pins[k].ref, env)
    const all = () => { const xs = n.pins.map((x) => ref(x.ref, env)); return xs.some((x) => x === undefined) ? undefined : (xs as bigint[]) }
    switch (n.kind) {
      case 'in': return leaves.input(n.label)
      case 'reg': return leaves.reg(n.label)
      case 'out': return p(0)
      case 'sram': return undefined
      case 'mux': { const s = p(0); return s === undefined ? undefined : s ? p(1) : p(2) }
      case 'case': {
        const s = p(0)
        if (s === undefined) return undefined
        let def = -1
        for (let i = 0; i < n.cases!.length; i++) {
          const c = n.cases![i]
          if (c === null) { def = i; continue }
          if (c.some((x) => BigInt(x) === s)) return p(i + 1)
        }
        return def >= 0 ? p(def + 1) : undefined
      }
      case 'not': { const a = p(0); return a === undefined ? undefined : n.label === '!' ? b(a === 0n) : ~a & mask(n.width) }
      case 'and': case 'or': case 'xor': {
        const xs = all()
        if (!xs) return undefined
        switch (n.label) {
          case '&&': return b(xs.every((x) => x !== 0n))
          case '||': return b(xs.some((x) => x !== 0n))
          case '&': return xs.reduce((a, x) => a & x)
          case '|': return xs.reduce((a, x) => a | x)
          case '^': return xs.reduce((a, x) => a ^ x)
          case 'r|': return b(xs[0] !== 0n)
          default: return undefined
        }
      }
      case 'cmp': {
        const xs = all()
        if (!xs) return undefined
        const [a, c] = xs
        switch (n.label) {
          case '==': return b(a === c)
          case '!=': return b(a !== c)
          case '<': return b(a < c)
          case '<=': return b(a <= c)
          case '>': return b(a > c)
          case '>=': return b(a >= c)
        }
        return undefined
      }
      case 'op': {
        const xs = all()
        if (!xs) return undefined
        if (xs.length === 1) return n.label === '-' ? -xs[0] : xs[0]
        const [a, c] = xs
        switch (n.label) {
          case '+': return a + c
          case '-': return a - c
          case '*': return a * c
          case '/': return c ? a / c : undefined
          case '%': return c ? a % c : undefined
          case '<<': return a << c
          case '>>': return a >> c
        }
        return undefined
      }
      case 'cat': {
        const xs = all()
        if (!xs) return undefined
        let v = 0n
        xs.forEach((x, i) => { const w = n.widths?.[i] ?? 1; v = (v << BigInt(w)) | (x & mask(w)) })
        return v
      }
      case 'pick': {
        const [a, s] = [p(0), p(1)]
        if (a === undefined || s === undefined) return undefined
        return (a >> (BigInt(n.mul ?? 1) * s)) & mask(n.width)
      }
    }
  }

  return {
    node: (id) => node(id, {}),
    ref: (r) => ref(r, {}),
    next: (reg) => {
      if (reg.resetValue !== undefined && leaves.input('rst_n') === 0n) return BigInt(reg.resetValue)
      if (reg.en !== undefined) {
        const en = ref(reg.pins[reg.en].ref, {})
        if (en === undefined) return undefined
        if (!en) return leaves.reg(reg.label)
      }
      const d = ref(reg.pins[reg.d ?? 0].ref, {})
      return d === undefined ? undefined : d & mask(reg.width)
    },
  }
}
