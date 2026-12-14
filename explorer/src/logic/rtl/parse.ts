// =============================================================================
// parse.ts - a reader for the plain Verilog the RTL is written in
// =============================================================================
// Enough of Verilog-2001 for rtl/*.v: module headers with ANSI ports and a parameter,
// reg / wire / localparam / integer declarations, assign, always blocks with if / case /
// for, blocking and nonblocking assignments, module instances, and functions (inlined at
// each call as the conditional expression their body computes). Expressions keep their
// source position, so a drawn element can quote the exact code it came from.
// =============================================================================

export interface Pos { start: number; end: number; line: number }

export type Expr = Pos & (
  | { k: 'id'; name: string }
  | { k: 'num'; value: bigint; width: number | null; text: string }
  | { k: 'un'; op: string; a: Expr }
  | { k: 'bin'; op: string; a: Expr; b: Expr }
  | { k: 'tern'; c: Expr; a: Expr; b: Expr }
  | { k: 'cat'; parts: Expr[] }
  | { k: 'rep'; n: Expr; e: Expr }
  | { k: 'idx'; a: Expr; i: Expr }
  | { k: 'slice'; a: Expr; hi: Expr; lo: Expr }
  | { k: 'pslice'; a: Expr; base: Expr; w: Expr }
)

export type Stmt = Pos & (
  | { k: 'blk'; body: Stmt[] }
  | { k: 'if'; c: Expr; t: Stmt; e: Stmt | null }
  | { k: 'case'; sel: Expr; items: { labels: Expr[] | null; body: Stmt }[] }
  | { k: 'asg'; nb: boolean; lhs: Expr; rhs: Expr }
  | { k: 'for'; v: string; from: Expr; cond: Expr; step: Expr; body: Stmt }
  | { k: 'nop' }
)

export interface Port { name: string; dir: 'input' | 'output'; width: number; isReg: boolean; line: number }
export interface Decl { name: string; kind: 'reg' | 'wire' | 'integer'; width: number; line: number }
export interface Assign { lhs: Expr; rhs: Expr; line: number; kind: 'assign' | 'wire'; start: number; end: number }
export interface Always { seq: boolean; async: boolean; body: Stmt; line: number; endLine: number; start: number; end: number }
export interface Instance { module: string; name: string; conns: Record<string, Expr>; line: number }

export interface Module {
  name: string
  file: string
  src: string
  params: Record<string, bigint>
  ports: Port[]
  decls: Record<string, Decl>
  assigns: Assign[]
  always: Always[]
  instances: Instance[]
  /** the comment at the end of each line, by line number */
  comments: Record<number, string>
}

// ---------------------------------------------------------------------------- tokens
interface Tok { t: 'id' | 'num' | 'op' | 'eof'; v: string; start: number; end: number; line: number }

const OPS = ['<<<', '>>>', '===', '!==', '<=', '>=', '==', '!=', '&&', '||', '<<', '>>', '+:', '-:', '**',
  '(', ')', '[', ']', '{', '}', ';', ',', ':', '?', '=', '+', '-', '*', '/', '%', '<', '>', '!', '~', '&', '|', '^', '@', '#', '.']

