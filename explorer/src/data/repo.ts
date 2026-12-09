// The repository's own files, bundled at build time: the RTL of every design (shown in the
// code panel) and the public tests offered as presets.
import { parseIn, type Test } from '../sim/jobs'

const rtlRaw = import.meta.glob('../../../designs/*/rtl/*.v', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
const testRaw = import.meta.glob('../../../tests/public/*.in', { query: '?raw', import: 'default', eager: true }) as Record<string, string>

const base = (p: string) => p.split('/').pop()!

/** designs/<id>/rtl/<file>.v -> source text, per design id */
export const RTL_BY_DESIGN: Record<string, Record<string, string>> = {}
for (const [p, s] of Object.entries(rtlRaw)) {
  const m = /designs\/([^/]+)\/rtl\/([^/]+)$/.exec(p)
  if (!m) continue
  ;(RTL_BY_DESIGN[m[1]] ??= {})[m[2]] = s
}

export const PRESETS: Test[] = Object.entries(testRaw)
  .map(([p, s]) => parseIn(base(p).replace('.in', ''), s))
  .sort((a, b) => a.name.localeCompare(b.name))

/** The part of a design these helpers need: its RTL and where each block is instantiated. */
export interface RtlSource { RTL: Record<string, string>; INSTANCE_START: Record<string, string> }

/** 1-based line where a signal is declared in a file (wire/reg/input/output), or undefined. */
export function declLine(ds: RtlSource, file: string, name: string): number | undefined {
  const src = ds.RTL[file]
  if (!src) return undefined
  const re = new RegExp(`^\\s*(wire|reg|input|output|inout)\\b[^;/]*\\b${name.replace(/[[\]]/g, '')}\\b`)
  const lines = src.split('\n')
  const i = lines.findIndex((l) => re.test(l))
  return i >= 0 ? i + 1 : undefined
}

/** 1-based line where text first appears in a file. */
export function findLine(ds: RtlSource, file: string, text: string): number | undefined {
  const i = (ds.RTL[file] ?? '').split('\n').findIndex((l) => l.includes(text))
  return i >= 0 ? i + 1 : undefined
}

export interface PortHit {
  file: string
  /** first and last line of the instance (or of the module's port list) */
  from: number; to: number
  /** 1-based lines where the wires are connected */
  lines: number[]
  /** wires with no port of their own on this block (they reach it through an assign, or not at all) */
  missing: string[]
}

/**
 * Where a block connects some wires in conv_accel.v: the port-connection lines of its
 * instance, or, for the chip's own ports, the port declarations in the module header.
 * A wire that reaches the block through an `assign` points at that assign line.
 */
export function portLines(ds: RtlSource, blockId: string, wires: string[]): PortHit | undefined {
  const file = 'conv_accel.v'
  const start = ds.INSTANCE_START[blockId]
  if (!start) return undefined
  const lines = (ds.RTL[file] ?? '').split('\n')
  const from = lines.findIndex((l) => l.includes(start))
  if (from < 0) return undefined
  let to = from
  while (to < lines.length - 1 && lines[to].trim() !== ');') to++
  const hits = new Set<number>()
  const missing: string[] = []
  for (const name of wires) {
    const re = new RegExp(`\\b${name}\\b`)
    let found = false
    for (let k = from + 1; k < to; k++) {
      const code = lines[k].split('//')[0]
      if (re.test(code)) { hits.add(k + 1); found = true }
    }
    if (!found) {
      const k = lines.findIndex((l) => /^\s*assign\b/.test(l) && re.test(l.split('//')[0]))
      if (k >= 0) hits.add(k + 1)
      else missing.push(name)
    }
  }
  return { file, from: from + 1, to: to + 1, lines: [...hits].sort((a, b) => a - b), missing }
}

/**
 * The port names this block uses for some wires: the ".port (wire)" pairs of its instance in
 * conv_accel.v (the wire may sit inside an expression), or the chip port names for the host.
 */
export function portNames(ds: RtlSource, blockId: string, wires: string[]): { port: string; wire: string }[] {
  const hit = portLines(ds, blockId, wires)
  if (!hit) return []
  const src = ds.RTL[hit.file].split('\n')
  const out: { port: string; wire: string }[] = []
  if (blockId === 'host_in' || blockId === 'host_out') {
    for (const k of hit.lines) for (const w of wires) if (new RegExp(`\\b${w}\\b`).test(src[k - 1].split('//')[0])) out.push({ port: w, wire: w })
    return out
  }
  for (const k of hit.lines) {
    const code = src[k - 1].split('//')[0]
    // .port (expr) where expr may hold one level of parentheses
    for (const m of code.matchAll(/\.(\w+)\s*\(((?:[^()]|\([^()]*\))*)\)/g)) {
      const [, port, expr] = m
      const w = wires.find((x) => x === port || new RegExp(`\\b${x}\\b`).test(expr))
      if (w && !out.some((o) => o.port === port)) out.push({ port, wire: w })
    }
  }
  return out
}
