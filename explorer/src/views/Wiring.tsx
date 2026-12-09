// The block diagram with detailed wiring: each block drawn like a chip symbol, every signal a
// labelled pin on its edge and a wire to the pin it connects to. Wires of one connection run
// side by side as a ribbon. See src/graph/wiring.ts for the layout and the geometry.
import { memo, useCallback, useMemo, useRef, useState } from 'react'
import { ROLE_COLOR, type Role } from '../graph/overview'
import { CHAR_W, LABEL_GAP, PITCH, makeWiring, type Offsets, type Pin, type Rect, type WirePath } from '../graph/wiring'
import { declLine } from '../data/repo'
import { D } from '../designs/active'
import { hoverBlock, hoverLink, hoverPorts, hoverWire } from '../explain/hovers'
import { hasLogic } from '../logic/active'
import type { Snapshot } from '../sim/engine'
import { useApp, useSnap } from '../store'
import { ZoomSvg } from '../ui/ZoomSvg'
import { CableTip, isOn, showPorts } from './CableTip'

// the active design's layout
const W = makeWiring(D)
const { DBLOCKS, TITLE_H, TITLE_W, bounds, labelSpot, pinText, pinsOf, rectOf, tagWidth, titleRect, wiresFor } = W
const { BLOCKS, LINKS } = D

const ROLE = Object.fromEntries(BLOCKS.map((b) => [b.id, b.role])) as Record<string, Role>
const mix = (c: string, pct: number) => `color-mix(in oklab, ${c} ${pct}%, #0f1530)`

/** Thin for single bits, thicker for wider buses. */
const strokeOf = (bits: number) => (bits === 1 ? 1.6 : Math.min(5.4, 2 + Math.log2(bits) * 0.45))
/** A 1-bit signal that is 0: clearly visible, but quieter than one that is 1 (amber). */
const IDLE_BIT = '#6e7aab'

/** What is under the mouse: one wire, or a whole link. */
type Hot = { link: string; wire: string | null } | null

/** Which block drives a wire (for its colour): the link's source, or its target for signals going back. */
const driver = (w: WirePath) => (w.wire.dir === -1 ? w.to.block : w.from.block)

/** The wire's points from the sender to the receiver. */
const signalPts = (w: WirePath) => (w.wire.dir === -1 ? [...w.pts].reverse() : w.pts)

const pathD = (pts: [number, number][]) => pts.map((p, k) => `${k ? 'L' : 'M'}${p[0]},${p[1]}`).join(' ')

export function Wiring() {
  const snap = useSnap()
  const pos = useApp((s) => s.wiringPos)
  const wires = useMemo(() => wiresFor(pos), [pos])
  const [hot, setHotState] = useState<Hot>(null)
  const box = useMemo(() => bounds(), [])
  // stable, so the memoized wires and pins re-render only when their own state changes
  const setHot = useCallback((h: Hot, e?: React.PointerEvent) => {
    setHotState(h)
    const st = useApp.getState()
    st.set({ tip: h && e ? { link: h.link, wire: h.wire, x: e.clientX, y: e.clientY } : null })
    if (st.mode !== 'full') return
    const l = h && LINKS.find((x) => x.id === h.link)
    st.setHover(l ? (h!.wire ? hoverWire(l, h!.wire) : hoverLink(l.id)) : null)
  }, [])
  return (
    <div className="substrate relative h-full w-full">
      <ZoomSvg box={box} maxIn={8} onBackground={() => useApp.getState().select(null)}>
        <Ribbons snap={snap} hot={hot} setHot={setHot} wires={wires} pos={pos} />
        {Object.keys(DBLOCKS).map((id) => <DBlock key={id} id={id} snap={snap} hot={hot} setHot={setHot} wires={wires} pos={pos} />)}
        <HotOverlay hot={hot} wires={wires} />
      </ZoomSvg>
      <WiringLegend />
      {hot && <CableTip />}
    </div>
  )
}

type HotProps = { snap: Snapshot; hot: Hot; setHot: (h: Hot, e?: React.PointerEvent) => void }
type LayoutProps = { wires: WirePath[]; pos: Offsets }