function tokenize(src: string): Tok[] {
  const out: Tok[] = []
  let i = 0, line = 1
  while (i < src.length) {
    const c = src[i]
    if (c === '\n') { line++; i++; continue }
    if (/\s/.test(c)) { i++; continue }
    if (src.startsWith('//', i)) { while (i < src.length && src[i] !== '\n') i++; continue }
    if (src.startsWith('/*', i)) {
      const e = src.indexOf('*/', i + 2)
      for (let k = i; k < e; k++) if (src[k] === '\n') line++
      i = e + 2; continue
    }
    if (c === '`') { while (i < src.length && src[i] !== '\n') i++; continue } // `timescale
    const start = i
    // numbers: 12, 7'd1, 4'b0111, 'hFF, 32'h0000_00ff
    const num = /^(\d+)?\s*'\s*[sS]?[bBoOdDhH]\s*[0-9a-fA-FxXzZ_?]+|^\d[\d_]*/.exec(src.slice(i))
    if (num) { i += num[0].length; out.push({ t: 'num', v: num[0], start, end: i, line }); continue }
    const id = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(src.slice(i))
    if (id) { i += id[0].length; out.push({ t: 'id', v: id[0], start, end: i, line }); continue }
    const op = OPS.find((o) => src.startsWith(o, i))
    if (!op) throw new Error(`unexpected '${c}' at line ${line}`)
    i += op.length
    out.push({ t: 'op', v: op, start, end: i, line })
  }
  out.push({ t: 'eof', v: '', start: src.length, end: src.length, line })
  return out
}

/** A Verilog literal as a value and a width (null when unsized). */
export function literal(text: string): { value: bigint; width: number | null } {
  const m = /^(\d+)?\s*'\s*[sS]?([bBoOdDhH])\s*([0-9a-fA-FxXzZ_?]+)$/.exec(text)
  if (!m) return { value: BigInt(text.replace(/_/g, '')), width: null }
  const base = { b: 2, o: 8, d: 10, h: 16 }[m[2].toLowerCase() as 'b' | 'o' | 'd' | 'h']
  const digits = m[3].replace(/_/g, '').replace(/[xXzZ?]/g, '0')
  let v = 0n
  for (const d of digits) v = v * BigInt(base) + BigInt(parseInt(d, base))
  return { value: v, width: m[1] ? Number(m[1]) : null }
}

// ---------------------------------------------------------------------------- parser
const BIN: Record<string, number> = {
  '||': 1, '&&': 2, '|': 3, '^': 4, '&': 5, '==': 6, '!=': 6, '===': 6, '!==': 6,
  '<': 7, '<=': 7, '>': 7, '>=': 7, '<<': 8, '>>': 8, '<<<': 8, '>>>': 8, '+': 9, '-': 9, '*': 10, '/': 10, '%': 10,
}

/** A Verilog function, kept as the expression it computes from its inputs (see inlineCall). */
interface Func { name: string; args: string[]; value: Expr }

class Parser {
  p = 0
  toks: Tok[]
  /** functions declared so far in the module: a call is inlined where it is read */
  funcs: Record<string, Func> = {}
  /** localparams that only rename a per-instance parameter (PH = ROW): read as that parameter */
  alias: Record<string, string> = {}
  constructor(toks: Tok[]) { this.toks = toks }
  get cur() { return this.toks[this.p] }
  peek(k = 1) { return this.toks[this.p + k] }
  is(v: string) { return this.cur.v === v && this.cur.t !== 'num' }
  eat(v?: string): Tok {
    const t = this.cur
    if (v !== undefined && t.v !== v) throw new Error(`expected '${v}' but found '${t.v}' at line ${t.line}`)
    this.p++
    return t
  }
  maybe(v: string) { if (this.is(v)) { this.p++; return true } return false }

