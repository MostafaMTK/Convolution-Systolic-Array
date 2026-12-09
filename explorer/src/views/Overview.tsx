import {
  BaseEdge, Background, BackgroundVariant, Controls, Handle, MiniMap, Position, ReactFlow,
  getSmoothStepPath, useOnViewportChange, useReactFlow, type Edge, type EdgeProps, type Node, type NodeProps,
} from '@xyflow/react'
import { createPortal } from 'react-dom'
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ROLE_COLOR, ROLE_NAME, bundleSpan, handshakeState, wireLanes, type Block, type Link, type Side, type WireLane } from '../graph/overview'
import { declLine, portLines } from '../data/repo'
import { D } from '../designs/active'
import { useApp, useSnap } from '../store'
import { fmtVal } from '../ui/format'
import { hoverBlock, hoverPorts, hoverWire } from '../explain/hovers'

const POS: Record<Side, Position> = { top: Position.Top, right: Position.Right, bottom: Position.Bottom, left: Position.Left }

type BlockData = { block: Block; handles: { id: string; side: Side; at: number; type: 'source' | 'target' }[] }

// ---------------------------------------------------------------------------- block node
const BlockNode = memo(function BlockNode({ data }: NodeProps<Node<BlockData>>) {
  const { block, handles } = data
  const snap = useSnap()
  const selected = useApp((s) => s.selected === block.id)
  const { openCode, setView } = useApp.getState()
  const busy = block.busy?.(snap) ?? false
  const color = ROLE_COLOR[block.role]
  return (
    <div
      className="group relative h-full w-full rounded-[10px] border bg-sub-900/95 text-left transition-[border-color,box-shadow] duration-150"
      style={{
        borderColor: selected ? color : busy ? `color-mix(in oklab, ${color} 70%, transparent)` : 'var(--color-sub-700)',
        boxShadow: busy ? `0 0 0 1px color-mix(in oklab, ${color} 35%, transparent), 0 0 24px -6px ${color}` : 'none',
      }}
      onDoubleClick={() => block.drill && setView(block.drill)}
      onMouseEnter={() => useApp.getState().setHover(hoverBlock(block.id))}
      onMouseLeave={() => useApp.getState().setHover(null)}
    >
      {handles.map((h) => (
        <Handle key={h.id} id={h.id} type={h.type} position={POS[h.side]} isConnectable={false}
          style={h.side === 'top' || h.side === 'bottom' ? { left: `${h.at * 100}%` } : { top: `${h.at * 100}%` }} />
      ))}
      {handles.map((h) => <PortConnector key={`c-${h.id}`} h={h} live={busy} />)}
      <div className="absolute inset-y-0 left-0 w-[5px] rounded-l-[10px]" style={{ background: color, opacity: busy ? 1 : 0.55 }} />
      <div className="flex h-full flex-col gap-1 py-2.5 pl-4 pr-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="truncate text-[15px] font-semibold leading-tight text-sub-100">{block.title}</div>
            <div className="truncate font-mono text-[11px] text-sub-400">{block.module === 'top-level ports' ? 'ports of conv_accel' : `${block.module}  ${block.instance}`}</div>
          </div>
          <div className="flex shrink-0 gap-1 opacity-70 transition-opacity group-hover:opacity-100">
            {block.file && (
              <button title={`Show ${block.file}`} className="nodrag rounded-md border border-sub-700 px-1.5 py-0.5 font-mono text-[11px] text-sub-300 hover:border-sub-400 hover:text-sub-100"
                onClick={(e) => { e.stopPropagation(); openCode({ file: block.file! }) }}>{'</>'}</button>
            )}
            {block.drill && (
              <button title="Open the array view" className="nodrag rounded-md border px-1.5 py-0.5 text-[11px] font-medium hover:brightness-125"
                style={{ borderColor: color, color }}
                onClick={(e) => { e.stopPropagation(); setView(block.drill!) }}>Open</button>
            )}
          </div>
        </div>
        {block.badge && (
          <div className="mt-auto truncate font-mono text-[11.5px]" style={{ color: busy ? color : 'var(--color-sub-400)' }}>
            {block.badge(snap)}
          </div>
        )}
      </div>
      {block.id === 'pe_array' && <MiniArray />}
      <span className="sr-only">{ROLE_NAME[block.role]}</span>
    </div>
  )
})

