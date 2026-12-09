// The logic inside one block, drawn from its RTL (src/logic/rtl) and laid out by
// tools/schematics.ts: every port, register, mux, operator and gate of the code, with live
// values. Hover anything for what it is and the exact code it comes from; click to open it.
import { Fragment, memo, useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { logicOf, leavesOf } from '../logic/bind'
import { D } from '../designs/active'
import { evaluate, type Values } from '../logic/rtl/evaluate'
import type { Loop, Ref, Schematic, SNode } from '../logic/rtl/schematic'
import { KIND_NAME, Symbol } from '../logic/Symbols'
import type { Explanation } from '../explain/types'
import { useApp, useSnap } from '../store'
import { ZoomSvg } from '../ui/ZoomSvg'

// ---------------------------------------------------------------------------- the laid-out schematic
type GNode = SNode & {
  x: number; y: number; w: number; h: number
  /** pin positions; lx/ly: where its text goes (a constant, "keep q", or a net label: tag) */
  pinPos: { x: number; y: number; lx?: number; ly?: number; tag?: string }[]
  outPos: Record<string, { x: number; y: number; lx?: number; ly?: number; tag?: boolean }>
}
interface GEdge { from: string; port: string; to: string; pin: number; points: [number, number][]; junctions: [number, number][]; label?: { text: string; x: number; y: number; w: number } }
interface Gen extends Omit<Schematic, 'nodes'> {
  w: number; h: number
  nodes: GNode[]
  edges: GEdge[]
  /** function groups (fn: index into FUNCTIONS[file]) and loops drawn once */
  frames: { id: string; label: string; x: number; y: number; w: number; h: number; loop: boolean; fn: number }[]
}

const GEN = import.meta.glob('../logic/gen/*/*.json', { import: 'default' }) as Record<string, () => Promise<Gen>>
const FUNCTIONS = D.LOGIC?.FUNCTIONS ?? {}
const cache = new Map<string, Gen>()

function useGen(file: string | undefined): Gen | undefined {
  const [g, setG] = useState<Gen | undefined>(file ? cache.get(file) : undefined)
  useEffect(() => {
    if (!file) return
    if (cache.has(file)) { setG(cache.get(file)); return }
    let live = true
    GEN[`../logic/gen/${D.id}/${file.replace('.v', '.json')}`]?.().then((x) => { cache.set(file, x); if (live) setG(x) })
    return () => { live = false }
  }, [file])
  return g && g.file === file ? g : undefined
}

/** A value for display: bits as 0/1, small numbers in decimal, wide ones in hex. */
export function fmt(v: bigint | undefined, width: number): string {
  if (v === undefined) return '–'
  if (width === 1) return v ? '1' : '0'
  if (width <= 16) return v.toString()
  return `0x${v.toString(16)}`
}

type Hot = { kind: 'node'; id: string } | { kind: 'net'; from: string; port: string } | { kind: 'frame'; id: string } | null
type HoverFn = (h: Hot, e?: React.PointerEvent) => void

export function LogicView() {
  const block = useApp((s) => s.logicBlock)
  const def = block ? logicOf(D.LOGIC, block) : undefined
  const gen = useGen(def?.file)
  const snap = useSnap()
  const cycle = useApp((s) => s.cycle)
  const pe = useApp((s) => s.pe) ?? 0
  const full = useApp((s) => s.mode === 'full')
  const [loopAt, setLoopAt] = useState<Record<string, number>>({})
  const [hot, setHot] = useState<Hot>(null)
  const [tip, setTip] = useState<{ x: number; y: number } | null>(null)
  const { setView, openCode, selectPe } = useApp.getState()

  const k = def?.focus === 'pe' ? pe : def?.focus === 'row' ? pe >> 3 : def?.focus === 'col' ? pe & 7 : 0
  const vals = useMemo(() => (gen && def ? evaluate(gen as unknown as Schematic, leavesOf(D.LOGIC!, def.file, snap, k), loopAt) : undefined),
    // the snapshot object is reused between cycles: the cycle number is what changes
    [gen, def, snap, cycle, k, loopAt]) // eslint-disable-line react-hooks/exhaustive-deps
  const byId = useMemo(() => new Map((gen?.nodes ?? []).map((n) => [n.id, n])), [gen])
  // a hover belongs to one schematic: forget it when another block's logic opens
  useEffect(() => { setHot(null); setTip(null); setLoopAt({}) }, [def?.file])
  if (!def) return null

  const box = gen ? { x: -40, y: -40, w: gen.w + 80, h: gen.h + 80 } : { x: 0, y: 0, w: 100, h: 100 }
  const describe = (h: Hot): Explanation | null => {
    if (!h || !gen || !vals) return null
    if (h.kind === 'node') { const n = byId.get(h.id); return n ? explainNode(n, vals, def.file) : null }
    if (h.kind === 'net') {
      const src = byId.get(h.from)
      if (!src) return null
      // the net's value as some pin reads it (wired or labelled)
      const reader = gen.nodes.flatMap((n) => n.pins).find((p) => p.ref.k === 'node' && p.ref.id === h.from && (p.ref.port ?? 'out') === h.port)
      if (!reader) return null
      const ref = reader.ref
      const name = (ref.k === 'node' ? ref.name : undefined) ?? src.name
      const width = ref.k === 'node' && ref.slice ? ref.slice[0] - ref.slice[1] + 1 : src.width
      return {
        title: name ?? `output of a ${KIND_NAME[src.kind].toLowerCase()}`, kind: `Wire, ${width} bit${width > 1 ? 's' : ''}`,
        body: (name && D.meaning(name)) || `Carries the result of line ${src.line}.`, formula: src.kind === 'in' || src.kind === 'reg' ? undefined : src.text,
        rows: [{ label: 'Now', value: fmt(vals.ref(ref), width) }],
      }
    }
    const f = gen.frames.find((x) => x.id === h.id)
    if (!f) return null
    if (f.loop) return { title: 'A loop, drawn once', kind: def.file, body: `${f.label}. Click to see its lines.`, rows: [] }
    const fg = FUNCTIONS[def.file]?.[f.fn]
    const [a, b] = frameLines(gen, f.fn)
    return { title: fg?.title ?? f.label, kind: `Function group · ${def.file} lines ${a}–${b}`, body: `${fg?.about ?? ''} Click to see these lines.`,
      formula: fg?.signals.join(', '), rows: [] }
  }
  const hover: HoverFn = (h, e) => {
    setHot(h)
    setTip(h && e ? { x: e.clientX, y: e.clientY } : null)
    if (full) { const x = describe(h); useApp.getState().setHover(x ? { key: `lg:${JSON.stringify(h)}`, make: () => x } : null) }
  }

  return (
    <div className="substrate flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-sub-800 bg-sub-950/90 px-4 py-2">
        <button onClick={() => setView('overview')} className="rounded-md border border-sub-700 px-2.5 py-1 text-[12.5px] text-sub-200 hover:border-sub-400">← Block diagram</button>
        <h2 className="text-[14px] font-semibold text-sub-100">{def.title}: logic</h2>
        <span className="font-mono text-[11.5px] text-sub-400">{def.file} · {def.instance(k)}</span>
        {def.focus && <FocusPicker focus={def.focus} pe={pe} selectPe={selectPe} />}
        {gen?.loops.map((l) => <LoopPicker key={l.v} l={l} at={loopAt[l.v] ?? l.from} set={(v) => setLoopAt({ ...loopAt, [l.v]: v })} />)}
        <button onClick={() => openCode({ file: def.file })} className="ml-auto rounded-md border border-sub-700 px-2.5 py-1 font-mono text-[12px] text-sub-200 hover:border-sub-400">{'</>'} {def.file}</button>
      </div>
      <Legend />
      <div className="relative min-h-0 flex-1">
        {gen && vals ? (
          <ZoomSvg key={def.file} box={box} maxIn={10} onBackground={() => hover(null)}>
            <Frames gen={gen} hot={hot} hover={hover} file={def.file} />
            <Wires gen={gen} vals={vals} byId={byId} hot={hot} hover={hover} />
            {gen.nodes.map((n) => <Node key={n.id} n={n} vals={vals} hot={hot?.kind === 'node' && hot.id === n.id} net={hot?.kind === 'net' ? `${hot.from}@${hot.port}` : null} hover={hover} file={def.file} srcWidth={(id) => byId.get(id)?.width ?? 1} />)}
          </ZoomSvg>
        ) : <p className="p-6 text-[13px] text-sub-400">Loading the schematic…</p>}
        {hot && tip && createPortal(<Tip x={tip.x} y={tip.y} ex={describe(hot)} />, document.body)}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------- pickers and legend
function FocusPicker({ focus, pe, selectPe }: { focus: 'pe' | 'row' | 'col'; pe: number; selectPe: (n: number) => void }) {
  const sel = (v: number, on: (x: number) => void, label: string) => (
    <select value={v} onChange={(e) => on(+e.target.value)} aria-label={label} className="rounded border border-sub-700 bg-sub-950 px-1 font-mono text-sub-100">
      {Array.from({ length: 8 }, (_, i) => <option key={i} value={i}>{i}</option>)}
    </select>
  )
  return (
    <label className="flex items-center gap-1.5 text-[12.5px] text-sub-300">
      {focus === 'pe' ? 'PE row' : focus === 'row' ? 'Feeder of row' : 'Rescaler of column'}
      {focus !== 'col' && sel(pe >> 3, (r) => selectPe(r * 8 + (pe & 7)), 'Row')}
      {focus === 'pe' && 'column'}
      {focus !== 'row' && sel(pe & 7, (c) => selectPe((pe & ~7) + c), 'Column')}
    </label>
  )
}

function LoopPicker({ l, at, set }: { l: Loop; at: number; set: (v: number) => void }) {
  return (
    <label className="flex items-center gap-1.5 text-[12.5px] text-sub-300">
      Loop index {l.v}
      <select value={at} onChange={(e) => set(+e.target.value)} className="rounded border border-sub-700 bg-sub-950 px-1 font-mono text-sub-100">
        {Array.from({ length: l.to - l.from + 1 }, (_, i) => <option key={i} value={l.from + i}>{l.from + i}</option>)}
      </select>
    </label>
  )
}

function Legend() {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-sub-900 px-4 py-1.5 text-[11.5px] text-sub-400">
      <span>Drawn from the code, statement by statement. Hover anything for its line of code; click to open it.</span>
      <span><span className="font-mono text-dp">12</span> value now</span>
      <span><span className="font-mono text-ctl">→ 13</span> after the clock edge</span>
      <span><span className="inline-block h-0.5 w-5 bg-ctl align-middle" /> 1-bit wire at 1</span>
      <span><span className="inline-block h-[3px] w-5 bg-dp align-middle" /> bus, non-zero</span>
      <span>trapezoid = mux (select from below)</span>
      <span><span className="text-ctl">keep x</span> = register holds its value</span>
      <span>● wires join</span>
    </div>
  )
}

// ---------------------------------------------------------------------------- frames, wires, elements
/** The first and last code line of a function group's elements. */
function frameLines(gen: Gen, fn: number): [number, number] {
  const fileOf = gen.file
  const lines = gen.nodes.filter((n) => n.kind !== 'in' && n.kind !== 'out' && FUNCTIONS[fileOf]?.[fn]?.signals.includes(n.owner ?? '')).map((n) => n.line)
  return lines.length ? [Math.min(...lines), Math.max(...lines)] : [1, 1]
}

const Frames = memo(function Frames({ gen, hot, hover, file }: { gen: Gen; hot: Hot; hover: HoverFn; file: string }) {
  return (
    <g>
      {gen.frames.map((f) => {
        const isHot = hot?.kind === 'frame' && hot.id === f.id
        const open = (e: React.MouseEvent) => {
          e.stopPropagation()
          const [a, b] = frameLines(gen, f.fn)
          useApp.getState().openCode({ file, line: a, range: [a, b] })
        }
        if (f.loop) return (
          <g key={f.id}>
            <rect x={f.x} y={f.y} width={f.w} height={f.h} rx={8} fill="#45c4e608" stroke={isHot ? '#a7b0d6' : '#45c4e655'} strokeDasharray="6 4" pointerEvents="none" />
            <text x={f.x + 12} y={f.y + 18} className="cursor-pointer select-none" style={{ fontSize: 10.5, fontFamily: 'IBM Plex Mono, monospace' }}
              fill={isHot ? '#e4e8f7' : '#45c4e6'} onPointerEnter={(e) => hover({ kind: 'frame', id: f.id }, e)} onPointerLeave={() => hover(null)} onClick={open}>{f.label}</text>
          </g>
        )
        // a function group: a dashed, lightly tinted box with its name
        const tint = FRAME_TINTS[f.fn % FRAME_TINTS.length]
        return (
          <g key={f.id}>
            <rect x={f.x} y={f.y} width={f.w} height={f.h} rx={12} fill={`${tint}0d`} stroke={isHot ? '#e4e8f7' : `${tint}88`}
              strokeWidth={isHot ? 1.8 : 1.3} strokeDasharray="8 5" pointerEvents="none" />
            <text x={f.x + 16} y={f.y + 27} className="cursor-pointer select-none" style={{ fontSize: 16.5, fontWeight: 600, fontFamily: 'IBM Plex Sans, sans-serif' }}
              fill={isHot ? '#f2f5ff' : tint} onPointerEnter={(e) => hover({ kind: 'frame', id: f.id }, e)} onPointerLeave={() => hover(null)} onClick={open}>
              {f.label}
            </text>
          </g>
        )
      })}
    </g>
  )
})

/** Frame colours, one per group in turn: calm, and distinct from the wire colours. */
const FRAME_TINTS = ['#a78bfa', '#5fcf8c', '#e7a83c', '#d46ba8', '#7dd3fc', '#f0abfc']

function Wires({ gen, vals, byId, hot, hover }: { gen: Gen; vals: Values; byId: Map<string, GNode>; hot: Hot; hover: HoverFn }) {
  return (
    <g>
      {gen.edges.map((e, i) => {
        const src = byId.get(e.from)!
        const ref = byId.get(e.to)!.pins[e.pin].ref
        const v = vals.ref(ref)
        const width = ref.k === 'node' && ref.slice ? ref.slice[0] - ref.slice[1] + 1 : src.width
        const isHot = hot?.kind === 'net' && hot.from === e.from && hot.port === e.port
        return <Wire key={i} e={e} width={width} lit={!!v} value={e.label ? fmt(v, width) : ''} hot={isHot} hover={hover} />
      })}
    </g>
  )
}

const Wire = memo(function Wire({ e, width, lit, value, hot, hover }: { e: GEdge; width: number; lit: boolean; value: string; hot: boolean; hover: HoverFn }) {
  const d = e.points.map((p, k) => `${k ? 'L' : 'M'}${p[0]},${p[1]}`).join(' ')
  const bus = width > 1
  const color = hot ? '#f2f5ff' : lit ? (bus ? 'var(--color-dp)' : 'var(--color-ctl)') : '#55619a'
  const sw = (bus ? 2.3 : 1.2) + (hot ? 0.8 : 0)
  const net: Hot = { kind: 'net', from: e.from, port: e.port }
  return (
    <g>
      <path d={d} fill="none" stroke={color} strokeWidth={sw} strokeLinejoin="round" pointerEvents="none" />
      {e.junctions.map(([x, y], k) => <circle key={k} cx={x} cy={y} r={2.8} fill={color} pointerEvents="none" />)}
      {e.label && (
        <text x={e.label.x} y={e.label.y + 9} className="select-none" style={{ fontSize: 10, fontFamily: 'IBM Plex Mono, monospace' }} pointerEvents="none">
          <tspan fill={hot ? '#f2f5ff' : '#a7b0d6'}>{e.label.text}</tspan>
          {value && <tspan dx={5} fill={lit ? 'var(--color-dp)' : '#6e7aab'}>{value}</tspan>}
        </text>
      )}
      <path d={d} fill="none" stroke="transparent" strokeWidth={8} className="cursor-pointer"
        onPointerEnter={(ev) => hover(net, ev)} onPointerMove={(ev) => hover(net, ev)} onPointerLeave={() => hover(null)} />
    </g>
  )
})

function Node({ n, vals, hot, net, hover, file, srcWidth }: { n: GNode; vals: Values; hot: boolean; net: string | null; hover: HoverFn; file: string; srcWidth: (id: string) => number }) {
  const v = vals.node(n.id)
  const next = n.kind === 'reg' ? vals.next(n) : undefined
  const changes = n.kind === 'reg' && next !== undefined && next !== v
  let chosen: number | undefined
  if (n.kind === 'mux') { const s = vals.ref(n.pins[0].ref); chosen = s === undefined ? undefined : s ? 0 : 1 }
  if (n.kind === 'case') chosen = caseChoice(n, vals)
  const showValue = n.kind === 'reg' || n.kind === 'in' || n.kind === 'out'
  const me: Hot = { kind: 'node', id: n.id }
  return (
    <g>
      <g transform={`translate(${n.x},${n.y})`} className="cursor-pointer"
        onPointerEnter={(e) => hover(me, e)} onPointerMove={(e) => hover(me, e)} onPointerLeave={() => hover(null)}
        onClick={(e) => { e.stopPropagation(); useApp.getState().openCode({ file, line: n.line }) }}>
        <Symbol n={n} value={showValue ? fmt(v, n.width) : undefined} next={changes ? fmt(next, n.width) : null} on={changes} hot={hot} chosen={chosen} />
      </g>
      {/* net labels: a widely read signal is named at each pin that reads it, and at its source */}
      {n.pins.map((p, k) => {
        const pp = n.pinPos[k]
        if (!pp.tag || p.ref.k !== 'node' || pp.lx === undefined) return null
        const id = `${p.ref.id}@${p.ref.port ?? 'out'}`
        const v = vals.ref(p.ref)
        const w = p.ref.slice ? p.ref.slice[0] - p.ref.slice[1] + 1 : srcWidth(p.ref.id)
        return <NetTag key={`t${k}`} x={pp.lx} y={pp.ly!} text={pp.tag} lit={!!v} value={fmt(v, w)} hot={net === id}
          dir="in" hover={(e) => hover(e ? { kind: 'net', from: p.ref.k === 'node' ? p.ref.id : '', port: p.ref.k === 'node' ? p.ref.port ?? 'out' : 'out' } : null, e ?? undefined)} />
      })}
      {Object.entries(n.outPos).map(([o, pp]) => pp.tag && pp.lx !== undefined && (
        <NetTag key={`o${o}`} x={pp.lx} y={pp.ly!} text={n.name ?? ''} lit={!!vals.node(n.id)} value="" hot={net === `${n.id}@${o}`}
          dir="out" hover={(e) => hover(e ? { kind: 'net', from: n.id, port: o } : null, e ?? undefined)} />
      ))}
      {/* constants, loop indices and "keep" next to the pins that have no wire */}
      {n.pins.map((p, k) => {
        const pp = n.pinPos[k]
        if (p.ref.k === 'node' || pp.lx === undefined) return null
        return (
          <text key={k} x={pp.lx} y={pp.ly! + 9} className="select-none" pointerEvents="none"
            style={{ fontSize: 9.5, fontFamily: 'IBM Plex Mono, monospace' }} fill={p.ref.k === 'hold' ? '#e7a83c' : '#a7b0d6'}>
            {pinLabel(p.ref)}
          </text>
        )
      })}
    </g>
  )
}

/** A net label: a small flag with the signal's name (pointing into the pin, or out of the source). */
function NetTag({ x, y, text, lit, value, hot, dir, hover }: { x: number; y: number; text: string; lit: boolean; value: string; hot: boolean; dir: 'in' | 'out'; hover: (e: React.PointerEvent | null) => void }) {
  const w = text.length * 5.6 + 14, h = 14
  const d = dir === 'in' ? `M0,0 H${w - 6} L${w},${h / 2} L${w - 6},${h} H0 z` : `M6,0 H${w} V${h} H6 L0,${h / 2} z`
  return (
    <g transform={`translate(${x},${y})`} className="cursor-pointer" onPointerEnter={(e) => hover(e)} onPointerMove={(e) => hover(e)} onPointerLeave={() => hover(null)}>
      <path d={d} fill={hot ? '#3a4679' : 'var(--color-sub-850)'} stroke={hot ? '#f2f5ff' : lit ? 'var(--color-ctl)' : '#55619a'} strokeWidth={hot ? 1.5 : 1} />
      <text x={dir === 'in' ? 4 : 10} y={10.2} className="select-none" style={{ fontSize: 9.5, fontFamily: 'IBM Plex Mono, monospace' }} fill={hot ? '#f2f5ff' : '#c9d0ee'}>{text}</text>
      {value && dir === 'in' && <text x={-3} y={10.2} textAnchor="end" className="select-none" style={{ fontSize: 9, fontFamily: 'IBM Plex Mono, monospace' }} fill={lit ? 'var(--color-dp)' : '#6e7aab'}>{value}</text>}
    </g>
  )
}

const pinLabel = (r: Ref) => (r.k === 'const' ? r.text : r.k === 'param' ? r.name : r.k === 'hold' ? `keep ${r.reg}` : '')

function caseChoice(n: SNode, vals: Values): number | undefined {
  const s = vals.ref(n.pins[0].ref)
  if (s === undefined) return undefined
  let def: number | undefined
  for (let i = 0; i < n.cases!.length; i++) {
    const c = n.cases![i]
    if (c === null) def = i
    else if (c.some((x) => BigInt(x) === s)) return i
  }
  return def
}

// ---------------------------------------------------------------------------- explanations
function explainNode(n: GNode, vals: Values, file: string): Explanation {
  const v = vals.node(n.id)
  const rows: { label: string; value: string }[] = []
  if (n.kind !== 'sram') rows.push({ label: 'Now', value: fmt(v, n.width) })
  if (n.kind === 'reg') {
    const nx = vals.next(n)
    rows.push({ label: 'After the clock edge', value: nx === v ? `${fmt(nx, n.width)} (unchanged)` : fmt(nx, n.width) })
  }
  n.pins.forEach((p) => {
    if (!p.label || p.ref.k !== 'node') return
    const v = vals.ref(p.ref)
    rows.push({ label: `pin ${p.label}`, value: v === undefined ? '–' : v < 65536n ? v.toString() : `0x${v.toString(16)}` })
  })
  const known = n.name && D.meaning(n.name)
  return { title: n.name ?? n.label, kind: `${KIND_NAME[n.kind]} · line ${n.line} of ${file}`, body: `${n.about}${known ? ` ${known}` : ''}`, formula: n.text, rows }
}

function Tip({ x, y, ex }: { x: number; y: number; ex: Explanation | null }) {
  if (!ex) return null
  return (
    <div className="pointer-events-none fixed z-[1000] w-[330px] rounded-md border border-sub-700 bg-sub-900/97 px-3 py-2 shadow-xl"
      style={{ left: Math.min(x + 16, window.innerWidth - 345), top: Math.min(y + 14, window.innerHeight - 230) }}>
      <div className="font-mono text-[12px] font-semibold text-sub-100">{ex.title}</div>
      <div className="text-[10.5px] text-sub-400">{ex.kind}</div>
      {ex.formula && <pre className="mt-1.5 overflow-hidden whitespace-pre-wrap break-words rounded bg-sub-950 px-2 py-1 font-mono text-[11px] leading-snug text-[#c0caf5]">{ex.formula}</pre>}
      {ex.body && <p className="mt-1.5 text-[11.5px] leading-snug text-sub-200">{ex.body}</p>}
      {ex.rows && ex.rows.length > 0 && (
        <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 font-mono text-[11px]">
          {ex.rows.slice(0, 6).map((r) => (
            <Fragment key={r.label}><dt className="text-sub-400">{r.label}</dt><dd className="text-right text-dp">{r.value}</dd></Fragment>
          ))}
        </dl>
      )}
    </div>
  )
}
