// The repository's own files, bundled at build time: the RTL shown in the code panel and
// the public tests offered as presets.
import { parseIn, type Test } from '../sim/jobs'

const rtlRaw = import.meta.glob('../../../rtl/*.v', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
const testRaw = import.meta.glob('../../../tests/public/*.in', { query: '?raw', import: 'default', eager: true }) as Record<string, string>

const base = (p: string) => p.split('/').pop()!

/** rtl/<file>.v -> source text */
export const RTL: Record<string, string> = Object.fromEntries(Object.entries(rtlRaw).map(([p, s]) => [base(p), s]))

/** 1-based line where a signal is declared in a file (wire/reg/input/output), or undefined. */
export function declLine(file: string, name: string): number | undefined {
  const src = RTL[file]
  if (!src) return undefined
  const re = new RegExp(`^\\s*(wire|reg|input|output|inout)\\b[^;/]*\\b${name.replace(/[[\]]/g, '')}\\b`)
  const lines = src.split('\n')
  const i = lines.findIndex((l) => re.test(l))
  return i >= 0 ? i + 1 : undefined
}

/** 1-based line where text first appears in a file. */
export function findLine(file: string, text: string): number | undefined {
  const i = (RTL[file] ?? '').split('\n').findIndex((l) => l.includes(text))
  return i >= 0 ? i + 1 : undefined
}

export const PRESETS: Test[] = Object.entries(testRaw)
  .map(([p, s]) => parseIn(base(p).replace('.in', ''), s))
  .sort((a, b) => a.name.localeCompare(b.name))

export const PRESET_NOTES: Record<string, string> = {
  p1: 'Smallest job: a 16×16 image, a 3×3 kernel, small pixel values. Start here.',
  p2: '20×20 image, 4×4 kernel. N is not a multiple of 4, so rows are realigned on input.',
  p3: '32×32 image with a large 13×13 kernel: long kernel-row streams.',
  p4: 'Three jobs back to back, including a 40×40 image.',
  p5: 'Random stalls on both the input and the output handshakes.',
  p6: 'The largest jobs: 64×64 images, kernels of 3×3 and 16×16.',
}

/** How each overview block appears in rtl/conv_accel.v: the first line of its instance. */
const INSTANCE_START: Record<string, string> = {
  host_in: 'module conv_accel (', host_out: 'module conv_accel (',
  controller: 'controller u_ctrl (', input_side: 'input_side u_in (', image_ram: 'image_ram u_img (',
  pixel_feeder: 'u_feeder (', weight_feeder: 'weight_feeder u_wfeed (', pe_array: 'pe_array u_array (',
  rescale: 'rescale u_rescale (', output_writer: 'output_writer u_writer (', out_ram: 'out_ram u_out_ram (',
  output_side: 'output_side u_out (',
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
 * Where a block connects some wires in rtl/conv_accel.v: the port-connection lines of its
 * instance, or, for the chip's own ports, the port declarations in the module header.
 * A wire that reaches the block through an `assign` (the pixel feeder command chain) points
 * at that assign line.
 */
export function portLines(blockId: string, wires: string[]): PortHit | undefined {
  const file = 'conv_accel.v'
  const start = INSTANCE_START[blockId]
  if (!start) return undefined
  const lines = (RTL[file] ?? '').split('\n')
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
export function portNames(blockId: string, wires: string[]): { port: string; wire: string }[] {
  const hit = portLines(blockId, wires)
  if (!hit) return []
  const src = RTL[hit.file].split('\n')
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
