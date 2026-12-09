// =============================================================================
// wiring.ts - the "detailed wiring" layout: every signal is a pin on its block and a wire
// =============================================================================
// The blocks are drawn like chip symbols: each signal of each link is a pin on the block's
// edge, with its name inside the block next to it. The wires of one link run as a ribbon:
// one centre path, with each wire offset from it by a fixed pitch, so the wires of a ribbon
// stay parallel and never cross each other. Pins come from the same offsets, so pins and
// wires always agree. All of it is pure geometry, checked by tests/wiring.test.ts.
// =============================================================================
import { stripOrder, type Block, type Link, type Side, type Wire } from './overview'

export const PITCH = 14
/** Width of one character of the pin labels (IBM Plex Mono at 9.5 px). */
export const CHAR_W = 5.7
export const LABEL_GAP = 6

export interface Rect { x: number; y: number; w: number; h: number }
/** A link end: block, side, and the centre of its pin group (x on top/bottom, y on left/right). */
export type End = [string, Side, number]
export interface DLink { from: End; to: End; via?: number }

/** A design's detailed-wiring layout (each design gives its own, in designs/<id>/wiring.ts). */
export interface WiringLayout {
  DBLOCKS: Record<string, Rect & { title: [number, number] }>
  DLINKS: Record<string, DLink>
  /** the tuned number of wire crossings the layout must not exceed (tests/wiring.test.ts) */
  maxCrossings: number
}

/** Blocks the user dragged: how far each moved from its place in DBLOCKS. */
export type Offsets = Record<string, { dx: number; dy: number }>

type P = [number, number]

export interface Pin {
  block: string
  side: Side
  x: number; y: number
  link: Link
  wire: Wire
  /** the signal leaves the block here */
  out: boolean
}

export interface WirePath {
  link: Link
  wire: Wire
  pts: P[]
  from: Pin
  to: Pin
}