/** The 8x8 grid drawn inside the array block: lit where a MAC happens this cycle. */
function MiniArray() {
  const snap = useSnap()
  const cells = []
  for (let n = 0; n < 64; n++) {
    const k = D.miniCell(snap, n)
    const mac = k === 'mac', res = k === 'res', sh = k === 'shift'
    cells.push(
      <div key={n} className="rounded-[3px]"
        style={{ background: mac ? 'var(--color-hot)' : res ? 'var(--color-out)' : sh ? '#45c4e655' : 'var(--color-sub-800)' }} />,
    )
  }
  return <div className="pointer-events-none absolute inset-x-6 bottom-9 top-[68px] grid grid-cols-8 grid-rows-8 gap-[3px]">{cells}</div>
}

// ---------------------------------------------------------------------------- wires
// Every signal of conv_accel.v is its own wire. The wires of one group (the same two blocks)
// run side by side; their look says what they carry:
//   data      a hollow pipe, thicker for more bits; light flows through it when data moves
//   number    a slim lane (addresses, banks, masks, counts)
//   control   a thin line per bit, dashed when 0, bright when 1
// Wires going back point back. Zoomed in, each wire shows its name (and its value further in).
// Hover a wire to explain it, click it for its declaration, drag it to move its group.

const ROLE_OF = (id: string) => D.BLOCKS.find((b) => b.id === id)!.role
const HS_COLOR = { move: 'var(--color-out)', wait: 'var(--color-ctl)', idle: 'var(--color-sub-600)' }
const mix = (c: string, pct: number) => `color-mix(in oklab, ${c} ${pct}%, #141b3a)`

/** Unit vector pointing out of a block side. */
const OUT: Record<Position, [number, number]> = {
  [Position.Right]: [1, 0], [Position.Left]: [-1, 0], [Position.Bottom]: [0, 1], [Position.Top]: [0, -1],
}

/**
 * Endpoints of a wire `o` px beside its group's centre line. The shift is always to the same
 * side of the direction of travel (the travel direction turned by 90°), so the wires of a group
 * stay parallel and nested around the corners of the route.
 */
function laneEnds(p: { sourceX: number; sourceY: number; targetX: number; targetY: number; sourcePosition: Position; targetPosition: Position }, o: number) {
  const [sx, sy] = OUT[p.sourcePosition]
  const [tx0, ty0] = OUT[p.targetPosition]
  const [tx, ty] = [-tx0, -ty0]
  return { ...p, sourceX: p.sourceX - sy * o, sourceY: p.sourceY + sx * o, targetX: p.targetX - ty * o, targetY: p.targetY + tx * o }
}

/** The path of one wire, honouring the group's route if the user moved it. */
function wirePath(p: Parameters<typeof laneEnds>[0], o: number, route?: { dx: number; dy: number }) {
  const e = laneEnds(p, o)
  return getSmoothStepPath({
    ...e, borderRadius: 12, offset: 26,
    centerX: (e.sourceX + e.targetX) / 2 + (route?.dx ?? 0), centerY: (e.sourceY + e.targetY) / 2 + (route?.dy ?? 0),
  })
}

type WireData = { link: Link; lane: WireLane }

/**
 * One signal of conv_accel.v, drawn as its own wire. Hover it for its explanation, click it for
 * its declaration, drag it to move its whole group (double-click puts the group back).
 */
const SignalEdge = memo(function SignalEdge(p: EdgeProps<Edge<WireData>>) {
  return p.data?.lane ? <Signal {...p} /> : null
})