// ---------------------------------------------------------------------------- wires
function Ribbons({ snap, hot, setHot, wires, pos }: HotProps & LayoutProps) {
  const spots = useMemo(() => Object.fromEntries(LINKS.map((l) => [l.id, labelSpot(l.id, pos, wires)])), [pos, wires])
  return (
    <g>
      {wires.map((w) => {
        const on = isOn(w.wire.get(snap))
        const isHot = !!hot && hot.link === w.link.id && (hot.wire === null || hot.wire === w.wire.name)
        return <OneWire key={`${w.link.id}:${w.wire.name}`} w={w} on={on} live={on && w.wire.width > 1 && w.link.live(snap)}
          isHot={isHot} setHot={setHot} />
      })}
      {LINKS.map((l) => <RibbonLabel key={l.id} linkId={l.id} {...spots[l.id]} hot={hot} setHot={setHot} />)}
    </g>
  )
}

type WireProps = { w: WirePath; on: boolean; live: boolean; isHot: boolean; setHot: HotProps['setHot'] }

const OneWire = memo(function OneWire({ w, on, live, isHot, setHot }: WireProps) {
  const bits = w.wire.width
  const role = ROLE[driver(w)]
  const color = isHot ? '#f2f5ff'
    : bits === 1 ? (on ? 'var(--color-ctl)' : IDLE_BIT)
    : on ? ROLE_COLOR[role] : mix(ROLE_COLOR[role], 55)
  const pts = signalPts(w)
  const d = pathD(pts)
  const sw = strokeOf(bits) + (isHot ? 0.8 : 0)
  // the arrowhead at the receiving pin, pointing into the block
  const [a, b] = [pts[pts.length - 2], pts[pts.length - 1]]
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
  const ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L
  const ah = 7, aw = bits === 1 ? 3.6 : 4.6
  const arrow = `M${b[0]},${b[1]} L${b[0] - ux * ah - uy * aw},${b[1] - uy * ah + ux * aw} L${b[0] - ux * ah + uy * aw},${b[1] - uy * ah - ux * aw} z`
  // the bus mark: a short slash across the wire near the sender
  const [p0, p1] = [pts[0], pts[1]]
  const L0 = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) || 1
  const vx = (p1[0] - p0[0]) / L0, vy = (p1[1] - p0[1]) / L0
  const t = Math.min(22, L0 / 2)
  const cx = p0[0] + vx * t, cy = p0[1] + vy * t
  return (
    <g>
      <path d={d} fill="none" stroke={color} strokeWidth={sw} strokeLinejoin="round" pointerEvents="none" />
      {live && <path d={d} fill="none" className="wire-live" stroke="#d7f6ff" strokeWidth={Math.max(1, sw * 0.4)} pointerEvents="none" />}
      {bits > 1 && (
        <line x1={cx - vx * 3 - vy * 6} y1={cy - vy * 3 + vx * 6} x2={cx + vx * 3 + vy * 6} y2={cy + vy * 3 - vx * 6}
          stroke={color} strokeWidth={1.3} pointerEvents="none" />
      )}
      <path d={arrow} fill={color} pointerEvents="none" />
      <path d={d} fill="none" stroke="transparent" strokeWidth={PITCH - 4} className="cursor-pointer"
        onPointerEnter={(e) => setHot({ link: w.link.id, wire: w.wire.name }, e)}
        onPointerMove={(e) => useApp.getState().set({ tip: { link: w.link.id, wire: w.wire.name, x: e.clientX, y: e.clientY } })}
        onPointerLeave={() => setHot(null)}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => { e.stopPropagation(); useApp.getState().openCode({ file: 'conv_accel.v', wireLine: declLine(D, 'conv_accel.v', w.wire.name) }) }} />
    </g>
  )
})

/** The link's name beside the longest run of its ribbon; hover it to light the whole ribbon. */
const RibbonLabel = memo(function RibbonLabel({ linkId, x, y, horiz, hot, setHot }: {
  linkId: string; x: number; y: number; horiz: boolean; hot: Hot; setHot: HotProps['setHot']
}) {
  const link = LINKS.find((l) => l.id === linkId)!
  const isHot = hot?.link === linkId
  const text = link.label
  const tw = tagWidth(text)
  return (
    <g transform={`translate(${x},${y})${horiz ? '' : ' rotate(-90)'}`} className="cursor-pointer"
      onPointerEnter={(e) => setHot({ link: linkId, wire: null }, e)}
      onPointerMove={(e) => useApp.getState().set({ tip: { link: linkId, wire: null, x: e.clientX, y: e.clientY } })}
      onPointerLeave={() => setHot(null)}>
      <rect x={-tw / 2} y={-9} width={tw} height={17} rx={8.5} fill="var(--color-sub-950)" stroke={isHot ? 'var(--color-sub-300)' : 'var(--color-sub-700)'} />
      <text textAnchor="middle" y={3.8} className="select-none font-sans" style={{ fontSize: 11 }} fill={isHot ? 'var(--color-sub-100)' : 'var(--color-sub-300)'}>{text}</text>
    </g>
  )
})