  // ---- expressions
  expr(): Expr { return this.ternary() }
  ternary(): Expr {
    const c = this.binary(1)
    if (!this.is('?')) return c
    this.eat('?')
    const a = this.expr()
    this.eat(':')
    const b = this.expr()
    return { k: 'tern', c, a, b, start: c.start, end: b.end, line: c.line }
  }
  binary(minPrec: number): Expr {
    let a = this.unary()
    for (;;) {
      const op = this.cur.v
      const prec = this.cur.t === 'op' ? BIN[op] : undefined
      if (prec === undefined || prec < minPrec) return a
      this.p++
      const b = this.binary(prec + 1)
      a = { k: 'bin', op, a, b, start: a.start, end: b.end, line: a.line }
    }
  }
  unary(): Expr {
    const t = this.cur
    if (t.t === 'op' && ['!', '~', '-', '+', '&', '|', '^'].includes(t.v)) {
      this.p++
      const a = this.unary()
      return { k: 'un', op: t.v, a, start: t.start, end: a.end, line: t.line }
    }
    return this.postfix(this.primary())
  }
  primary(): Expr {
    const t = this.cur
    if (t.t === 'num') {
      this.p++
      const { value, width } = literal(t.v)
      return { k: 'num', value, width, text: t.v.replace(/\s/g, ''), start: t.start, end: t.end, line: t.line }
    }
    if (t.t === 'id' && this.funcs[t.v] && this.peek().v === '(') {
      // a function call: f(a, b) becomes f's expression with a, b in place of its inputs
      this.p++
      this.eat('(')
      const args: Expr[] = [this.expr()]
      while (this.maybe(',')) args.push(this.expr())
      const close = this.eat(')')
      return inlineCall(this.funcs[t.v], args, { start: t.start, end: close.end, line: t.line })
    }
    if (t.t === 'id') { this.p++; return { k: 'id', name: this.alias[t.v] ?? t.v, start: t.start, end: t.end, line: t.line } }
    if (this.is('(')) {
      this.eat('(')
      const e = this.expr()
      const close = this.eat(')')
      return { ...e, start: t.start, end: close.end }
    }
    if (this.is('{')) {
      this.eat('{')
      const first = this.expr()
      if (this.is('{')) { // replication {n{e}}
        this.eat('{')
        const e = this.expr()
        this.eat('}')
        const close = this.eat('}')
        return { k: 'rep', n: first, e, start: t.start, end: close.end, line: t.line }
      }
      const parts = [first]
      while (this.maybe(',')) parts.push(this.expr())
      const close = this.eat('}')
      return { k: 'cat', parts, start: t.start, end: close.end, line: t.line }
    }
    throw new Error(`unexpected '${t.v}' at line ${t.line}`)
  }
  postfix(a: Expr): Expr {
    while (this.is('[')) {
      this.eat('[')
      const i = this.expr()
      if (this.maybe(':')) {
        const lo = this.expr()
        const close = this.eat(']')
        a = { k: 'slice', a, hi: i, lo, start: a.start, end: close.end, line: a.line }
      } else if (this.maybe('+:')) {
        const w = this.expr()
        const close = this.eat(']')
        a = { k: 'pslice', a, base: i, w, start: a.start, end: close.end, line: a.line }
      } else {
        const close = this.eat(']')
        a = { k: 'idx', a, i, start: a.start, end: close.end, line: a.line }
      }
    }
    return a
  }

  // ---- statements
  stmt(): Stmt {
    const t = this.cur
    if (this.maybe('begin')) {
      if (this.maybe(':')) this.eat() // named block
      const body: Stmt[] = []
      while (!this.is('end')) body.push(this.stmt())
      const e = this.eat('end')
      return { k: 'blk', body, start: t.start, end: e.end, line: t.line }
    }
    if (this.maybe('if')) {
      this.eat('(')
      const c = this.expr()
      this.eat(')')
      const th = this.stmt()
      let el: Stmt | null = null
      if (this.maybe('else')) el = this.stmt()
      return { k: 'if', c, t: th, e: el, start: t.start, end: (el ?? th).end, line: t.line }
    }
    if (this.is('case')) {
      this.eat('case')
      this.eat('(')
      const sel = this.expr()
      this.eat(')')
      const items: { labels: Expr[] | null; body: Stmt }[] = []
      while (!this.is('endcase')) {
        let labels: Expr[] | null = null
        if (this.maybe('default')) { this.maybe(':') } else {
          labels = [this.expr()]
          while (this.maybe(',')) labels.push(this.expr())
          this.eat(':')
        }
        items.push({ labels, body: this.stmt() })
      }
      const e = this.eat('endcase')
      return { k: 'case', sel, items, start: t.start, end: e.end, line: t.line }
    }
    if (this.maybe('for')) {
      this.eat('(')
      const v = this.eat().v
      this.eat('=')
      const from = this.expr()
      this.eat(';')
      const cond = this.expr()
      this.eat(';')
      this.eat(v); this.eat('=')
      const step = this.expr()
      this.eat(')')
      const body = this.stmt()
      return { k: 'for', v, from, cond, step, body, start: t.start, end: body.end, line: t.line }
    }
    if (this.maybe(';')) return { k: 'nop', start: t.start, end: t.end, line: t.line }
    const lhs = this.postfix(this.primaryLhs())
    const nb = this.is('<=')
    this.eat(nb ? '<=' : '=')
    const rhs = this.expr()
    const semi = this.eat(';')
    return { k: 'asg', nb, lhs, rhs, start: t.start, end: semi.end, line: t.line }
  }
  primaryLhs(): Expr {
    if (this.is('{')) return this.primary()
    const t = this.eat()
    return { k: 'id', name: t.v, start: t.start, end: t.end, line: t.line }
  }