function Signal(p: EdgeProps<Edge<WireData>>) {
  const { link, lane } = p.data!
  const w = lane.wire
  const snap = useSnap()
  const zoom = useApp((s) => s.zoomLevel)
  const key = `wire:${link.id}:${w.name}`
  const hovered = useApp((s) => s.selected === key)
  const route = useApp((s) => s.routes[link.id])
  const rf = useReactFlow()
  const [path] = wirePath(p, lane.offset, route)
  const v = w.get(snap)
  const live = lane.kind === 'ctl' ? (typeof v === 'number' ? v !== 0 : Array.from(v).some(Boolean)) : link.live(snap)
  const back = w.dir === -1
  const role = ROLE_OF(back ? link.to[0] : link.from[0])

  // the wire's name, placed along it (staggered between the wires of a group), when there is room
  const vis = useRef<SVGPathElement>(null)
  const [label, setLabel] = useState<{ x: number; y: number } | null>(null)
  const text = zoom >= 2 ? `${w.name} = ${fmtVal(v, w.width)}` : w.name
  useLayoutEffect(() => {
    const el = vis.current
    if (!el || zoom < 1) return setLabel(null)
    const L = el.getTotalLength()
    const room = (0.7 * L) / lane.n
    if (room < Math.min(text.length, 14) * 5.4 + 6 && !hovered) return setLabel(null)
    const pt = el.getPointAtLength(L * (0.15 + (0.7 * (lane.k + 0.5)) / lane.n))
    setLabel({ x: pt.x, y: pt.y })
  }, [path, zoom, lane.k, lane.n, text.length, hovered])

  // drag: move the group's middle segment; a press without movement is a click
  const drag = useRef<{ x: number; y: number; dx: number; dy: number; moved: boolean } | null>(null)
  const onDown = (e: React.PointerEvent) => {
    e.stopPropagation()
    try { (e.target as Element).setPointerCapture(e.pointerId) } catch { /* not a real pointer: drag still works while over the wire */ }
    const r = useApp.getState().routes[link.id] ?? { dx: 0, dy: 0 }
    drag.current = { x: e.clientX, y: e.clientY, dx: r.dx, dy: r.dy, moved: false }
  }
  const onMove = (e: React.PointerEvent) => {
    useApp.getState().set({ tip: { link: link.id, wire: w.name, x: e.clientX, y: e.clientY } })
    const d = drag.current
    if (!d) return
    const z = rf.getZoom()
    const mx = (e.clientX - d.x) / z, my = (e.clientY - d.y) / z
    if (!d.moved && Math.abs(mx) + Math.abs(my) < 3) return
    d.moved = true
    useApp.getState().set({ routes: { ...useApp.getState().routes, [link.id]: { dx: d.dx + mx, dy: d.dy + my } } })
  }
  const onUp = () => {
    const d = drag.current
    drag.current = null
    if (d && !d.moved) useApp.getState().openCode({ file: 'conv_accel.v', wireLine: declLine(D, 'conv_accel.v', w.name) })
  }
  const onDouble = () => {
    const r = { ...useApp.getState().routes }
    delete r[link.id]
    useApp.getState().set({ routes: r })
  }
  // the hovered wire is raised above the blocks and the other wires
  const enter = () => {
    rf.updateEdge(p.id, { zIndex: 1000 })
    useApp.getState().select(key); useApp.getState().setHover(hoverWire(link, w.name))
  }
  const leave = () => {
    rf.updateEdge(p.id, { zIndex: 0 })
    useApp.getState().select(null); useApp.getState().setHover(null); useApp.getState().set({ tip: null })
  }

  const W = lane.width + (hovered ? 1.6 : 0)
  const marker = (kind: 'pipe' | 'line') =>
    kind === 'pipe' ? `url(#pipe-${hovered ? 'hover' : live ? `${role}-live` : role})` : `url(#line-${hovered ? 'hover' : live ? 'live' : 'idle'})`
  const arrow = (m: string) => (back ? { markerStart: m } : { markerEnd: m })
  let body: React.ReactNode
  if (lane.kind === 'data') {
    body = (
      <>
        <path ref={vis} d={path} fill="none" {...arrow(marker('pipe'))}
          style={{ stroke: mix(hovered ? 'var(--color-ctl)' : ROLE_COLOR[role], hovered ? 92 : live ? 85 : 42), strokeWidth: W }} />
        <path d={path} fill="none" style={{ stroke: 'var(--color-sub-900)', strokeWidth: W - 3.2 }} />
        {live && <path d={path} fill="none" className="wire-live" style={{ stroke: '#d7f6ff', strokeWidth: Math.max(1.6, (W - 3.2) * 0.45), strokeLinecap: 'round' }} />}
      </>
    )
  } else {
    const color = hovered ? 'var(--color-ctl)' : live ? 'var(--color-dp)' : lane.kind === 'num' ? 'var(--color-sub-400)' : 'var(--color-sub-600)'
    body = lane.kind === 'num' ? (
      <>
        <path ref={vis} d={path} fill="none" style={{ stroke: color, strokeWidth: W, opacity: live || hovered ? 0.95 : 0.6 }} />
        <path d={path} fill="none" {...arrow(marker('line'))} style={{ stroke: 'var(--color-sub-900)', strokeWidth: Math.max(1, W - 2.2) }} />
      </>
    ) : (
      <path ref={vis} d={path} fill="none" {...arrow(marker('line'))}
        style={{ stroke: color, strokeWidth: hovered ? 2.6 : live ? 1.9 : 1.4, strokeDasharray: live || hovered ? undefined : '3 4' }} />
    )
  }

  const labelColor = hovered ? 'var(--color-ctl)' : live ? 'var(--color-dp)' : 'var(--color-sub-400)'
  return (
    <g>
      <g pointerEvents="none">{body}</g>
      {/* the hit area: a wider invisible stroke along the wire */}
      <path d={path} fill="none" stroke="transparent" strokeWidth={Math.max(8, lane.width + 5)} className="nopan cursor-grab"
        pointerEvents="stroke" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onDoubleClick={onDouble}
        onPointerEnter={enter} onPointerLeave={leave} />
      {label && (
        <text x={label.x} y={label.y - lane.width / 2 - 2.5} textAnchor="middle" pointerEvents="none"
          className="select-none font-mono text-[9px]" fill={labelColor}
          style={{ paintOrder: 'stroke', stroke: 'var(--color-sub-950)', strokeWidth: 3 }}>{text}</text>
      )}
      {lane.k === 0 && <GroupParts p={p} link={link} snap={snap} />}
    </g>
  )
}