/** The hovered wire, drawn again on top of everything so it can be followed through crossings. */
function HotOverlay({ hot, wires }: { hot: Hot; wires: WirePath[] }) {
  if (!hot) return null
  return (
    <g pointerEvents="none">
      {wires.filter((w) => w.link.id === hot.link && (hot.wire === null || hot.wire === w.wire.name)).map((w) => (
        <path key={w.wire.name} d={pathD(w.pts)} fill="none" stroke="#f2f5ff" strokeWidth={strokeOf(w.wire.width) + 0.8} strokeLinejoin="round" />
      ))}
    </g>
  )
}

// ---------------------------------------------------------------------------- blocks
const GRID = 10
const snapTo = (v: number) => Math.round(v / GRID) * GRID

function DBlock({ id, snap, hot, setHot, wires, pos }: { id: string } & HotProps & LayoutProps) {
  const b: Rect = rectOf(id, pos)
  const block = BLOCKS.find((x) => x.id === id)!
  const selected = useApp((s) => s.selected === id)
  const busy = block.busy?.(snap) ?? false
  const color = ROLE_COLOR[block.role]
  const pins = useMemo(() => pinsOf(id, wires), [id, wires])
  const tr = titleRect(id, pos)
  const { openCode, setView, select } = useApp.getState()

  // drag the block to move it; its pins and ribbons follow. A press without movement is a click.
  const drag = useRef<{ x: number; y: number; dx: number; dy: number; scale: number; moved: boolean } | null>(null)
  const dragged = useRef(false)
  const [moving, setMoving] = useState(false)
  const onDown = (e: React.PointerEvent<SVGGElement>) => {
    if (e.button !== 0) return
    e.stopPropagation() // not a pan of the canvas
    const m = e.currentTarget.ownerSVGElement?.getScreenCTM()
    const o = useApp.getState().wiringPos[id] ?? { dx: 0, dy: 0 }
    drag.current = { x: e.clientX, y: e.clientY, dx: o.dx, dy: o.dy, scale: m?.a || 1, moved: false }
  }
  const onMove = (e: React.PointerEvent<SVGGElement>) => {
    const d = drag.current
    if (!d) return
    const mx = (e.clientX - d.x) / d.scale, my = (e.clientY - d.y) / d.scale
    if (!d.moved) {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) return
      d.moved = true
      setMoving(true)
      try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* synthetic pointer */ }
    }
    useApp.getState().moveBlock(id, snapTo(d.dx + mx), snapTo(d.dy + my))
  }
  const onUp = () => {
    const d = drag.current
    drag.current = null
    dragged.current = !!d?.moved
    if (d?.moved) {
      setMoving(false)
      const o = useApp.getState().wiringPos[id] ?? { dx: 0, dy: 0 }
      useApp.getState().moveBlock(id, o.dx, o.dy, true)
    }
  }
  return (
    <g onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
      onClickCapture={(e) => { if (dragged.current) { e.stopPropagation(); dragged.current = false } }}
      style={{ cursor: moving ? 'grabbing' : undefined }}>
      <rect x={b.x} y={b.y} width={b.w} height={b.h} rx={10} fill="var(--color-sub-900)" fillOpacity={0.96}
        stroke={selected ? color : busy ? mix(color, 75) : 'var(--color-sub-700)'} strokeWidth={selected ? 2.2 : busy ? 1.6 : 1.2}
        style={busy ? { filter: `drop-shadow(0 0 10px ${mix(color, 45)})` } : undefined}
        className="cursor-grab"
        onClick={(e) => { e.stopPropagation(); select(id) }}
        onDoubleClick={() => block.drill && setView(block.drill)}
        onPointerEnter={() => useApp.getState().setHover(hoverBlock(id))}
        onPointerLeave={() => useApp.getState().setHover(null)} />
      <rect x={b.x + 1} y={b.y + 12} width={3} height={b.h - 24} rx={1.5} fill={color} opacity={busy ? 1 : 0.5} pointerEvents="none" />
      <foreignObject x={tr.x} y={tr.y} width={TITLE_W} height={TITLE_H}>
        <div className="flex h-full flex-col justify-between" onClick={(e) => { e.stopPropagation(); select(id) }}>
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[15px] font-semibold leading-tight text-sub-100">{block.title}</span>
            <span className="ml-auto flex shrink-0 gap-1">
              {block.file && (
                <button title={`Show ${block.file}`} className="rounded border border-sub-700 px-1 font-mono text-[10.5px] text-sub-300 hover:border-sub-400 hover:text-sub-100"
                  onClick={(e) => { e.stopPropagation(); openCode({ file: block.file! }) }}>{'</>'}</button>
              )}
              {hasLogic(id) && (
                <button title="See the logic inside this block" className="rounded border border-sub-700 px-1 text-[10.5px] text-sub-300 hover:border-sub-400 hover:text-sub-100"
                  onClick={(e) => { e.stopPropagation(); useApp.getState().openLogic(id) }}>Logic</button>
              )}
              {block.drill && (
                <button title="Open the array view" className="rounded border px-1 text-[10.5px] font-medium" style={{ borderColor: color, color }}
                  onClick={(e) => { e.stopPropagation(); setView(block.drill!) }}>Open</button>
              )}
            </span>
          </div>
          <div className="truncate font-mono text-[10.5px] text-sub-400">{block.module === 'top-level ports' ? 'ports of conv_accel' : `${block.module} ${block.instance}`}</div>
          {block.badge && <div className="truncate font-mono text-[11px]" style={{ color: busy ? color : 'var(--color-sub-400)' }}>{block.badge(snap)}</div>}
        </div>
      </foreignObject>
      {id === 'pe_array' && <MiniArray snap={snap} b={b} />}
      {pins.map((p) => {
        const isHot = !!hot && hot.link === p.link.id && (hot.wire === null || hot.wire === p.wire.name)
        return <PinMark key={`${p.link.id}:${p.wire.name}`} p={p} on={isOn(p.wire.get(snap))} isHot={isHot} setHot={setHot} />
      })}
    </g>
  )
}

