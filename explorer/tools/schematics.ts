// =============================================================================
// tools/schematics.ts - lays out the logic view of every module (npm run schematics)
// =============================================================================
// Reads ../designs/<design>/rtl/*.v with the explorer's own RTL reader (src/logic/rtl), turns each module into a
// schematic, sizes every symbol and places its pins by schematic convention (inputs on the
// left, outputs on the right, a mux select and a part-select index from below), then lets
// ELK's layered algorithm place the symbols in signal-flow order and route every wire
// orthogonally. Each always block becomes a labelled frame, so the drawing has the same
// sections as the code. Output: src/logic/gen/<design>/<module>.json, committed, so the site build
// needs no layout step.
// =============================================================================
import fs from 'node:fs'
import path from 'node:path'
import ELK from 'elkjs/lib/elk.bundled.js'
import { parseModule } from '../src/logic/rtl/parse.ts'
import { toSchematic, type Ref, type SNode } from '../src/logic/rtl/schematic.ts'
import { functionOf, type FunctionGroup } from '../src/logic/functions.ts'

const here = path.dirname(new URL(import.meta.url).pathname)
// npm run schematics -- <design> [module.v ...]   (design: a folder of ../designs; default base)
const DESIGN = process.argv[2] ?? 'base'
const RTL_DIR = path.join(here, '../../designs', DESIGN, 'rtl')
const OUT_DIR = path.join(here, '../src/logic/gen', DESIGN)
const FUNCTIONS: Record<string, FunctionGroup[]> = (await import(`../src/designs/${DESIGN}/functions.ts`)).FUNCTIONS
const FILES = Object.keys(FUNCTIONS)

/** A named signal read in this many places gets net labels instead of wires. */
const TAG_FANOUT = 3
const CH = 6.1   // width of a character of the 10 px monospace labels
const tw = (s: string, ch = CH) => s.length * ch

export interface PinGeo { x: number; y: number; side: 'W' | 'S' | 'E'; label?: { text: string; x: number; y: number } }
export interface NodeGeo { x: number; y: number; w: number; h: number; pins: PinGeo[]; outs: Record<string, PinGeo> }

/** A symbol's size and where its pins sit (relative to its top-left corner). */
function shape(n: SNode): { w: number; h: number; pins: PinGeo[]; outs: Record<string, PinGeo> } {
  const np = n.pins.length
  const west = (k: number, h: number, count = np, top = 0) => ({ x: 0, y: top + ((h - top) * (k + 1)) / (count + 1), side: 'W' as const })
  switch (n.kind) {
    case 'in': { const w = Math.max(56, tw(n.label) + 28); return { w, h: 20, pins: [], outs: { out: { x: w, y: 10, side: 'E' } } } }
    case 'out': { const w = Math.max(56, tw(n.label) + 28); return { w, h: 20, pins: [{ x: 0, y: 10, side: 'W' }], outs: {} } }
    case 'reg': {
      const h = n.en !== undefined ? 66 : 52
      const w = Math.max(100, tw(n.label, 7.4) + 30, n.reset ? tw(`R ${n.reset}`, 5.6) + 30 : 0)
      return { w, h, pins: [{ x: 0, y: 18, side: 'W' }, ...(n.en !== undefined ? [{ x: 0, y: 40, side: 'W' as const }] : [])], outs: { out: { x: w, y: h / 2, side: 'E' } } }
    }
    case 'op': case 'cmp': {
      const w = n.label.length > 1 ? 40 : 34, h = 34
      return { w, h, pins: np === 1 ? [{ x: 0, y: h / 2, side: 'W' }] : [{ x: 0, y: 10, side: 'W' }, { x: 0, y: h - 10, side: 'W' }], outs: { out: { x: w, y: h / 2, side: 'E' } } }
    }
    case 'and': case 'or': case 'xor': {
      const h = Math.max(30, np * 14 + 4), w = 42
      return { w, h, pins: n.pins.map((_, k) => west(k, h)), outs: { out: { x: w, y: h / 2, side: 'E' } } }
    }
    case 'not': return { w: 30, h: 20, pins: [{ x: 0, y: 10, side: 'W' }], outs: { out: { x: 30, y: 10, side: 'E' } } }
    case 'mux': {
      const w = 28, h = 52
      return { w, h, pins: [{ x: w / 2, y: h - 5, side: 'S' }, { x: 0, y: 16, side: 'W' }, { x: 0, y: 36, side: 'W' }], outs: { out: { x: w, y: h / 2, side: 'E' } } }
    }
    case 'case': {
      const items = np - 1
      const lw = Math.max(...n.pins.slice(1).map((p) => tw(p.label, 5.4)))
      const w = Math.max(44, lw + 20), h = items * 16 + 22
      return { w, h, pins: [{ x: w / 2, y: h - 6, side: 'S' }, ...n.pins.slice(1).map((_, k) => ({ x: 0, y: 14 + k * 16, side: 'W' as const }))], outs: { out: { x: w, y: h / 2, side: 'E' } } }
    }
    case 'cat': {
      const h = Math.max(24, np * 14 + 6)
      return { w: 12, h, pins: n.pins.map((_, k) => west(k, h)), outs: { out: { x: 12, y: h / 2, side: 'E' } } }
    }
    case 'pick': {
      const w = Math.max(64, tw(n.label) + 18), h = 30
      return { w, h, pins: [{ x: 0, y: 15, side: 'W' }, { x: w / 2, y: h, side: 'S' }], outs: { out: { x: w, y: 15, side: 'E' } } }
    }
    case 'sram': {
      const w = 190, h = np * 15 + 40
      const outs: Record<string, PinGeo> = {}
      n.outs!.forEach((o, k) => (outs[o] = { x: w, y: 34 + k * 30, side: 'E' }))
      return { w, h, pins: n.pins.map((_, k) => ({ x: 0, y: 32 + k * 15, side: 'W' as const })), outs }
    }
  }
}