/** The detailed wiring of one design: its layout, with the geometry and the checks bound to it. */
export function makeWiring(ds: { BLOCKS: Block[]; LINKS: Link[]; WIRING?: WiringLayout }) {
  const { DBLOCKS, DLINKS, maxCrossings } = ds.WIRING ?? { DBLOCKS: {}, DLINKS: {}, maxCrossings: 0 }
  const LINKS = ds.WIRING ? ds.LINKS : []
  const BLOCKS = ds.WIRING ? ds.BLOCKS : []

  /** A block's rectangle, moved by its offset. */
  function rectOf(id: string, off?: Offsets): Rect & { title: [number, number] } {
    const b = DBLOCKS[id], o = off?.[id]
    return o ? { ...b, x: b.x + o.dx, y: b.y + o.dy } : b
  }

  const along = (side: Side, o: { dx: number; dy: number }) => (side === 'left' || side === 'right' ? o.dy : o.dx)

  /** A link's route with its blocks moved: the pin groups move with their blocks, a fixed middle run by their average. */
  function routeOf(linkId: string, off?: Offsets): DLink {
    const d = DLINKS[linkId]
    if (!off) return d
    const zero = { dx: 0, dy: 0 }
    const os = off[d.from[0]] ?? zero, ot = off[d.to[0]] ?? zero
    if (os === zero && ot === zero) return d
    const hS = d.from[1] === 'left' || d.from[1] === 'right'
    return {
      from: [d.from[0], d.from[1], d.from[2] + along(d.from[1], os)],
      to: [d.to[0], d.to[1], d.to[2] + along(d.to[1], ot)],
      via: d.via === undefined ? undefined : d.via + (hS ? (os.dx + ot.dx) / 2 : (os.dy + ot.dy) / 2),
    }
  }

  const OUT: Record<Side, P> = { right: [1, 0], left: [-1, 0], top: [0, -1], bottom: [0, 1] }

  /** The point on a block side at coordinate c along it. */
  function sidePoint(id: string, side: Side, c: number, off?: Offsets): P {
    const b = rectOf(id, off)
    return side === 'left' ? [b.x, c] : side === 'right' ? [b.x + b.w, c] : side === 'top' ? [c, b.y] : [c, b.y + b.h]
  }

  /** The centre path of a ribbon: orthogonal, leaving and entering its sides at right angles. */
  function centrePath(d: DLink, off?: Offsets): P[] {
    const S = sidePoint(d.from[0], d.from[1], d.from[2], off)
    const T = sidePoint(d.to[0], d.to[1], d.to[2], off)
    const o = OUT[d.from[1]], i = OUT[d.to[1]].map((v) => -v) as P
    const hS = o[0] !== 0, hT = i[0] !== 0
    let pts: P[]
    if (hS && hT) {
      const x = d.via ?? (o[0] === i[0] ? (S[0] + T[0]) / 2 : o[0] > 0 ? Math.max(S[0], T[0]) + 40 : Math.min(S[0], T[0]) - 40)
      pts = [S, [x, S[1]], [x, T[1]], T]
    } else if (!hS && !hT) {
      const y = d.via ?? (o[1] === i[1] ? (S[1] + T[1]) / 2 : o[1] > 0 ? Math.max(S[1], T[1]) + 40 : Math.min(S[1], T[1]) - 40)
      pts = [S, [S[0], y], [T[0], y], T]
    } else if (hS) pts = [S, [T[0], S[1]], T]
    else pts = [S, [S[0], T[1]], T]
    return simplify(pts)
  }

  /** Drops zero-length segments and points in the middle of a straight run. */
  function simplify(pts: P[]): P[] {
    const a: P[] = []
    for (const p of pts) if (!a.length || a[a.length - 1][0] !== p[0] || a[a.length - 1][1] !== p[1]) a.push(p)
    const out: P[] = [a[0]]
    for (let k = 1; k < a.length - 1; k++) {
      const [p, q, r] = [out[out.length - 1], a[k], a[k + 1]]
      if ((p[0] === q[0] && q[0] === r[0]) || (p[1] === q[1] && q[1] === r[1])) continue
      out.push(q)
    }
    out.push(a[a.length - 1])
    return out
  }

  const unit = (a: P, b: P): P => { const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1; return [dx / L, dy / L] }
  const normal = (u: P): P => [-u[1], u[0]]

  /** The centre path shifted sideways by d, with mitred corners (all turns are right angles). */
  function offsetPath(pts: P[], d: number): P[] {
    const n = pts.length
    const segN = Array.from({ length: n - 1 }, (_, k) => normal(unit(pts[k], pts[k + 1])))
    return pts.map((p, k) => {
      if (k === 0) return [p[0] + d * segN[0][0], p[1] + d * segN[0][1]]
      if (k === n - 1) return [p[0] + d * segN[n - 2][0], p[1] + d * segN[n - 2][1]]
      const a = segN[k - 1], b = segN[k]
      return [p[0] + d * (a[0] + b[0]), p[1] + d * (a[1] + b[1])]
    })
  }


  /** The wires of one link, in ribbon order, with their pins. */
  function ribbon(link: Link, off?: Offsets): WirePath[] {
    const d = routeOf(link.id, off)
    const c = centrePath(d, off)
    const wires = stripOrder(link)
    const n = wires.length
    return wires.map((wire, k) => {
      const pts = offsetPath(c, (k - (n - 1) / 2) * PITCH)
      const back = wire.dir === -1
      const a = pts[0], b = pts[pts.length - 1]
      return {
        link, wire, pts,
        from: { block: d.from[0], side: d.from[1], x: a[0], y: a[1], link, wire, out: !back },
        to: { block: d.to[0], side: d.to[1], x: b[0], y: b[1], link, wire, out: back },
      }
    })
  }

  const WIRES: WirePath[] = LINKS.flatMap((l) => ribbon(l))

  /** All wires, with the blocks moved by the user. */
  const wiresFor = (off?: Offsets): WirePath[] => (off && Object.keys(off).length ? LINKS.flatMap((l) => ribbon(l, off)) : WIRES)

  function pinsOf(block: string, wires: WirePath[] = WIRES): Pin[] {
    const out: Pin[] = []
    for (const w of wires) {
      if (w.from.block === block) out.push(w.from)
      if (w.to.block === block) out.push(w.to)
    }
    return out
  }

  /** The text of a pin: the signal name, plus its bit range when it is a bus. */
  const pinText = (w: Wire) => (w.width > 1 ? `${w.name}[${w.width - 1}:0]` : w.name)

  /** Where a pin's label goes: inside the block, starting just in from the edge. */
  function labelRect(p: Pin): Rect {
    const len = pinText(p.wire).length * CHAR_W
    switch (p.side) {
      case 'left': return { x: p.x + LABEL_GAP, y: p.y - 6, w: len, h: 12 }
      case 'right': return { x: p.x - LABEL_GAP - len, y: p.y - 6, w: len, h: 12 }
      case 'top': return { x: p.x - 6, y: p.y + LABEL_GAP, w: 12, h: len }
      case 'bottom': return { x: p.x - 6, y: p.y - LABEL_GAP - len, w: 12, h: len }
    }
  }

  const TITLE_W = 236, TITLE_H = 50
  function titleRect(id: string, off?: Offsets): Rect {
    const b = rectOf(id, off)
    return { x: b.x + b.title[0], y: b.y + b.title[1], w: TITLE_W, h: TITLE_H }
  }

  /** The whole drawing, with a margin. */
  function bounds(margin = 60): Rect {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
    for (const b of Object.values(DBLOCKS)) { x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h) }
    for (const w of WIRES) for (const [x, y] of w.pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y) }
    return { x: x0 - margin, y: y0 - margin, w: x1 - x0 + 2 * margin, h: y1 - y0 + 2 * margin }
  }

  // ---------------------------------------------------------------------------- checks
  const overlap = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
  const inside = (a: Rect, b: Rect) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h

  /** Does a horizontal or vertical segment pass through the inside of a rectangle? */
  function segHits(a: P, b: P, r: Rect, pad = 0): boolean {
    const x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]), y0 = Math.min(a[1], b[1]), y1 = Math.max(a[1], b[1])
    return x0 < r.x + r.w - pad && x1 > r.x + pad && y0 < r.y + r.h - pad && y1 > r.y + pad
  }

  /** Segments of two wires that cross (perpendicular, interiors). */
  function crossings(a: P[], b: P[]): number {
    let n = 0
    for (let i = 0; i < a.length - 1; i++) for (let j = 0; j < b.length - 1; j++) {
      const [p, q] = [a[i], a[i + 1]], [r, s] = [b[j], b[j + 1]]
      const ph = p[1] === q[1], rh = r[1] === s[1]
      if (ph === rh) continue
      const [h1, h2, v1, v2] = ph ? [p, q, r, s] : [r, s, p, q]
      const y = h1[1], x = v1[0]
      if (x > Math.min(h1[0], h2[0]) && x < Math.max(h1[0], h2[0]) && y > Math.min(v1[1], v2[1]) && y < Math.max(v1[1], v2[1])) n++
    }
    return n
  }

  function totalCrossings(): number {
    let n = 0
    for (let i = 0; i < WIRES.length; i++) for (let j = i + 1; j < WIRES.length; j++) {
      if (WIRES[i].link.id !== WIRES[j].link.id) n += crossings(WIRES[i].pts, WIRES[j].pts)
    }
    return n
  }

  /** Everything wrong with the layout, in words (empty when it is clean). */
  function problems(): string[] {
    const out: string[] = []
    for (const l of LINKS) if (!DLINKS[l.id]) out.push(`link ${l.id} has no detailed route`)
    for (const id of Object.keys(DBLOCKS)) {
      const b = DBLOCKS[id]
      const pins = pinsOf(id)
      const tr = titleRect(id)
      if (!inside(tr, b)) out.push(`${id}: title does not fit`)
      for (const side of ['left', 'right', 'top', 'bottom'] as Side[]) {
        const ps = pins.filter((p) => p.side === side)
        const along = (p: Pin) => (side === 'left' || side === 'right' ? p.y : p.x)
        const lo = side === 'left' || side === 'right' ? b.y : b.x
        const hi = lo + (side === 'left' || side === 'right' ? b.h : b.w)
        const cs = ps.map(along).sort((a, c) => a - c)
        for (let k = 0; k < cs.length; k++) {
          if (cs[k] < lo + 8 || cs[k] > hi - 8) out.push(`${id} ${side}: pin at ${cs[k]} is off the side`)
          if (k && cs[k] - cs[k - 1] < PITCH - 0.01) out.push(`${id} ${side}: pins at ${cs[k - 1]} and ${cs[k]} are too close`)
        }
      }
      const rects = pins.map((p) => ({ p, r: labelRect(p) }))
      for (const { p, r } of rects) {
        if (!inside(r, b)) out.push(`${id}: label ${p.wire.name} sticks out`)
        if (overlap(r, tr)) out.push(`${id}: label ${p.wire.name} covers the title`)
      }
      for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
        if (overlap(rects[i].r, rects[j].r)) out.push(`${id}: labels ${rects[i].p.wire.name} and ${rects[j].p.wire.name} overlap`)
      }
    }
    // ribbons go around blocks, and their middle runs are long enough not to fold
    for (const l of LINKS) {
      const d = DLINKS[l.id]
      if (!d) continue
      const c = centrePath(d)
      const half = ((stripOrder(l).length - 1) / 2) * PITCH
      for (const id of Object.keys(DBLOCKS)) {
        for (let k = 0; k < c.length - 1; k++) {
          // the first and last segments start on their own blocks' edges
          if ((k === 0 && id === d.from[0]) || (k === c.length - 2 && id === d.to[0])) continue
          if (segHits(c[k], c[k + 1], DBLOCKS[id], -half)) out.push(`${l.id}: passes through ${id}`)
        }
      }
      for (let k = 0; k < c.length - 1; k++) {
        const len = Math.hypot(c[k + 1][0] - c[k][0], c[k + 1][1] - c[k][1])
        const ends = k === 0 || k === c.length - 2
        if (c.length > 2 && len < (ends ? half + 10 : 2 * half + 4)) out.push(`${l.id}: segment ${k} is too short for its ${stripOrder(l).length} wires`)
      }
    }
    for (const b of BLOCKS) if (!DBLOCKS[b.id]) out.push(`block ${b.id} has no detailed place`)
    return out
  }

  // ---------------------------------------------------------------------------- ribbon name tags
  /** Width of a ribbon's name tag (IBM Plex Sans at 11 px, with padding). */
  const tagWidth = (text: string) => text.length * 6.4 + 12

  /**
   * Where a ribbon's name tag goes: beside the ribbon, at the first spot (longest runs first,
   * middle first) that covers no other wire and no block. Vertical runs get a vertical tag.
   */
  function labelSpot(linkId: string, off?: Offsets, wires: WirePath[] = WIRES): { x: number; y: number; horiz: boolean } {
    const link = LINKS.find((l) => l.id === linkId)!
    const c = centrePath(routeOf(linkId, off), off)
    const half = ((link.wires.length - 1) / 2) * PITCH
    const tw = tagWidth(link.label)
    const others = wires.filter((w) => w.link.id !== linkId)
    const blocks = Object.keys(DBLOCKS).map((id) => rectOf(id, off))
    const segs = c.slice(0, -1).map((a, k) => ({ a, b: c[k + 1], len: Math.hypot(c[k + 1][0] - a[0], c[k + 1][1] - a[1]) }))
      .sort((p, q) => q.len - p.len)
    let best = { x: 0, y: 0, horiz: true }, bestScore = Infinity
    for (const { a, b } of segs) {
      const horiz = a[1] === b[1]
      for (const t of [0.5, 0.35, 0.65, 0.22, 0.78, 0.12, 0.88]) {
        for (const sgn of [-1, 1]) {
          const px = a[0] + (b[0] - a[0]) * t, py = a[1] + (b[1] - a[1]) * t
          const x = horiz ? px : px + sgn * (half + 14)
          const y = horiz ? py + sgn * (half + 14) : py
          const r: Rect = horiz ? { x: x - tw / 2, y: y - 9, w: tw, h: 17 } : { x: x - 9, y: y - tw / 2, w: 17, h: tw }
          let score = 0
          for (const blk of blocks) if (overlap(r, blk)) score += 10
          for (const w of others) for (let k = 0; k < w.pts.length - 1; k++) if (segHits(w.pts[k], w.pts[k + 1], r)) score++
          if (score < bestScore) { bestScore = score; best = { x, y, horiz } }
          if (score === 0) return best
        }
      }
    }
    return best
  }

  return { DBLOCKS, DLINKS, maxCrossings, rectOf, routeOf, centrePath, offsetPath, ribbon, WIRES, wiresFor, pinsOf, pinText, labelRect, TITLE_W, TITLE_H, titleRect, bounds, totalCrossings, problems, tagWidth, labelSpot }
}
export type Wiring = ReturnType<typeof makeWiring>