/** A pin: a tick across the block edge and the signal's name inside the block. */
const PinMark = memo(function PinMark({ p, on, isHot, setHot }: { p: Pin; on: boolean; isHot: boolean; setHot: HotProps['setHot'] }) {
  const text = pinText(p.wire)
  const range = p.wire.width > 1 ? text.slice(p.wire.name.length) : ''
  const horiz = p.side === 'left' || p.side === 'right'
  const len = text.length * CHAR_W
  // the label: horizontal on the left and right edges, vertical (reading upwards) on the top and bottom
  const tx = p.side === 'left' ? p.x + LABEL_GAP : p.side === 'right' ? p.x - LABEL_GAP : p.x + 3.4
  const ty = p.side === 'top' ? p.y + LABEL_GAP + len : p.side === 'bottom' ? p.y - LABEL_GAP : p.y + 3.4
  const anchor = p.side === 'right' ? 'end' : 'start'
  const tick = horiz ? `M${p.x - 4},${p.y} H${p.x + 4}` : `M${p.x},${p.y - 4} V${p.y + 4}`
  const end: 'from' | 'to' = p.block === p.link.from[0] ? 'from' : 'to'
  const fill = isHot ? '#f2f5ff' : on ? 'var(--color-sub-100)' : 'var(--color-sub-400)'
  return (
    <g className="cursor-pointer"
      onPointerEnter={(e) => { setHot({ link: p.link.id, wire: p.wire.name }, e); if (useApp.getState().mode === 'full') useApp.getState().setHover(hoverPorts(p.link, end)) }}
      onPointerMove={(e) => useApp.getState().set({ tip: { link: p.link.id, wire: p.wire.name, x: e.clientX, y: e.clientY } })}
      onPointerLeave={() => setHot(null)}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => { e.stopPropagation(); showPorts(p.link, end, p.wire.name) }}>
      <rect x={horiz ? Math.min(tx, tx - (anchor === 'end' ? len : 0)) - 2 : p.x - 6} y={horiz ? p.y - 6 : Math.min(p.y, ty - len) - 2}
        width={horiz ? len + 4 + LABEL_GAP : 12} height={horiz ? 12 : len + 4 + LABEL_GAP} fill="transparent" />
      <path d={tick} stroke={on ? 'var(--color-sub-100)' : 'var(--color-sub-400)'} strokeWidth={2} />
      <text x={tx} y={ty} textAnchor={anchor} transform={horiz ? undefined : `rotate(-90 ${tx} ${ty})`}
        className="select-none font-mono" style={{ fontSize: 9.5 }} fill={fill}>
        {p.wire.name}{range && <tspan fill={isHot ? '#c9d2f0' : 'var(--color-sub-600)'}>{range}</tspan>}
      </text>
    </g>
  )
})

