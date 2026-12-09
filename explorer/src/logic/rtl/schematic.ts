// =============================================================================
// schematic.ts - one module's code, turned into a logic schematic, statement by statement
// =============================================================================
// Each piece of code becomes one element with the same name and order:
//   input / output port            -> port flag
//   reg assigned in a clocked block -> register (D, EN, clock, reset value)
//   if (c) ... else ...             -> 2:1 multiplexer selected by c
//   case (s) ...                    -> case multiplexer, one input per case label
//   c ? a : b                       -> 2:1 multiplexer
//   + - * << >>                     -> arithmetic unit
//   == != < <= > >=                 -> comparator
//   && || & | ^ !  ~                -> AND / OR / XOR gates, inverter
//   {a, b}                          -> concatenation
//   x[i], x[hi:lo] (constant)       -> a bit range on the wire (no element)
//   x[8*i +: 8] (variable)          -> part select
//   a module instance (SRAM)        -> a box with all its pins
// A register that keeps its value unless a condition holds ("if (c) q <= d") gets an EN
// pin; a mux input that keeps the register's value is marked "keep q" instead of a wire.
// The outer loop of an always block (for b / for j) is drawn once, in a frame, with the
// loop index as a parameter; a loop nested inside it is drawn out, iteration by iteration.
// =============================================================================
import { constEval, textOf, type Expr, type Module, type Stmt } from './parse.ts'

export type Ref =
  | { k: 'node'; id: string; port?: string; slice?: [number, number]; name?: string; at?: number | 'all' }
  | { k: 'const'; value: string; text: string; w?: number }
  | { k: 'param'; name: string }
  | { k: 'hold'; reg: string }

export type Kind = 'in' | 'out' | 'reg' | 'op' | 'cmp' | 'and' | 'or' | 'xor' | 'not' | 'mux' | 'case' | 'cat' | 'pick' | 'sram'

export interface SPin { label: string; ref: Ref }

export interface SNode {
  id: string
  kind: Kind
  /** the symbol's text: '+', '==', '&&', the register or port name */
  label: string
  /** the signal this element produces, when it has a name in the code */
  name?: string
  width: number
  pins: SPin[]
  /** registers: which pins are D and EN, and the reset value */
  d?: number
  en?: number
  reset?: string
  resetValue?: string
  /** case mux: the select is pin 0, then one pin per item; part select: shift = mul * index */
  mul?: number
  /** sram: output pin names */
  outs?: string[]
  /** case mux: the value of each item's labels (null = default) */
  cases?: (string[] | null)[]
  /** concatenation: the width of each input, top first */
  widths?: number[]
  line: number
  text: string
  about: string
  /** the statement it belongs to: 'a<line>' for an assign, 'p<line>' for an always block */
  group: string
  /** the named signal of the code this element helps build (a wire, a register, an instance) */
  owner?: string
  /** inside the frame of a loop drawn once: the loop index */
  loop?: string
}

export interface Loop { v: string; from: number; to: number; line: number; group: string }
/** A target written in a loop drawn once: x[mul*v +: w]. */
export interface LoopTarget { base: string; v: string; mul: number; w: number; node: Ref }

export interface Schematic {
  module: string
  file: string
  nodes: SNode[]
  loops: Loop[]
  /** module parameters the view must supply (ROW of a pixel feeder) */
  params: string[]
  groups: { id: string; line: number; endLine: number; text: string }[]
}

// ---------------------------------------------------------------------------- symbolic trees
type Scope = Record<string, Ref>      // loop variables: concrete (const) or drawn once (param)
type Tree =
  | { t: 'e'; e: Expr; scope: Scope }
  | { t: 'mux'; c: Expr; scope: Scope; a: Tree; b: Tree; line: number; text: string }
  | { t: 'case'; sel: Expr; scope: Scope; items: { labels: Expr[] | null; v: Tree }[]; line: number; text: string }
  | { t: 'hold'; reg: string }
  | { t: 'undef' }

interface Target { key: string; base: string; lhs: Expr; width: number; loop?: { v: string; mul: number; w: number } }