  /** [hi:lo] of a declaration, as a width. */
  range(params: Record<string, bigint>): number {
    if (!this.is('[')) return 1
    this.eat('[')
    const hi = constEval(this.expr(), params)
    this.eat(':')
    const lo = constEval(this.expr(), params)
    this.eat(']')
    return Number(hi - lo) + 1
  }
}

// ---------------------------------------------------------------------------- functions
/**
 * The value a function body gives its name, as one expression of its inputs: assignments to
 * the name, in if / else, case and begin..end, become nested conditionals. `cur` is the value
 * before the statement (null: not assigned yet). Other statements are not supported.
 */
function bodyValue(f: string, s: Stmt, cur: Expr | null, file: string): Expr | null {
  switch (s.k) {
    case 'nop': return cur
    case 'blk': return s.body.reduce<Expr | null>((v, x) => bodyValue(f, x, v, file), cur)
    case 'asg':
      if (s.lhs.k !== 'id' || s.lhs.name !== f) throw new Error(`${file}: function ${f} may only assign ${f} (line ${s.line})`)
      return s.rhs
    case 'if': {
      const a = bodyValue(f, s.t, cur, file), b = s.e ? bodyValue(f, s.e, cur, file) : cur
      if (!a || !b) throw new Error(`${file}: function ${f} leaves its value unset on a path (line ${s.line})`)
      return { k: 'tern', c: s.c, a, b, start: s.start, end: s.end, line: s.line }
    }
    case 'case': {
      // case (sel) l1, l2: x; ... default: y; endcase  ->  sel == l1 || sel == l2 ? x : ... : y
      let v = cur
      const items = [...s.items]
      const dflt = items.findIndex((it) => it.labels === null)
      if (dflt >= 0) v = bodyValue(f, items.splice(dflt, 1)[0].body, cur, file)
      for (let i = items.length - 1; i >= 0; i--) {
        const it = items[i], a = bodyValue(f, it.body, cur, file)
        if (!a || !v) throw new Error(`${file}: function ${f} leaves its value unset on a path (line ${s.line})`)
        const c = it.labels!.map((l): Expr => ({ k: 'bin', op: '==', a: s.sel, b: l, start: l.start, end: l.end, line: l.line }))
          .reduce((x, y): Expr => ({ k: 'bin', op: '||', a: x, b: y, start: x.start, end: y.end, line: x.line }))
        v = { k: 'tern', c, a, b: v, start: s.start, end: s.end, line: s.line }
      }
      return v
    }
  }
  throw new Error(`${file}: function ${f}: unsupported statement at line ${s.line}`)
}

/**
 * A call of f, inlined: f's expression with each input replaced by the call's argument. The
 * function's own operators take the position of the call (they are drawn, and quoted, at the
 * call); the arguments keep their own.
 */