/** The text written next to a pin that has no wire: a constant, a loop index, "keep q". */
function pinText(r: Ref): string | null {
  if (r.k === 'const') return r.text
  if (r.k === 'param') return r.name
  if (r.k === 'hold') return `keep ${r.reg}`
  return null
}

/** Layout strategies tried for each module; the one with the best score() is kept. */
const STRATEGIES: Record<string, Record<string, string>> = {
  simplex: {},
  'simplex, free order': { 'elk.layered.considerModelOrder.strategy': 'NONE' },
  'balanced': { 'elk.layered.considerModelOrder.strategy': 'NONE', 'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF', 'elk.layered.nodePlacement.bk.fixedAlignment': 'BALANCED' },
  'thorough': { 'elk.layered.considerModelOrder.strategy': 'NONE', 'elk.layered.thoroughness': '30', 'elk.layered.crossingMinimization.greedySwitch.type': 'TWO_SIDED' },
  'thorough, ordered': { 'elk.layered.thoroughness': '30', 'elk.layered.crossingMinimization.greedySwitch.type': 'TWO_SIDED' },
  'depth-first cycles': { 'elk.layered.considerModelOrder.strategy': 'NONE', 'elk.layered.cycleBreaking.strategy': 'DEPTH_FIRST', 'elk.layered.thoroughness': '30' },
}

/** How hard a drawing is to read: crossings weigh most, then bends, then wire length. */
function score(r: ElkNode): { total: number; crossings: number; bends: number } {
  type P = { x: number; y: number }
  const segs: { a: P; b: P; e: number; src: string }[] = []
  let bends = 0, length = 0
  ;((r as { edges?: unknown[] }).edges ?? []).forEach((e0, i) => {
    const e = e0 as { sources: string[]; sections?: { startPoint: P; endPoint: P; bendPoints?: P[] }[] }
    const sec = e.sections?.[0]
    if (!sec) return
    const pts = [sec.startPoint, ...(sec.bendPoints ?? []), sec.endPoint]
    bends += pts.length - 2
    for (let k = 0; k < pts.length - 1; k++) {
      segs.push({ a: pts[k], b: pts[k + 1], e: i, src: e.sources[0] })
      length += Math.abs(pts[k + 1].x - pts[k].x) + Math.abs(pts[k + 1].y - pts[k].y)
    }
  })
  let crossings = 0
  for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) {
    const s1 = segs[i], s2 = segs[j]
    if (s1.src === s2.src) continue // branches of one net meet at junctions, not crossings
    const h1 = s1.a.y === s1.b.y, h2 = s2.a.y === s2.b.y
    if (h1 === h2) continue
    const [h, v] = h1 ? [s1, s2] : [s2, s1]
    const x = v.a.x, y = h.a.y
    if (x > Math.min(h.a.x, h.b.x) && x < Math.max(h.a.x, h.b.x) && y > Math.min(v.a.y, v.b.y) && y < Math.max(v.a.y, v.b.y)) crossings++
  }
  return { total: crossings * 30 + bends * 3 + length / 40, crossings, bends }
}