/** The 8 × 8 grid inside the array block: lit where a MAC happens this cycle. */
function MiniArray({ snap, b }: { snap: Snapshot; b: Rect }) {
  const g = ARRAY_GRID
  const { st } = snap
  const cells = []
  for (let n = 0; n < 64; n++) {
    const i = n >> 3, j = n & 7
    const mac = st.pe.mac_q[n], res = st.pe.res_valid_q[n], sh = st.pe.shift_q[n]
    cells.push(
      <rect key={n} x={b.x + g.x + j * g.step} y={b.y + g.y + i * g.step} width={g.step - 4} height={g.step - 4} rx={3}
        fill={mac ? 'var(--color-hot)' : res ? 'var(--color-out)' : sh ? '#45c4e655' : 'var(--color-sub-800)'} />,
    )
  }
  return <g pointerEvents="none">{cells}</g>
}
/** Where the mini grid sits in the array block (clear of its title and pin labels). */
export const ARRAY_GRID = { x: 40, y: 150, step: 34 }

// ---------------------------------------------------------------------------- legend and switch
export function WiringToggle() {
  const on = useApp((s) => s.wiring)
  return (
    <label className="pointer-events-auto flex cursor-pointer select-none items-center gap-1.5 text-sub-100">
      <input type="checkbox" checked={on} onChange={(e) => useApp.getState().setWiring(e.target.checked)}
        className="h-3.5 w-3.5 cursor-pointer accent-[var(--color-dp)]" />
      Detailed wiring
    </label>
  )
}

function WiringLegend() {
  return (
    <div className="pointer-events-none absolute left-4 top-4 flex max-w-[calc(100%-2rem)] flex-wrap items-center gap-x-4 gap-y-1.5 rounded-lg border border-sub-800 bg-sub-950/85 px-3 py-2 text-[12px] text-sub-300 backdrop-blur">
      <WiringToggle />
      <ResetLayout />
      <span className="flex items-center gap-1.5 border-l border-sub-800 pl-4">
        <svg width="28" height="8" aria-hidden><line x1="0" y1="4" x2="28" y2="4" stroke="var(--color-ctl)" strokeWidth="1.3" /></svg>1-bit signal
      </span>
      <span className="flex items-center gap-1.5">
        <svg width="28" height="12" aria-hidden><line x1="0" y1="6" x2="28" y2="6" stroke="var(--color-dp)" strokeWidth="4" />
          <line x1="9" y1="11" x2="15" y2="1" stroke="var(--color-dp)" strokeWidth="1.3" /></svg>bus (name[n:0] at its pins)
      </span>
      <span className="flex items-center gap-1.5">
        <svg width="16" height="10" aria-hidden><path d="M16,5 L7,0.5 L7,9.5 z" fill="var(--color-sub-300)" /></svg>arrow: where the signal goes
      </span>
      <span>bright = active now</span>
      <span className="text-sub-400">hover a wire or pin for its value · click a pin for its port line · drag a block to move it</span>
    </div>
  )
}

/** Puts every dragged block back in its place. */
function ResetLayout() {
  const moved = useApp((s) => Object.keys(s.wiringPos).length > 0)
  if (!moved) return null
  return (
    <button onClick={() => useApp.getState().resetWiringPos()}
      className="pointer-events-auto rounded-md border border-sub-700 px-2 py-0.5 text-[11.5px] text-sub-200 hover:border-sub-400 hover:text-sub-100">
      Reset layout
    </button>
  )
}