const same = (a: Tree, b: Tree): boolean => {
  if (a === b) return true
  if (a.t !== b.t) return false
  if (a.t === 'hold' && b.t === 'hold') return a.reg === b.reg
  if (a.t === 'e' && b.t === 'e') return a.e === b.e && JSON.stringify(a.scope) === JSON.stringify(b.scope)
  if (a.t === 'mux' && b.t === 'mux') return a.c === b.c && same(a.a, b.a) && same(a.b, b.b)
  if (a.t === 'undef' && b.t === 'undef') return true
  return false
}

const OP_ABOUT: Record<string, string> = {
  '+': 'Adds its inputs.', '-': 'Subtracts the lower input from the upper one.', '*': 'Multiplies its inputs.',
  '<<': 'Shifts the upper input left by the lower input (multiplies by a power of 2).',
  '>>': 'Shifts the upper input right by the lower input (divides by a power of 2, rounding down).',
  '==': 'Comparator: 1 when the two inputs are equal.', '!=': 'Comparator: 1 when the two inputs differ.',
  '<': 'Comparator: 1 when the upper input is less than the lower one.', '<=': 'Comparator: 1 when the upper input is at most the lower one.',
  '>': 'Comparator: 1 when the upper input is greater than the lower one.', '>=': 'Comparator: 1 when the upper input is at least the lower one.',
  '&&': 'AND gate: 1 when every input is 1 (non-zero).', '||': 'OR gate: 1 when any input is 1 (non-zero).',
  '&': 'Bitwise AND of its inputs.', '|': 'Bitwise OR of its inputs.', '^': 'Bitwise XOR of its inputs.',
  '!': 'Inverter: 1 when its input is 0.', '~': 'Inverts every bit of its input.',
  'r&': 'AND of all the bits of its input.', 'r|': 'OR of all the bits of its input: 1 when any bit is 1.',
}