function inlineCall(f: Func, args: Expr[], at: Pos): Expr {
  if (args.length !== f.args.length) throw new Error(`${f.name} takes ${f.args.length} input(s), called with ${args.length} at line ${at.line}`)
  const sub = (e: Expr): Expr => {
    if (e.k === 'id') { const i = f.args.indexOf(e.name); if (i >= 0) return args[i] }
    const out = { ...e, ...at } as Record<string, unknown>
    for (const [key, v] of Object.entries(e)) {
      if (Array.isArray(v)) out[key] = v.map((x) => (x && typeof x === 'object' && 'k' in x ? sub(x as Expr) : x))
      else if (v && typeof v === 'object' && 'k' in (v as object)) out[key] = sub(v as Expr)
    }
    return out as unknown as Expr
  }
  return sub(f.value)
}

/** Does the expression read any of these names? */
function usesAny(e: unknown, names: Set<string>): boolean {
  if (!e || typeof e !== 'object') return false
  const x = e as { k?: string; name?: string }
  if (x.k === 'id' && x.name && names.has(x.name)) return true
  return Object.values(e as Record<string, unknown>).some((v) => (Array.isArray(v) ? v.some((y) => usesAny(y, names)) : usesAny(v, names)))
}

/** Value of a constant expression (widths, loop bounds, parameters). */
export function constEval(e: Expr, params: Record<string, bigint>): bigint {
  switch (e.k) {
    case 'num': return e.value
    case 'id':
      if (e.name in params) return params[e.name]
      throw new Error(`not a constant: ${e.name}`)
    case 'un': return e.op === '-' ? -constEval(e.a, params) : constEval(e.a, params)
    case 'bin': {
      const a = constEval(e.a, params), b = constEval(e.b, params)
      switch (e.op) {
        case '+': return a + b
        case '-': return a - b
        case '*': return a * b
        case '/': return a / b
        case '%': return a % b
        case '<<': return a << b
        case '>>': return a >> b
      }
    }
  }
  throw new Error('unsupported constant expression')
}