/** Drawn once per group: its two connectors and, for a handshake, the ⇄ badge. */
function GroupParts({ p, link, snap }: { p: EdgeProps<Edge<WireData>>; link: Link; snap: ReturnType<typeof useSnap> }) {
  const span = bundleSpan(link)
  const hs = link.kind === 'handshake' ? handshakeState(link, snap) : null
  const live = link.live(snap)
  const [ox, oy] = OUT[p.sourcePosition]
  return (
    <>
      {hs && (
        <g transform={`translate(${p.sourceX + ox * 22 - oy * (span / 2 + 12)},${p.sourceY + oy * 22 + ox * (span / 2 + 12)})`} pointerEvents="none">
          <rect x={-11} y={-8} width={22} height={16} rx={5} fill="var(--color-sub-950)" stroke={HS_COLOR[hs]} />
          <text x={0} y={4} textAnchor="middle" className="font-mono text-[11px] font-semibold" fill={HS_COLOR[hs]}>⇄</text>
        </g>
      )}
    </>
  )
}

/** The small tooltip next to the wire under the mouse (its name and value). */
function WireTip() {
  const tip = useApp((s) => s.tip)
  const snap = useSnap()
  if (!tip) return null
  const l = D.LINKS.find((x) => x.id === tip.link)!
  const w = l.wires.find((x) => x.name === tip.wire)!
  return createPortal(
    <div className="pointer-events-none fixed z-[1000] rounded-md border border-sub-700 bg-sub-900/95 px-2 py-1 font-mono text-[11.5px] shadow-lg"
      style={{ left: tip.x + 14, top: tip.y + 12 }}>
      <span className="text-sub-100">{w.name}</span>
      {w.width > 1 && <span className="text-sub-600">[{w.width - 1}:0]</span>}
      <span className="ml-2 text-dp">{fmtVal(w.get(snap), w.width)}</span>
    </div>,
    document.body,
  )
}

/** Opens conv_accel.v at the lines where this block connects the wires of a link. */
function showPorts(link: Link, end: 'from' | 'to') {
  const blockId = link[end][0]
  const block = D.BLOCKS.find((b) => b.id === blockId)!
  const hit = portLines(D, blockId, link.wires.map((w) => w.name))
  if (!hit) return
  const isPort = blockId === 'host_in' || blockId === 'host_out'
  const where = isPort ? 'the port list of module conv_accel' : `instance ${block.instance.split(' ')[0]} (${block.module})`
  const what = hit.lines.length
    ? `${block.title}: the “${link.label}” wires connect in ${where}, line${hit.lines.length > 1 ? 's' : ''} ${hit.lines.join(', ')}.`
    : `${block.title}: no line of ${where} names these wires.`
  const miss = hit.missing.length ? ` Not a port of this block: ${hit.missing.join(', ')}.` : ''
  useApp.getState().openCode({ file: hit.file, lines: hit.lines, range: [hit.from, hit.to], note: what + miss })
}