type ElkNode = Record<string, unknown> & { id: string; children?: ElkNode[]; x?: number; y?: number; width?: number; height?: number; ports?: ElkPort[]; labels?: { text: string; x?: number; y?: number; width: number; height: number }[] }
type ElkPort = { id: string; x?: number; y?: number; width: number; height: number; labels?: { text: string; x?: number; y?: number; width: number; height: number }[]; layoutOptions?: Record<string, string> }

async function layout(file: string) {
  const m = parseModule(file, fs.readFileSync(path.join(RTL_DIR, file), 'utf8'))
  const s = toSchematic(m)
  const shapes = new Map(s.nodes.map((n) => [n.id, shape(n)]))

  // frames: every always block with more than one element, and the loop drawn once inside it
  const frames = new Map<string, ElkNode>()
  const count = new Map<string, number>()
  for (const n of s.nodes) count.set(n.group, (count.get(n.group) ?? 0) + 1)
  // frames: one per function group (src/logic/functions.ts), and a loop drawn once inside it
  const fnOf = (n: SNode) => (n.kind === 'in' || n.kind === 'out' ? -1 : functionOf(FUNCTIONS, file, n.owner))
  const frameOf = (n: SNode): string | null => {
    if (n.kind === 'in' || n.kind === 'out') return null
    const f = fnOf(n)
    if (n.loop) return `loop:${f}:${n.loop}`
    return f >= 0 ? `fn:${f}` : null
  }
  const root: ElkNode = {
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'RIGHT',
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
      'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
      'elk.layered.crossingMinimization.strategy': 'LAYER_SWEEP',
      'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
      'elk.layered.feedbackEdges': 'true',
      'elk.layered.spacing.nodeNodeBetweenLayers': '46',
      'elk.layered.spacing.edgeNodeBetweenLayers': '16',
      'elk.layered.spacing.edgeEdgeBetweenLayers': '9',
      'elk.spacing.nodeNode': '24',
      'elk.spacing.edgeEdge': '9',
      'elk.spacing.edgeNode': '14',
      'elk.spacing.portPort': '10',
      'elk.spacing.labelNode': '4',
      'elk.portLabels.placement': 'OUTSIDE',
      'elk.edgeLabels.placement': 'TAIL',
      'elk.layered.edgeLabels.sideSelection': 'ALWAYS_UP',
      'elk.padding': '[top=20,left=20,bottom=20,right=20]',
    },
    children: [],
    edges: [],
  }
    const containerFor = (n: SNode): ElkNode => {
    const f = frameOf(n)
    if (!f) return root
    if (frames.has(f)) return frames.get(f)!
    let parent = root
    let label: string
    if (f.startsWith('loop:')) {
      parent = fnOf(n) >= 0 ? containerFor({ ...n, loop: undefined }) : root
      const l = s.loops.find((x) => x.v === n.loop)!
      label = `for ${l.v} = ${l.from} … ${l.to}   (drawn once; pick ${l.v} above)`
    } else {
      label = FUNCTIONS[file][fnOf(n)].title
    }
    const fr: ElkNode = {
      id: f, children: [],
      labels: [{ text: label, width: tw(label, f.startsWith('fn:') ? 9.6 : 5.8), height: f.startsWith('fn:') ? 20 : 12 }],
      layoutOptions: { 'elk.padding': `[top=${f.startsWith('fn:') ? 42 : 30},left=16,bottom=16,right=16]`, 'elk.nodeLabels.placement': 'INSIDE V_TOP H_LEFT' },
    }
    frames.set(f, fr)
    parent.children!.push(fr)
    return fr
  }

  const edges: { id: string; sources: string[]; targets: string[]; labels?: { text: string; width: number; height: number }[] }[] = []
  const labelled = new Set<string>()
  // net labels: a named signal read in TAG_FANOUT places or more is not wired across the page;
  // each place that reads it carries a tag with its name instead (the usual schematic practice)
  const fanout = new Map<string, number>()
  for (const n of s.nodes) for (const p of n.pins) if (p.ref.k === 'node') {
    const sid = `${p.ref.id}@${p.ref.port ?? 'out'}`
    fanout.set(sid, (fanout.get(sid) ?? 0) + 1)
  }
  const nodeById = new Map(s.nodes.map((n) => [n.id, n]))
  const tagOf = (r: Ref): string | null => {
    if (r.k !== 'node') return null
    const src = nodeById.get(r.id)!
    const name = r.name ?? src.name
    // an element of a loop drawn once, read at one index (p0_csb[0]) or whole: always labelled
    if (name && r.at !== undefined) return name
    return name && (fanout.get(`${r.id}@${r.port ?? 'out'}`) ?? 0) >= TAG_FANOUT ? name : null
  }
  const tagged = new Set<string>()
  for (const n of s.nodes) for (const p of n.pins) if (tagOf(p.ref) && p.ref.k === 'node') tagged.add(`${p.ref.id}@${p.ref.port ?? 'out'}`)
  for (const n of s.nodes) {
    const sh = shapes.get(n.id)!
    const ports: ElkPort[] = []
    sh.pins.forEach((p, k) => {
      const tag = tagOf(n.pins[k].ref)
      const t = tag ?? pinText(n.pins[k].ref)
      ports.push({
        id: `${n.id}#${k}`, x: p.x, y: p.y, width: 0, height: 0,
        layoutOptions: { 'elk.port.side': p.side === 'W' ? 'WEST' : p.side === 'S' ? 'SOUTH' : 'EAST' },
        ...(t ? { labels: [{ text: t, width: tw(t, 5.6) + (tag ? 14 : 0), height: tag ? 14 : 11 }] } : {}),
      })
    })
    for (const [o, p] of Object.entries(sh.outs)) {
      // a tagged net's source says its name, so the tags can be traced back
      const named = tagged.has(`${n.id}@${o}`) && n.kind !== 'in' && n.kind !== 'reg' ? n.name : null
      ports.push({ id: `${n.id}@${o}`, x: p.x, y: p.y, width: 0, height: 0, layoutOptions: { 'elk.port.side': 'EAST' },
        ...(named ? { labels: [{ text: named, width: tw(named, 5.6) + 14, height: 14 }] } : {}) })
    }
    const layoutOptions: Record<string, string> = { 'elk.portConstraints': 'FIXED_POS' }
    if (n.kind === 'in') layoutOptions['elk.layered.layering.layerConstraint'] = 'FIRST'
    if (n.kind === 'out') layoutOptions['elk.layered.layering.layerConstraint'] = 'LAST'
    containerFor(n).children!.push({ id: n.id, width: sh.w, height: sh.h, ports, layoutOptions })
    // wires into this element's pins
    n.pins.forEach((p, k) => {
      const r = p.ref
      if (r.k !== 'node' || tagOf(r)) return
      const src = s.nodes.find((x) => x.id === r.id)!
      const port = r.port ?? 'out'
      const sid = `${src.id}@${port}`
      const name = r.name ?? src.name
      const id = `e${edges.length}`
      // the net's name once, at its source; a bit range at the pin that takes it
      const lab = name && !labelled.has(sid) && src.kind !== 'in' ? name : null
      if (lab) labelled.add(sid)
      edges.push({ id, sources: [sid], targets: [`${n.id}#${k}`], ...(lab ? { labels: [{ text: lab, width: tw(lab, 5.8), height: 11 }] } : {}) })
    })
  }
  ;(root as { edges: unknown[] }).edges = edges

  // try a few layout strategies and keep the clearest drawing
  const elk = new ELK()
  let res: ElkNode | undefined, best = Infinity, bestName = ''
  for (const [name, opts] of Object.entries(STRATEGIES)) {
    const g = structuredClone(root)
    g.layoutOptions = { ...(root.layoutOptions as Record<string, string>), ...opts }
    const r = await elk.layout(g as never) as ElkNode
    const sc = score(r)
    if (sc.total < best) { best = sc.total; res = r; bestName = `${name} (${sc.crossings} crossings, ${sc.bends} bends)` }
  }
  res = res!

  // absolute positions
  const pos = new Map<string, { x: number; y: number; w: number; h: number; ports: Map<string, { x: number; y: number; label?: { x: number; y: number } }> }>()
  const frameGeo: { id: string; label: string; x: number; y: number; w: number; h: number; loop: boolean; fn: number }[] = []
  const walk = (n: ElkNode, ox: number, oy: number) => {
    for (const c of n.children ?? []) {
      const x = ox + (c.x ?? 0), y = oy + (c.y ?? 0)
      if (c.children && c.children.length) {
        frameGeo.push({ id: c.id, label: c.labels?.[0]?.text ?? '', x, y, w: c.width!, h: c.height!, loop: c.id.startsWith('loop:'), fn: Number(c.id.split(':')[1]) })
        walk(c, x, y)
      } else {
        const ports = new Map<string, { x: number; y: number; label?: { x: number; y: number } }>()
        for (const p of c.ports ?? []) {
          const l = p.labels?.[0]
          ports.set(p.id, { x: x + (p.x ?? 0), y: y + (p.y ?? 0), ...(l ? { label: { x: x + (p.x ?? 0) + (l.x ?? 0), y: y + (p.y ?? 0) + (l.y ?? 0) } } : {}) })
        }
        pos.set(c.id, { x, y, w: c.width!, h: c.height!, ports })
      }
    }
  }
  walk(res, 0, 0)

  const outNodes = s.nodes.map((n) => {
    const g = pos.get(n.id)!
    return {
      ...n,
      x: g.x, y: g.y, w: g.w, h: g.h,
      pinPos: n.pins.map((pin, k) => { const p = g.ports.get(`${n.id}#${k}`)!; return { x: p.x, y: p.y, ...(p.label ? { lx: p.label.x, ly: p.label.y } : {}), ...(tagOf(pin.ref) ? { tag: tagOf(pin.ref) } : {}) } }),
      outPos: Object.fromEntries([...g.ports].filter(([id]) => id.includes('@')).map(([id, p]) => [id.split('@')[1], { x: p.x, y: p.y, ...(p.label ? { lx: p.label.x, ly: p.label.y, tag: tagged.has(id) } : {}) }])),
    }
  })
  const outEdges = ((res as { edges?: unknown[] }).edges ?? []).map((e0) => {
    const e = e0 as { id: string; sources: string[]; targets: string[]; sections?: { startPoint: { x: number; y: number }; endPoint: { x: number; y: number }; bendPoints?: { x: number; y: number }[] }[]; junctionPoints?: { x: number; y: number }[]; labels?: { text: string; x: number; y: number; width: number; height: number }[]; container?: string }
    // coordinates are relative to the edge's container (the lowest frame holding both ends)
    const c = e.container && e.container !== 'root' ? frameGeo.find((f) => f.id === e.container) : undefined
    const ox = c?.x ?? 0, oy = c?.y ?? 0
    const sec = e.sections?.[0]
    const r1 = (v: number) => Math.round(v * 10) / 10
    const pts = sec ? [sec.startPoint, ...(sec.bendPoints ?? []), sec.endPoint].map((p) => [r1(p.x + ox), r1(p.y + oy)]) : []
    // ELK leaves sub-pixel steps where a wire enters a frame: straighten them
    for (let k = 1; k < pts.length; k++) {
      if (Math.abs(pts[k][1] - pts[k - 1][1]) < 1.5 && pts[k][0] !== pts[k - 1][0]) pts[k][1] = pts[k - 1][1]
      else if (Math.abs(pts[k][0] - pts[k - 1][0]) < 1.5 && pts[k][1] !== pts[k - 1][1]) pts[k][0] = pts[k - 1][0]
    }
    const [tNode, tPin] = e.targets[0].split('#')
    const [sNode, sPort] = e.sources[0].split('@')
    return {
      from: sNode, port: sPort, to: tNode, pin: Number(tPin), points: pts,
      junctions: (e.junctionPoints ?? []).map((p) => [r1(p.x + ox), r1(p.y + oy)]),
      ...(e.labels?.[0] ? { label: { text: e.labels[0].text, x: e.labels[0].x + ox, y: e.labels[0].y + oy, w: e.labels[0].width } } : {}),
    }
  })
  const out = { module: s.module, file, w: res.width, h: res.height, loops: s.loops, params: s.params, groups: s.groups, frames: frameGeo, nodes: outNodes, edges: outEdges }
  fs.mkdirSync(OUT_DIR, { recursive: true })
  fs.writeFileSync(path.join(OUT_DIR, file.replace('.v', '.json')), JSON.stringify(out))
  console.log(`${file}: ${s.nodes.length} elements, ${outEdges.length} wires, ${Math.round(res.width!)} x ${Math.round(res.height!)}, ${bestName}`)
}

for (const f of process.argv.length > 3 ? process.argv.slice(3) : FILES) await layout(f)