/** Reads one .v file (one module, as in rtl/). */
export function parseModule(file: string, src: string): Module {
  const toks = tokenize(src)
  const P = new Parser(toks)
  const comments: Record<number, string> = {}
  src.split('\n').forEach((l, k) => {
    const i = l.indexOf('//')
    if (i >= 0 && l.slice(0, i).trim()) comments[k + 1] = l.slice(i + 2).trim()
  })
  const m: Module = { name: '', file, src, params: {}, ports: [], decls: {}, assigns: [], always: [], instances: [], comments }

  P.eat('module')
  m.name = P.eat().v
  /** parameters of the header, set per instance (ROW of a pixel feeder) */
  const perInstance = new Set<string>()
  if (P.maybe('#')) { // #(parameter ROW = 0)
    P.eat('(')
    while (!P.is(')')) {
      P.maybe('parameter')
      const n = P.eat().v
      P.eat('=')
      m.params[n] = constEval(P.expr(), m.params)
      perInstance.add(n)
      P.maybe(',')
    }
    P.eat(')')
  }
  // ANSI port list
  P.eat('(')
  let dir: 'input' | 'output' = 'input', isReg = false, width = 1
  while (!P.is(')')) {
    if (P.is('input') || P.is('output')) {
      dir = P.eat().v as 'input' | 'output'
      isReg = P.maybe('reg')
      P.maybe('wire')
      width = P.range(m.params)
    }
    const t = P.eat()
    m.ports.push({ name: t.v, dir, width, isReg, line: t.line })
    P.maybe(',')
  }
  P.eat(')')
  P.eat(';')

  while (!P.is('endmodule')) {
    const t = P.cur
    if (P.maybe('localparam') || P.maybe('parameter')) {
      const w = P.is('[') ? P.range(m.params) : 32
      do {
        const nt = P.eat()
        P.eat('=')
        const rhs = P.expr()
        // a localparam computed from a per-instance parameter differs from copy to copy:
        // it is drawn as a wire of that parameter, not folded to the default's value
        if (rhs.k === 'id' && perInstance.has(rhs.name)) {
          // only a new name for a per-instance parameter: its uses read the parameter itself
          perInstance.add(nt.v)
          P.alias[nt.v] = rhs.name
        } else if (usesAny(rhs, perInstance)) {
          perInstance.add(nt.v)
          m.decls[nt.v] = { name: nt.v, kind: 'wire', width: w, line: nt.line }
          m.assigns.push({ lhs: { k: 'id', name: nt.v, start: nt.start, end: nt.end, line: nt.line }, rhs, line: nt.line, kind: 'wire', start: t.start, end: rhs.end })
        } else m.params[nt.v] = constEval(rhs, m.params)
      } while (P.maybe(','))
      P.eat(';')
    } else if (P.is('reg') || P.is('wire') || P.is('integer')) {
      const kind = P.eat().v as 'reg' | 'wire' | 'integer'
      const w = kind === 'integer' ? 32 : P.range(m.params)
      do {
        const nt = P.eat()
        m.decls[nt.v] = { name: nt.v, kind, width: w, line: nt.line }
        if (P.maybe('=')) { // wire x = expr;
          const rhs = P.expr()
          m.assigns.push({ lhs: { k: 'id', name: nt.v, start: nt.start, end: nt.end, line: nt.line }, rhs, line: nt.line, kind: 'wire', start: t.start, end: rhs.end })
        }
      } while (P.maybe(','))
      P.eat(';')
    } else if (P.maybe('function')) {
      // function [w] name; input [w] a; ... begin ... end endfunction  (inlined where called)
      P.maybe('automatic')
      P.range(m.params)
      const name = P.eat().v
      P.eat(';')
      const args: string[] = []
      while (P.maybe('input')) {
        P.range(m.params)
        do args.push(P.eat().v); while (P.maybe(','))
        P.eat(';')
      }
      const body = P.stmt()
      P.eat('endfunction')
      const value = bodyValue(name, body, null, file)
      if (!value) throw new Error(`${file}: function ${name} never sets its value (line ${t.line})`)
      P.funcs[name] = { name, args, value }
    } else if (P.maybe('assign')) {
      const lhs = P.postfix(P.primaryLhs())
      P.eat('=')
      const rhs = P.expr()
      const semi = P.eat(';')
      m.assigns.push({ lhs, rhs, line: t.line, kind: 'assign', start: t.start, end: semi.end })
    } else if (P.maybe('always')) {
      P.eat('@')
      let seq = false, async = false
      if (P.maybe('*')) { /* comb */ } else {
        P.eat('(')
        if (P.maybe('*')) { /* comb */ } else {
          do {
            if (P.maybe('posedge')) { seq = true; P.eat() } else if (P.maybe('negedge')) { async = true; P.eat() } else P.eat()
          } while (P.maybe('or') || P.maybe(','))
        }
        P.eat(')')
      }
      const body = P.stmt()
      const endLine = toks[P.p - 1].line
      m.always.push({ seq, async, body, line: t.line, endLine, start: t.start, end: body.end })
    } else if (P.cur.t === 'id' && P.peek().t === 'id' && P.peek(2).v === '(') {
      // a module instance: type name ( .port (expr), ... );
      const mod = P.eat().v
      const name = P.eat().v
      P.eat('(')
      const conns: Record<string, Expr> = {}
      while (!P.is(')')) {
        P.eat('.')
        const port = P.eat().v
        P.eat('(')
        conns[port] = P.expr()
        P.eat(')')
        P.maybe(',')
      }
      P.eat(')')
      P.eat(';')
      m.instances.push({ module: mod, name, conns, line: t.line })
    } else {
      throw new Error(`${file}: cannot read '${t.v}' at line ${t.line}`)
    }
  }
  return m
}

/** The source text of a node, on one line. */
export const textOf = (m: Module, p: { start: number; end: number }) => m.src.slice(p.start, p.end).replace(/\s+/g, ' ').trim()