/**
 * The connector where a group of wires meets a block: a bar on the block edge, drawn by the block
 * itself so it sits above every wire. Hover it for the instance's port names; click it for the code.
 */
function PortConnector({ h, live }: { h: BlockData['handles'][number]; live: boolean }) {
  const linkId = h.id.slice(0, -2)
  const end: 'from' | 'to' = h.id.endsWith('-s') ? 'from' : 'to'
  const link = D.LINKS.find((l) => l.id === linkId)!
  const span = bundleSpan(link) + 8
  const role = ROLE_OF(link[end][0])
  const pos: React.CSSProperties =
    h.side === 'left' ? { left: -7, top: `${h.at * 100}%`, width: 6, height: span, transform: 'translateY(-50%)' }
    : h.side === 'right' ? { right: -7, top: `${h.at * 100}%`, width: 6, height: span, transform: 'translateY(-50%)' }
    : h.side === 'top' ? { top: -7, left: `${h.at * 100}%`, height: 6, width: span, transform: 'translateX(-50%)' }
    : { bottom: -7, left: `${h.at * 100}%`, height: 6, width: span, transform: 'translateX(-50%)' }
  return (
    <button type="button" aria-label={`Ports of ${link.label} at this block`}
      className="nodrag nopan port-connector absolute z-30 cursor-pointer rounded-[2px] border-0 p-0"
      style={{ ...pos, background: live ? ROLE_COLOR[role] : mix(ROLE_COLOR[role], 70) }}
      onClick={(e) => { e.stopPropagation(); showPorts(link, end) }}
      onMouseEnter={() => useApp.getState().setHover(hoverPorts(link, end))}
      onMouseLeave={() => useApp.getState().setHover(null)} />
  )
}

/** Keeps the store's coarse zoom level in step with the canvas (so edges re-render rarely). */
function ZoomWatcher() {
  const rf = useReactFlow()
  const level = (z: number): 0 | 1 | 2 => (z >= 1.05 ? 2 : z >= 0.5 ? 1 : 0)
  const apply = (z: number) => { const l = level(z); if (useApp.getState().zoomLevel !== l) useApp.getState().set({ zoomLevel: l }) }
  useOnViewportChange({ onChange: (v) => apply(v.zoom) })
  useEffect(() => { apply(rf.getZoom()) }) // eslint-disable-line react-hooks/exhaustive-deps
  return null
}

/** Arrowheads: notched chevrons that scale with the pipe, small arrows for control lines. */
function Markers() {
  const roles = ['ctl', 'mem', 'dp', 'out', 'io'] as const
  const chevron = (id: string, fill: string) => (
    <marker key={id} id={id} viewBox="0 0 10 10" refX="6" refY="5" markerWidth="1.7" markerHeight="1.7" orient="auto-start-reverse">
      <path d="M0,0 L10,5 L0,10 L2.6,5 z" style={{ fill }} />
    </marker>
  )
  const arrow = (id: string, fill: string) => (
    <marker key={id} id={id} viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6" markerHeight="6" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
      <path d="M0,0 L10,5 L0,10 z" style={{ fill }} />
    </marker>
  )
  return (
    <svg width="0" height="0" className="absolute" aria-hidden>
      <defs>
        {roles.map((r) => chevron(`pipe-${r}`, mix(ROLE_COLOR[r], 42)))}
        {roles.map((r) => chevron(`pipe-${r}-live`, mix(ROLE_COLOR[r], 85)))}
        {chevron('pipe-hover', mix('var(--color-ctl)', 90))}
        {arrow('line-idle', 'var(--color-sub-600)')}{arrow('line-live', 'var(--color-dp)')}{arrow('line-hover', 'var(--color-ctl)')}
      </defs>
    </svg>
  )
}

const nodeTypes = { block: BlockNode }
const edgeTypes = { wire: SignalEdge }

