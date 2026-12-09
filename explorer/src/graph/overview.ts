// =============================================================================
// overview.ts - the blocks of rtl/conv_accel.v and the wires between them
// =============================================================================
// Hand-placed (the RTL has no layout), but every wire name, width and connection comes
// from the port lists in rtl/conv_accel.v. Values are read live from the model.
// =============================================================================
import type { Snapshot } from '../sim/engine'


export type Role = 'ctl' | 'mem' | 'dp' | 'out' | 'io'
export type Side = 'top' | 'right' | 'bottom' | 'left'

export interface Block {
  id: string
  title: string             // what it is, in plain words
  module: string            // RTL module
  instance: string          // instance name(s) in conv_accel.v
  file?: string             // rtl/<file>
  role: Role
  x: number; y: number; w: number; h: number
  about: string
  badge?: (s: Snapshot) => string
  busy?: (s: Snapshot) => boolean
  drill?: 'array'
  /** has a logic view (see src/logic/bind.ts) */
  logic?: boolean
}

export interface Wire {
  name: string
  width: number
  /** 1: travels with the edge direction, -1: comes back */
  dir?: 1 | -1
  get: (s: Snapshot) => number | ArrayLike<number>
}

/** What a link carries, which decides how it is drawn. */
export type LinkKind = 'bus' | 'control' | 'handshake' | 'memory'

export interface Link {
  id: string
  kind: LinkKind
  from: [string, Side, number]
  to: [string, Side, number]
  label: string
  wires: Wire[]
  live: (s: Snapshot) => boolean
}

export const ROLE_COLOR: Record<Role, string> = {
  ctl: 'var(--color-ctl)', mem: 'var(--color-mem)', dp: 'var(--color-dp)', out: 'var(--color-out)', io: 'var(--color-io)',
}
export const ROLE_NAME: Record<Role, string> = {
  ctl: 'control', mem: 'memory', dp: 'datapath', out: 'output path', io: 'chip port',
}

/** Total bits going forward (with the link) and back. */
export function linkBits(l: Link): { fwd: number; back: number } {
  let fwd = 0, back = 0
  for (const w of l.wires) (w.dir === -1 ? (back += w.width) : (fwd += w.width))
  return { fwd, back }
}

/** The valid/ready pair of a handshake link: is a word moving, or is the sender waiting? */
export function handshakeState(l: Link, s: Snapshot): 'move' | 'wait' | 'idle' {
  const v = l.id === 'job' ? s.inp.start : l.id === 'in' ? s.inp.in_valid : s.sig.out_valid
  const r = l.id === 'job' ? s.sig.ready : l.id === 'in' ? s.sig.in_ready : s.inp.out_ready
  return v && r ? 'move' : v ? 'wait' : 'idle'
}

// ---------------------------------------------------------------------------- lanes
// A link is drawn as a bundle of parallel lanes, one per kind of signal:
//   ctl   one thin line per 1-bit signal (enable, valid, ready, ...), lit when it is 1
//   num   one slim lane for the multi-bit control values (addresses, banks, masks, counters)
//   data  one pipe for the data words, thicker for more bits
// Signals going back (dir -1) get their own lanes, with the arrow pointing back.

export type LaneKind = 'ctl' | 'num' | 'data'
export interface Lane { kind: LaneKind; dir: 1 | -1; wires: Wire[]; bits: number }

const DATA = /data|dout|_bank[01]$|feeder_px|tok_w|top_res$|row_pixels/

/** Control signals that are vectors: one enable / valid bit per feeder or column. */
const CTL_VECTOR = /_en$|valid/

export function laneKind(w: Wire): LaneKind {
  if (w.width === 1 || CTL_VECTOR.test(w.name)) return 'ctl'
  return DATA.test(w.name) && w.width >= 8 ? 'data' : 'num'
}

/** The lanes of a link, in drawing order: control lines, numbers, data out, then everything back. */
export function lanesOf(l: Link): Lane[] {
  const lanes: Lane[] = []
  for (const dir of [1, -1] as const) {
    const ws = l.wires.filter((w) => (w.dir ?? 1) === dir)
    for (const w of ws.filter((x) => laneKind(x) === 'ctl')) lanes.push({ kind: 'ctl', dir, wires: [w], bits: w.width })
    const num = ws.filter((x) => laneKind(x) === 'num')
    if (num.length) lanes.push({ kind: 'num', dir, wires: num, bits: num.reduce((a, w) => a + w.width, 0) })
    const data = ws.filter((x) => laneKind(x) === 'data')
    if (data.length) lanes.push({ kind: 'data', dir, wires: data, bits: data.reduce((a, w) => a + w.width, 0) })
  }
  return lanes
}

// ---------------------------------------------------------------------------- one wire per signal
/** Drawn thickness of one signal: data pipes grow with their bits, numbers are slim, bits thin. */
export const pipeWidth = (bits: number) => 5.5 + Math.log2(Math.max(2, bits)) * 1.15
export const wireWidth = (w: Wire) => {
  const k = laneKind(w)
  return k === 'data' ? pipeWidth(w.width) : k === 'num' ? 3.4 : 1.6
}
export const WIRE_GAP = 5

export interface WireLane { wire: Wire; kind: LaneKind; k: number; n: number; offset: number; width: number }

/**
 * Every signal of a link as its own wire, side by side: forward control bits, numbers and data,
 * then the signals going back. `offset` is the wire's distance from the bundle's centre line.
 */
export function wireLanes(l: Link): WireLane[] {
  const order = lanesOf(l).flatMap((ln) => ln.wires)
  const widths = order.map(wireWidth)
  const total = widths.reduce((a, b) => a + b, 0) + WIRE_GAP * Math.max(0, order.length - 1)
  let at = -total / 2
  return order.map((wire, k) => {
    const width = widths[k]
    const offset = at + width / 2
    at += width + WIRE_GAP
    return { wire, kind: laneKind(wire), k, n: order.length, offset, width }
  })
}

export function bundleSpan(l: Link): number {
  const ls = wireLanes(l)
  return ls.length ? ls[ls.length - 1].offset - ls[0].offset + (ls[0].width + ls[ls.length - 1].width) / 2 : 0
}

// ---------------------------------------------------------------------------- cables
/** Cable thickness in the block diagram: 2 px for a few bits, up to 6 px for the widest buses. */
export const cableWidth = (l: Link) => {
  const bits = l.wires.reduce((a, w) => a + w.width, 0)
  return Math.min(6, 2 + Math.log2(Math.max(1, bits)) * 0.55)
}

/** The signals of a link in the order of its strip of dots: forward control, numbers, data; then those going back. */
export const stripOrder = (l: Link) => lanesOf(l).flatMap((ln) => ln.wires)