// ---------------------------------------------------------------------------- the translator
export function toSchematic(m: Module): Schematic {
  const nodes: SNode[] = []
  const byId = new Map<string, SNode>()
  let nid = 0
  let group = ''
  let owner: string | undefined
  let inLoop: string | undefined
  const loops: Loop[] = []
  const groups: Schematic['groups'] = []
  const params = Object.keys(m.params).filter((p) => p === 'ROW')

  const width = (name: string) => m.ports.find((p) => p.name === name)?.width ?? m.decls[name]?.width ?? 1
  const comment = (line: number) => m.comments[line] ? ` (${m.comments[line]})` : ''
  const add = (n: Omit<SNode, 'id' | 'group'> & { id?: string }): SNode => {
    const node: SNode = { ...n, id: n.id ?? `n${nid++}`, group, ...(owner ? { owner } : {}), ...(inLoop ? { loop: inLoop } : {}) }
    nodes.push(node)
    byId.set(node.id, node)
    return node
  }
  const nodeRef = (n: SNode, name?: string): Ref => ({ k: 'node', id: n.id, ...(name ? { name } : {}) })

  // ---- ports, registers and instance outputs: the named producers
  const producers = new Map<string, Ref>()
  for (const p of m.ports) if (p.dir === 'input') {
    const n = add({ id: `in:${p.name}`, kind: 'in', label: p.name, name: p.name, width: p.width, pins: [], line: p.line,
      text: `input ${p.width > 1 ? `[${p.width - 1}:0] ` : ''}${p.name}`, about: `Input port of ${m.name}.${comment(p.line)}` })
    producers.set(p.name, nodeRef(n, p.name))
  }

  // collect the targets of every always block (symbolic execution happens later)
  const seqTargets = new Map<string, { a: (typeof m.always)[number] }>()
  for (const a of m.always) if (a.seq) collectTargets(a.body, (lhs) => seqTargets.set(lhsBase(lhs), { a }))

  const regNodes = new Map<string, SNode>()
  for (const name of seqTargets.keys()) {
    const decl = m.decls[name] ?? m.ports.find((p) => p.name === name)
    const n = add({ id: `reg:${name}`, kind: 'reg', label: name, name, width: width(name), pins: [], line: decl?.line ?? 0,
      text: `reg ${name}`, about: '' })
    regNodes.set(name, n)
    producers.set(name, nodeRef(n, name))
  }

  // instances (the SRAM macros): their outputs drive nets
  const instNodes: { inst: (typeof m.instances)[number]; node: SNode }[] = []
  for (const inst of m.instances) {
    const outs = ['dout0', 'dout1']
    const node = add({ id: `inst:${inst.name}`, kind: 'sram', label: inst.name, name: inst.name, width: 32, pins: [], outs,
      line: inst.line, text: `${inst.module} ${inst.name}`,
      about: `The SRAM macro ${inst.module}: port 0 reads or writes (csb0 = 0 selects it, web0 = 0 writes the bytes set in wmask0), port 1 only reads. Read data appears on dout the cycle after the address.` })
    instNodes.push({ inst, node })
    for (const o of outs) {
      const e = inst.conns[o]
      if (e?.k === 'id') producers.set(e.name, { k: 'node', id: node.id, port: o, name: e.name })
    }
  }

  // assigns and wire initialisers, and combinational always targets, are built on demand
  const assignOf = new Map<string, (typeof m.assigns)[number]>()
  for (const a of m.assigns) assignOf.set(lhsBase(a.lhs), a)
  const combOf = new Map<string, (typeof m.always)[number]>()
  for (const a of m.always) if (!a.seq) collectTargets(a.body, (lhs) => combOf.set(lhsBase(lhs), a))
  const loopTargets = new Map<string, LoopTarget>()
  const combDone = new Set<(typeof m.always)[number]>()
  const building = new Set<string>()

  function lhsBase(e: Expr): string {
    return e.k === 'id' ? e.name : e.k === 'idx' || e.k === 'slice' || e.k === 'pslice' ? lhsBase(e.a) : '?'
  }
  function collectTargets(s: Stmt, f: (lhs: Expr) => void) {
    if (s.k === 'asg') {
      if (s.lhs.k === 'cat') s.lhs.parts.forEach(f)
      else f(s.lhs)
    } else if (s.k === 'blk') s.body.forEach((x) => collectTargets(x, f))
    else if (s.k === 'if') { collectTargets(s.t, f); if (s.e) collectTargets(s.e, f) }
    else if (s.k === 'case') s.items.forEach((it) => collectTargets(it.body, f))
    else if (s.k === 'for') collectTargets(s.body, f)
  }

  const owned = <T,>(name: string, f: () => T): T => {
    const so = owner
    owner = name
    try { return f() } finally { owner = so }
  }
  const inGroup = <T,>(g: string, loop: string | undefined, f: () => T): T => {
    const [sg, sl] = [group, inLoop]
    group = g; inLoop = loop
    try { return f() } finally { group = sg; inLoop = sl }
  }

  /** The signal called `name`, built if needed. */
  function producer(name: string): Ref {
    const p = producers.get(name)
    if (p) return p
    if (building.has(name)) throw new Error(`${m.file}: combinational loop through ${name}`)
    building.add(name)
    try {
      const a = assignOf.get(name)
      if (a) {
        const ref = owned(name, () => inGroup(`a${a.line}`, undefined, () => build(a.rhs, {})))
        return name_(name, ref)
      }
      const c = combOf.get(name)
      if (c) {
        runComb(c)
        const r = producers.get(name)
        if (r) return r
      }
    } finally { building.delete(name) }
    throw new Error(`${m.file}: no driver for ${name}`)
  }

  /** Gives a built signal its name (the wire's name in the code). */
  function name_(name: string, ref: Ref): Ref {
    let r: Ref = ref
    if (ref.k === 'node' && !ref.slice && !ref.port && ref.at === undefined) {
      const n = byId.get(ref.id)!
      if (!n.name && n.kind !== 'in' && n.kind !== 'reg') { n.name = name; n.width = width(name); r = { ...ref, name } }
      else r = { ...ref, name }
    } else if (ref.k === 'node') r = { ...ref, name }
    producers.set(name, r)
    return r
  }

  // ---- expressions
  const memo = new Map<Expr, Map<string, Ref>>()
  function build(e: Expr, scope: Scope): Ref {
    const key = JSON.stringify(scope)
    const per = memo.get(e) ?? new Map<string, Ref>()
    memo.set(e, per)
    const hit = per.get(key)
    if (hit) return hit
    const r = build1(e, scope)
    per.set(key, r)
    return r
  }
  const cval = (e: Expr, scope: Scope): bigint | null => {
    const ps: Record<string, bigint> = { ...m.params }
    for (const [v, r] of Object.entries(scope)) if (r.k === 'const') ps[v] = BigInt(r.value)
    delete ps.ROW
    try { return constEval(e, ps) } catch { return null }
  }
  const text = (e: { start: number; end: number }) => textOf(m, e)

  function build1(e: Expr, scope: Scope): Ref {
    switch (e.k) {
      case 'num': return { k: 'const', value: e.value.toString(), text: e.text, ...(e.width ? { w: e.width } : {}) }
      case 'id': {
        if (e.name in scope) return scope[e.name]
        if (e.name === 'ROW') return { k: 'param', name: 'ROW' }
        if (e.name in m.params) return { k: 'const', value: m.params[e.name].toString(), text: e.name }
        const lt = loopTargets.get(e.name)
        if (lt || combLoopBase(e.name)) return { ...(loopTargets.get(e.name)!.node as Extract<Ref, { k: 'node' }>), at: 'all', name: e.name }
        return producer(e.name)
      }
      case 'idx': case 'slice': case 'pslice': {
        const lo = e.k === 'idx' ? cval(e.i, scope) : e.k === 'slice' ? cval(e.lo, scope) : cval(e.base, scope)
        const w = e.k === 'idx' ? 1 : e.k === 'slice' ? (() => { const h = cval(e.hi, scope); return h === null || lo === null ? null : Number(h - lo) + 1 })() : Number(cval(e.w, scope))
        // a loop target addressed by a constant: the frame's element for that index
        if (e.a.k === 'id' && lo !== null && w !== null && (loopTargets.has(e.a.name) || combLoopBase(e.a.name))) {
          const lt = loopTargets.get(e.a.name)!
          if (w === lt.w && Number(lo) % lt.mul === 0) return { ...(lt.node as Extract<Ref, { k: 'node' }>), at: Number(lo) / lt.mul, name: text(e) }
        }
        if (lo !== null && w !== null) {
          const base = build(e.a, scope)
          // name the bits by their numbers (rd_en[2], not rd_en[f], inside an unrolled loop)
          const label = /^\w+$/.test(text(e.a)) && Object.keys(scope).some((v) => new RegExp(`\\b${v}\\b`).test(text(e)))
            ? `${text(e.a)}[${w === 1 ? lo : `${Number(lo) + w - 1}:${lo}`}]` : text(e)
          return sliceRef(base, Number(lo), w, label)
        }
        // a variable part select: word[8*lane +: 8]
        let idxE: Expr = e.k === 'idx' ? e.i : e.k === 'pslice' ? e.base : e.lo
        let mul = 1
        if (idxE.k === 'bin' && idxE.op === '*') {
          const ca = cval(idxE.a, scope), cb = cval(idxE.b, scope)
          if (ca !== null) { mul = Number(ca); idxE = idxE.b } else if (cb !== null) { mul = Number(cb); idxE = idxE.a }
        }
        const n = add({ kind: 'pick', label: `[${text(e.k === 'pslice' ? e.base : e.k === 'idx' ? e.i : e.lo)}${e.k === 'pslice' ? ` +: ${text(e.w)}` : ''}]`,
          width: w ?? 1, mul, pins: [{ label: 'in', ref: build(e.a, scope) }, { label: 'sel', ref: build(idxE, scope) }],
          line: e.line, text: text(e), about: `Part select: takes ${w ?? 1} bit${(w ?? 1) > 1 ? 's' : ''} of ${text(e.a)}, starting at bit ${mul > 1 ? `${mul} × ` : ''}${text(idxE)}.${comment(e.line)}` })
        return nodeRef(n)
      }
      case 'un': {
        const kind: Kind = e.op === '!' || e.op === '~' ? 'not' : e.op === '&' ? 'and' : e.op === '|' ? 'or' : e.op === '^' ? 'xor' : 'op'
        const label = e.op === '&' || e.op === '|' ? `r${e.op}` : e.op
        const n = add({ kind, label, width: kind === 'not' && e.op === '~' ? widthOf(build(e.a, scope)) : 1, pins: [{ label: '', ref: build(e.a, scope) }],
          line: e.line, text: text(e), about: `${OP_ABOUT[label] ?? `Unary ${e.op}.`}${comment(e.line)}` })
        return nodeRef(n)
      }
      case 'bin': {
        if (['&&', '||', '&', '|', '^'].includes(e.op)) {
          // a chain of the same gate is one gate with more inputs: a && b && c
          const parts: Expr[] = []
          const flat = (x: Expr) => { if (x.k === 'bin' && x.op === e.op && x.end <= e.end) { flat(x.a); flat(x.b) } else parts.push(x) }
          flat(e)
          const kind: Kind = e.op === '&&' || e.op === '&' ? 'and' : e.op === '^' ? 'xor' : 'or'
          const pins = parts.map((p) => ({ label: '', ref: build(p, scope) }))
          const n = add({ kind, label: e.op, width: e.op.length === 2 ? 1 : Math.max(...pins.map((p) => widthOf(p.ref))), pins,
            line: e.line, text: text(e), about: `${OP_ABOUT[e.op]}${comment(e.line)}` })
          return nodeRef(n)
        }
        const cmp = ['==', '!=', '<', '<=', '>', '>='].includes(e.op)
        const a = build(e.a, scope), b = build(e.b, scope)
        const wa = widthOf(a), wb = widthOf(b)
        const w = cmp ? 1 : e.op === '*' ? wa + wb : e.op === '<<' || e.op === '>>' ? wa : Math.max(wa, wb)
        const n = add({ kind: cmp ? 'cmp' : 'op', label: e.op, width: w, pins: [{ label: '', ref: a }, { label: '', ref: b }],
          line: e.line, text: text(e), about: `${OP_ABOUT[e.op] ?? `Operator ${e.op}.`}${comment(e.line)}` })
        return nodeRef(n)
      }
      case 'tern': {
        const pins = [{ label: 'S', ref: build(e.c, scope) }, { label: '1', ref: build(e.a, scope) }, { label: '0', ref: build(e.b, scope) }]
        const n = add({ kind: 'mux', label: '?:', width: Math.max(widthOf(pins[1].ref), widthOf(pins[2].ref)), pins,
          line: e.line, text: text(e), about: `Multiplexer for "${text(e.c)} ? … : …": passes input 1 while ${text(e.c)} is true, else input 0.${comment(e.line)}` })
        return nodeRef(n)
      }
      case 'cat': {
        const pins = e.parts.map((p) => ({ label: '', ref: build(p, scope) }))
        const n = add({ kind: 'cat', label: '{ }', width: pins.reduce((s, p) => s + widthOf(p.ref), 0), pins, widths: pins.map((p) => widthOf(p.ref)),
          line: e.line, text: text(e), about: `Concatenation: joins its inputs into one bus, the top input becoming the most significant bits.${comment(e.line)}` })
        return nodeRef(n)
      }
      case 'rep': {
        const n = add({ kind: 'cat', label: `{${text(e.n)}{ }}`, width: 1, pins: [{ label: '', ref: build(e.e, scope) }],
          line: e.line, text: text(e), about: 'Replication: repeats its input.' })
        return nodeRef(n)
      }
    }
  }

  function sliceRef(base: Ref, lo: number, w: number, label: string): Ref {
    if (base.k === 'const') {
      const v = (BigInt(base.value) >> BigInt(lo)) & ((1n << BigInt(w)) - 1n)
      return { k: 'const', value: v.toString(), text: label, w }
    }
    if (base.k !== 'node') return base
    const off = base.slice ? base.slice[1] : 0
    return { ...base, slice: [off + lo + w - 1, off + lo], name: label }
  }

  function widthOf(r: Ref): number {
    if (r.k === 'node') {
      if (r.slice) return r.slice[0] - r.slice[1] + 1
      if (r.at !== undefined && r.at !== 'all') return loopTargetOfNode(r.id)?.w ?? 1
      if (r.at === 'all' && r.name) return width(r.name)
      if (r.port) return 32
      return byId.get(r.id)?.width ?? 1
    }
    if (r.k === 'const') return r.w ?? Math.max(1, BigInt(r.value).toString(2).length)
    if (r.k === 'hold') return width(r.reg)
    return 8
  }
  const loopTargetOfNode = (id: string) => [...loopTargets.values()].find((t) => t.node.k === 'node' && t.node.id === id)

  /** Is `name` written by a combinational loop (and so not built yet)? Builds it if so. */
  function combLoopBase(name: string): boolean {
    if (loopTargets.has(name)) return true
    const c = combOf.get(name)
    if (!c || !hasLoop(c.body)) return false
    runComb(c)
    return loopTargets.has(name)
  }
  const hasLoop = (s: Stmt): boolean => s.k === 'for' || (s.k === 'blk' && s.body.some(hasLoop))

  // ---- statements -> symbolic trees
  type Env = Map<string, Tree>
  function exec(s: Stmt, env: Env, scope: Scope, seq: boolean, targets: Map<string, Target>, depth: number): Env {
    switch (s.k) {
      case 'nop': return env
      case 'blk': { let e = env; for (const x of s.body) e = exec(x, e, scope, seq, targets, depth); return e }
      case 'asg': {
        const t = target(s.lhs, scope)
        targets.set(t.key, t)
        const out = new Map(env)
        out.set(t.key, { t: 'e', e: s.rhs, scope })
        return out
      }
      case 'if': {
        const a = exec(s.t, new Map(env), scope, seq, targets, depth)
        const b = s.e ? exec(s.e, new Map(env), scope, seq, targets, depth) : env
        const out = new Map(env)
        for (const k of new Set([...a.keys(), ...b.keys()])) {
          const ta = a.get(k) ?? base(k, env, seq, targets), tb = b.get(k) ?? base(k, env, seq, targets)
          out.set(k, same(ta, tb) ? ta : { t: 'mux', c: s.c, scope, a: ta, b: tb, line: s.line, text: `if (${text(s.c)})` })
        }
        return out
      }
      case 'case': {
        const envs = s.items.map((it) => exec(it.body, new Map(env), scope, seq, targets, depth))
        const hasDefault = s.items.some((it) => it.labels === null)
        const out = new Map(env)
        const keys = new Set(envs.flatMap((e) => [...e.keys()]))
        for (const k of keys) {
          const items = s.items.map((it, i) => ({ labels: it.labels, v: envs[i].get(k) ?? base(k, env, seq, targets) }))
          if (!hasDefault) items.push({ labels: null, v: base(k, env, seq, targets) })
          out.set(k, items.every((it) => same(it.v, items[0].v)) ? items[0].v
            : { t: 'case', sel: s.sel, scope, items, line: s.line, text: `case (${text(s.sel)})` })
        }
        return out
      }
      case 'for': {
        const from = Number(cval(s.from, scope))
        const to = s.cond.k === 'bin' && s.cond.op === '<' ? Number(cval(s.cond.b, scope)) : from
        if (depth === 0) {
          // the outer loop: drawn once, its index a parameter of the view
          loops.push({ v: s.v, from, to: to - 1, line: s.line, group })
          return exec(s.body, env, { ...scope, [s.v]: { k: 'param', name: s.v } }, seq, targets, depth + 1)
        }
        let e = env
        for (let i = from; i < to; i++) e = exec(s.body, e, { ...scope, [s.v]: { k: 'const', value: String(i), text: String(i) } }, seq, targets, depth + 1)
        return e
      }
    }
  }
  function base(k: string, env: Env, seq: boolean, targets: Map<string, Target>): Tree {
    const t = env.get(k)
    if (t) return t
    return seq ? { t: 'hold', reg: targets.get(k)?.base ?? k } : { t: 'undef' }
  }
  function target(lhs: Expr, scope: Scope): Target {
    const b = lhsBase(lhs)
    if (lhs.k === 'id') return { key: b, base: b, lhs, width: width(b) }
    // x[v] or x[mul*v +: w] with v the loop index drawn once
    const idx = lhs.k === 'idx' ? lhs.i : lhs.k === 'pslice' ? lhs.base : null
    if (idx) {
      let mul = 1, v: string | null = null
      if (idx.k === 'id' && scope[idx.name]?.k === 'param') v = idx.name
      if (idx.k === 'bin' && idx.op === '*') {
        if (idx.b.k === 'id' && scope[idx.b.name]?.k === 'param') { v = idx.b.name; mul = Number(cval(idx.a, scope)) }
        if (idx.a.k === 'id' && scope[idx.a.name]?.k === 'param') { v = idx.a.name; mul = Number(cval(idx.b, scope)) }
      }
      const w = lhs.k === 'pslice' ? Number(cval(lhs.w, scope)) : 1
      if (v) return { key: text(lhs), base: b, lhs, width: w, loop: { v, mul, w } }
    }
    return { key: text(lhs), base: b, lhs, width: 1 }
  }

  // ---- trees -> elements
  function mat(t: Tree, reg?: string): Ref {
    switch (t.t) {
      case 'e': return build(t.e, t.scope)
      case 'hold': return { k: 'hold', reg: t.reg }
      case 'undef': return { k: 'const', value: '0', text: "'x" }
      case 'mux': {
        const pins = [{ label: 'S', ref: build(t.c, t.scope) }, { label: '1', ref: mat(t.a, reg) }, { label: '0', ref: mat(t.b, reg) }]
        const n = add({ kind: 'mux', label: 'mux', width: reg ? width(reg) : Math.max(widthOf(pins[1].ref), widthOf(pins[2].ref)), pins,
          line: t.line, text: t.text, about: `Multiplexer for "${t.text}": passes input 1 while ${text(t.c)} is true, else input 0${reg ? ` (into ${reg})` : ''}.${comment(t.line)}` })
        return nodeRef(n)
      }
      case 'case': {
        const pins = [{ label: 'S', ref: build(t.sel, t.scope) },
          ...t.items.map((it) => ({ label: it.labels ? it.labels.map(text).join(', ') : 'default', ref: mat(it.v, reg) }))]
        const cases = t.items.map((it) => (it.labels ? it.labels.map((l) => String(cval(l, t.scope))) : null))
        const n = add({ kind: 'case', label: 'case', width: reg ? width(reg) : 1, pins, cases,
          line: t.line, text: t.text, about: `Case multiplexer for "${t.text}": passes the input whose label equals ${text(t.sel)}.${comment(t.line)}` })
        return nodeRef(n)
      }
    }
  }

  // ---- combinational always blocks
  function runComb(a: (typeof m.always)[number]) {
    if (combDone.has(a)) return
    combDone.add(a)
    inGroup(`p${a.line}`, undefined, () => {
      const targets = new Map<string, Target>()
      const env = exec(a.body, new Map(), {}, false, targets, 0)
      for (const [k, tree] of env) {
        const t = targets.get(k)!
        const loopV = t.loop?.v
        const ref = owned(t.base, () => inGroup(`p${a.line}`, loopV, () => mat(tree, t.loop ? undefined : t.base)))
        if (t.loop) {
          // one element for x[i] in the frame; it gets its own name
          const named = (ref.k === 'node' ? ref : nodeRef(add({ kind: 'cat', label: '=', width: t.loop.w, widths: [t.loop.w], pins: [{ label: '', ref }], line: t.lhs.line, text: text(t.lhs), about: 'Constant.', loop: loopV }))) as Extract<Ref, { k: 'node' }>
          const nn = byId.get(named.id)!
          if (!nn.name) nn.name = k
          loopTargets.set(t.base, { base: t.base, v: t.loop.v, mul: t.loop.mul, w: t.loop.w, node: { ...named, name: k } })
        } else {
          name_(t.base, ref)
        }
      }
    })
  }

  // ---- clocked always blocks: one register per target
  for (const a of m.always) if (a.seq) {
    inGroup(`p${a.line}`, undefined, () => {
      let body = a.body
      const resets: Record<string, string> = {}
      const resetVals: Record<string, string> = {}
      // if (!rst_n) <reset values> else <body>
      const unwrap = (s: Stmt): Stmt => (s.k === 'blk' && s.body.length === 1 ? unwrap(s.body[0]) : s)
      const top = unwrap(body)
      if (a.async && top.k === 'if' && top.c.k === 'un' && top.c.op === '!' && top.c.a.k === 'id') {
        const rt = new Map<string, Target>()
        for (const [k, t] of exec(top.t, new Map(), {}, true, rt, 0)) if (t.t === 'e') { resets[k] = text(t.e); resetVals[k] = String(cval(t.e, {}) ?? 0n) }
        body = top.e ?? { k: 'nop', start: 0, end: 0, line: 0 }
      }
      const targets = new Map<string, Target>()
      const env = exec(body, new Map(), {}, true, targets, 0)
      for (const name of new Set([...env.keys(), ...Object.keys(resets)])) {
        const reg = regNodes.get(name)
        if (!reg) continue
        let tree = env.get(name) ?? { t: 'hold', reg: name } as Tree
        const pins: SPin[] = []
        reg.owner = name
        owned(name, () => {
          // if (c) q <= d  -> EN = c, D = d
          if (tree.t === 'mux' && tree.b.t === 'hold' && tree.b.reg === name) {
            const en = build(tree.c, tree.scope)
            tree = tree.a
            pins.push({ label: 'D', ref: mat(tree, name) }, { label: 'EN', ref: en })
            reg.en = 1
          } else pins.push({ label: 'D', ref: mat(tree, name) })
        })
        reg.pins = pins
        reg.d = 0
        reg.group = `p${a.line}`
        if (name in resets) { reg.reset = resets[name]; reg.resetValue = resetVals[name] }
        const decl = m.decls[name] ?? m.ports.find((p) => p.name === name)
        reg.line = decl?.line ?? a.line
        reg.text = `${m.ports.some((p) => p.name === name) ? 'output reg' : 'reg'} ${width(name) > 1 ? `[${width(name) - 1}:0] ` : ''}${name}`
        reg.about = `Register ${name}: ${reg.en !== undefined ? 'when EN is 1, ' : ''}takes the value on D at each rising clock edge${reg.reset ? `; ${reg.reset} while rst_n is 0 (asynchronous reset)` : ''}.${comment(reg.line)}`
      }
    })
    groups.push({ id: `p${a.line}`, line: a.line, endLine: a.endLine, text: /always\s*@\s*(\([^)]*\)|\*)/.exec(textOf(m, a))?.[0] ?? 'always' })
  }
  for (const a of m.always) if (!a.seq) groups.push({ id: `p${a.line}`, line: a.line, endLine: a.endLine, text: 'always @*' })

  // ---- instance inputs
  for (const { inst, node } of instNodes) {
    node.group = `i${inst.line}`
    node.owner = inst.name
    owned(inst.name, () => inGroup(`i${inst.line}`, undefined, () => {
      node.pins = Object.entries(inst.conns).filter(([p]) => !p.startsWith('clk') && !node.outs!.includes(p))
        .map(([p, e]) => ({ label: p, ref: build(e, {}) }))
    }))
    groups.push({ id: `i${inst.line}`, line: inst.line, endLine: inst.line, text: `${inst.module} ${inst.name}` })
  }

  // ---- outputs: one port each
  for (const p of m.ports) if (p.dir === 'output') {
    // an output written bit by bit in a combinational loop (busy[b] = ...) is the loop's element, all bits
    const ref: Ref = combLoopBase(p.name)
      ? { ...(loopTargets.get(p.name)!.node as Extract<Ref, { k: 'node' }>), at: 'all', name: p.name }
      : producer(p.name)
    add({ id: `out:${p.name}`, kind: 'out', label: p.name, name: p.name, width: p.width, pins: [{ label: '', ref }], line: p.line,
      text: `output ${p.width > 1 ? `[${p.width - 1}:0] ` : ''}${p.name}`, about: `Output port of ${m.name}.${comment(p.line)}` })
  }
  // every assign and wire is drawn, even one no output uses
  for (const a of m.assigns) producer(lhsBase(a.lhs))
  for (const a of m.always) if (!a.seq) runComb(a)
  for (const a of m.assigns) groups.push({ id: `a${a.line}`, line: a.line, endLine: a.line, text: textOf(m, a) })

  return { module: m.name, file: m.file, nodes, loops, params, groups }
}