// ---------------------------------------------------------------------------- the canvas
export function Overview() {
  const { select } = useApp.getState()

  const { nodes, edges } = useMemo(() => {
    const handles = new Map<string, BlockData['handles']>()
    const add = (id: string, h: BlockData['handles'][number]) => handles.set(id, [...(handles.get(id) ?? []), h])
    for (const l of D.LINKS) {
      add(l.from[0], { id: `${l.id}-s`, side: l.from[1], at: l.from[2], type: 'source' })
      add(l.to[0], { id: `${l.id}-t`, side: l.to[1], at: l.to[2], type: 'target' })
    }
    const nodes: Node<BlockData>[] = D.BLOCKS.map((b) => ({
      id: b.id, type: 'block', position: { x: b.x, y: b.y }, width: b.w, height: b.h,
      data: { block: b, handles: handles.get(b.id) ?? [] }, draggable: true, selectable: false,
    }))
    // one edge per signal: the wires of a link share its two handles, side by side
    const edges: Edge<WireData>[] = D.LINKS.flatMap((l) => wireLanes(l).map((lane) => ({
      id: `${l.id}:${lane.wire.name}`, type: 'wire', source: l.from[0], target: l.to[0],
      sourceHandle: `${l.id}-s`, targetHandle: `${l.id}-t`, data: { link: l, lane }, selectable: false, focusable: false,
    })))
    return { nodes, edges }
  }, [])

  const fit = { padding: { top: 0.16, left: 0.04, right: 0.04, bottom: 0.04 } }
  return (
    <div className="substrate relative h-full w-full">
      <ReactFlow
        defaultNodes={nodes} defaultEdges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
        fitView fitViewOptions={fit} onInit={(rf) => setTimeout(() => rf.fitView(fit), 50)} minZoom={0.2} maxZoom={2.5}
        nodesConnectable={false} elementsSelectable={false}
        onNodeClick={(_, n) => select(n.id)}
        onPaneClick={() => select(null)}
      >
        <Background variant={BackgroundVariant.Dots} gap={22} size={1} color="#26315f" />
        <ZoomWatcher />
        <Controls showInteractive={false} position="bottom-left" />
        <MiniMap pannable zoomable position="bottom-right" nodeColor={(n) => ROLE_COLOR[(n.data as BlockData).block.role]}
          maskColor="#0a0f1fcc" nodeBorderRadius={4} />
      </ReactFlow>
      <WireTip />
      <Markers />
      <Legend />
    </div>
  )
}

function Legend() {
  const items: [string, string][] = [
    ['ctl', 'Control'], ['mem', 'SRAM'], ['dp', 'Datapath'], ['out', 'Output path'], ['io', 'Chip ports'],
  ]
  const pipe = (w: number) => (
    <svg width="40" height="16" aria-hidden>
      <line x1={2} y1="8" x2="31" y2="8" stroke="#3d5a7a" strokeWidth={w} />
      <line x1={2} y1="8" x2="31" y2="8" stroke="#0f1530" strokeWidth={w - 3.2} />
      <path d="M30,2 L40,8 L30,14 L32.6,8 z" fill="#3d5a7a" />
    </svg>
  )
  return (
    <div className="pointer-events-none absolute left-4 top-4 flex max-w-[calc(100%-2rem)] flex-wrap items-center gap-x-4 gap-y-1.5 rounded-lg border border-sub-800 bg-sub-950/85 px-3 py-2 text-[12px] text-sub-300 backdrop-blur">
      {items.map(([r, n]) => (
        <span key={r} className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: ROLE_COLOR[r as keyof typeof ROLE_COLOR] }} />{n}
        </span>
      ))}
      <span className="flex items-center gap-1.5 border-l border-sub-800 pl-4">{pipe(10)} data, thicker = more bits</span>
      <span className="flex items-center gap-1.5">
        <svg width="30" height="8" aria-hidden><line x1="0" y1="4" x2="30" y2="4" stroke="#7d88b8" strokeWidth="4.2" opacity="0.6" /><line x1="0" y1="4" x2="30" y2="4" stroke="#0f1530" strokeWidth="1.8" /></svg>
        address, bank, counts
      </span>
      <span className="flex items-center gap-1.5">
        <svg width="26" height="6" aria-hidden><line x1="0" y1="3" x2="26" y2="3" stroke="#3a4679" strokeWidth="1.3" strokeDasharray="3 4" /></svg>
        one control bit (lit when 1)
      </span>
      <span className="flex items-center gap-1.5"><span className="font-mono font-semibold text-out">⇄</span> handshake</span>
      <span className="flex items-center gap-1.5">
        <svg width="26" height="6" aria-hidden><line x1="0" y1="3" x2="26" y2="3" stroke="#d7f6ff" strokeWidth="1.8" strokeDasharray="6 10" /></svg>
        data moving now
      </span>
    </div>
  )
}
