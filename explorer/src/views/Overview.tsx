import {
  BaseEdge, Background, BackgroundVariant, Controls, Handle, MiniMap, Position, ReactFlow,
  getSmoothStepPath, useOnViewportChange, useReactFlow, type Edge, type EdgeProps, type Node, type NodeProps,
} from '@xyflow/react'
import { memo, useEffect, useMemo, useRef } from 'react'
import { ROLE_COLOR, ROLE_NAME, cableWidth, handshakeState, stripOrder, type Block, type Link, type Side } from '../graph/overview'
import { declLine } from '../data/repo'
import { D } from '../designs/active'
import { CableTip, isOn, showPorts } from './CableTip'
import { WiringToggle } from './Wiring'
import { useApp, useSnap } from '../store'
import { hoverBlock, hoverLink, hoverPorts, hoverWire } from '../explain/hovers'
import { hasLogic } from '../logic/active'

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
            {hasLogic(block.id) && (
              <button title="See the logic inside this block" className="nodrag rounded-md border border-sub-700 px-1.5 py-0.5 text-[11px] text-sub-300 hover:border-sub-400 hover:text-sub-100"
                onClick={(e) => { e.stopPropagation(); useApp.getState().openLogic(block.id) }}>Logic</button>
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

// ---------------------------------------------------------------------------- cables
// One cable per connection, coloured by the block that drives it, a little thicker for more
// bits, with an arrowhead where it arrives and light flowing along it while data moves.
// In its middle a signal strip holds one dot per signal (forward ones, then a divider, then the
// ones going back); a dot is lit while its signal is 1 (or non-zero). Hover a dot for that
// signal, the cable for a compact list; click a dot for its declaration; drag the cable to move it.

const ROLE_OF = (id: string) => D.BLOCKS.find((b) => b.id === id)!.role
const HS_COLOR = { move: 'var(--color-out)', wait: 'var(--color-ctl)', idle: 'var(--color-sub-600)' }
const mix = (c: string, pct: number) => `color-mix(in oklab, ${c} ${pct}%, #141b3a)`


type CableData = { link: Link }

const CableEdge = memo(function CableEdge(p: EdgeProps<Edge<CableData>>) {
  return p.data?.link ? <Cable {...p} /> : null
})

function Cable(p: EdgeProps<Edge<CableData>>) {
  const link = p.data!.link
  const snap = useSnap()
  const zoom = useApp((s) => s.zoomLevel)
  const full = useApp((s) => s.mode === 'full')
  const hovered = useApp((s) => s.selected === `link:${link.id}`)
  const route = useApp((s) => s.routes[link.id])
  const rf = useReactFlow()
  const [path, lx, ly] = getSmoothStepPath({
    ...p, borderRadius: 14, offset: 26,
    centerX: (p.sourceX + p.targetX) / 2 + (route?.dx ?? 0), centerY: (p.sourceY + p.targetY) / 2 + (route?.dy ?? 0),
  })
  const live = link.live(snap)
  const role = ROLE_OF(link.from[0])
  const control = link.kind === 'control'
  const W = cableWidth(link) + (hovered ? 1.2 : 0)
  const color = hovered ? 'var(--color-ctl)' : mix(ROLE_COLOR[role], live ? 88 : control ? 38 : 55)

  // drag the cable to move its route; a press without movement does nothing; double-click resets
  const drag = useRef<{ x: number; y: number; dx: number; dy: number; moved: boolean } | null>(null)
  const onDown = (e: React.PointerEvent) => {
    e.stopPropagation()
    try { (e.target as Element).setPointerCapture(e.pointerId) } catch { /* drag still works while over the cable */ }
    const r = useApp.getState().routes[link.id] ?? { dx: 0, dy: 0 }
    drag.current = { x: e.clientX, y: e.clientY, dx: r.dx, dy: r.dy, moved: false }
  }
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d) return useApp.getState().set({ tip: { link: link.id, wire: null, x: e.clientX, y: e.clientY } })
    const z = rf.getZoom()
    const mx = (e.clientX - d.x) / z, my = (e.clientY - d.y) / z
    if (!d.moved && Math.abs(mx) + Math.abs(my) < 3) return
    d.moved = true
    useApp.getState().set({ tip: null, routes: { ...useApp.getState().routes, [link.id]: { dx: d.dx + mx, dy: d.dy + my } } })
  }
  const onUp = () => { drag.current = null }
  const onDouble = () => {
    const r = { ...useApp.getState().routes }
    delete r[link.id]
    useApp.getState().set({ routes: r })
  }
  // the hovered cable is raised above the blocks and the other cables
  const enter = () => {
    rf.updateEdge(p.id, { zIndex: 1000 })
    useApp.getState().select(`link:${link.id}`)
    if (full) useApp.getState().setHover(hoverLink(link.id))
  }
  const leave = () => {
    rf.updateEdge(p.id, { zIndex: 0 })
    useApp.getState().select(null); useApp.getState().setHover(null); useApp.getState().set({ tip: null })
  }

  return (
    <g>
      <g pointerEvents="none">
        <path d={path} fill="none" markerEnd={`url(#cable-${hovered ? 'hover' : live ? 'live' : role})`}
          style={{ stroke: color, strokeWidth: W, strokeLinecap: 'round', strokeDasharray: control && !live && !hovered ? '5 5' : undefined }} />
        {live && <path d={path} fill="none" className="wire-live" style={{ stroke: '#d7f6ff', strokeWidth: Math.max(1.2, W * 0.45), strokeLinecap: 'round' }} />}
      </g>
      <path d={path} fill="none" stroke="transparent" strokeWidth={Math.max(14, W + 10)} className="nopan cursor-grab" pointerEvents="stroke"
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onDoubleClick={onDouble}
        onPointerEnter={enter} onPointerLeave={leave} />
      <SignalStrip link={link} x={lx} y={ly} snap={snap} showName={zoom >= 1} full={full} />
    </g>
  )
}

/** The pill in the middle of a cable: one dot per signal, lit while the signal is active. */
function SignalStrip({ link, x, y, snap, showName, full }: { link: Link; x: number; y: number; snap: ReturnType<typeof useSnap>; showName: boolean; full: boolean }) {
  const wires = stripOrder(link)
  const nFwd = wires.filter((w) => w.dir !== -1).length
  const hs = link.kind === 'handshake' ? handshakeState(link, snap) : null
  const STEP = 9, R = 3
  const lead = hs ? 16 : 0
  const divider = nFwd < wires.length ? 7 : 0
  const w = lead + wires.length * STEP + divider + 8
  const x0 = x - w / 2
  const cx = (k: number) => x0 + lead + 4 + STEP / 2 + k * STEP + (k >= nFwd ? divider : 0)
  const set = useApp.getState().set
  return (
    <g>
      {showName && (
        <text x={x} y={y - 11} textAnchor="middle" pointerEvents="none" className="select-none font-sans text-[10px]"
          fill="var(--color-sub-300)" style={{ paintOrder: 'stroke', stroke: 'var(--color-sub-950)', strokeWidth: 3.5 }}>{link.label}</text>
      )}
      <rect x={x0} y={y - 7} width={w} height={14} rx={7} fill="var(--color-sub-950)" stroke="var(--color-sub-700)" pointerEvents="none" />
      {hs && <text x={x0 + 10} y={y + 3.6} textAnchor="middle" pointerEvents="none" className="font-mono text-[10px] font-semibold" fill={HS_COLOR[hs]}>⇄</text>}
      {divider > 0 && <line x1={cx(nFwd) - STEP / 2 - divider / 2} y1={y - 4} x2={cx(nFwd) - STEP / 2 - divider / 2} y2={y + 4} stroke="var(--color-sub-600)" pointerEvents="none" />}
      {wires.map((wi, k) => {
        const on = isOn(wi.get(snap))
        const back = k >= nFwd
        return (
          <circle key={wi.name} cx={cx(k)} cy={y} r={R} className="strip-dot nopan cursor-pointer"
            fill={on ? (back ? 'var(--color-out)' : 'var(--color-dp)') : 'var(--color-sub-800)'}
            stroke={on ? 'none' : back ? '#5fcf8c66' : 'var(--color-sub-600)'} strokeWidth={1}
            onPointerEnter={(e) => {
              set({ tip: { link: link.id, wire: wi.name, x: e.clientX, y: e.clientY } })
              if (full) useApp.getState().setHover(hoverWire(link, wi.name))
            }}
            onPointerMove={(e) => set({ tip: { link: link.id, wire: wi.name, x: e.clientX, y: e.clientY } })}
            onPointerLeave={() => { set({ tip: null }); useApp.getState().setHover(null) }}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => { e.stopPropagation(); useApp.getState().openCode({ file: 'conv_accel.v', wireLine: declLine(D, 'conv_accel.v', wi.name) }) }} />
        )
      })}
    </g>
  )
}

/**
 * The connector where a group of wires meets a block: a bar on the block edge, drawn by the block
 * itself so it sits above every wire. Hover it for the instance's port names; click it for the code.
 */
function PortConnector({ h, live }: { h: BlockData['handles'][number]; live: boolean }) {
  const linkId = h.id.slice(0, -2)
  const end: 'from' | 'to' = h.id.endsWith('-s') ? 'from' : 'to'
  const link = D.LINKS.find((l) => l.id === linkId)!
  const span = cableWidth(link) + 10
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

/** Arrowheads for the cables, one per colour, fixed size. */
function Markers() {
  const roles = ['ctl', 'mem', 'dp', 'out', 'io'] as const
  const m = (id: string, fill: string) => (
    <marker key={id} id={id} viewBox="0 0 10 10" refX="7" refY="5" markerWidth="11" markerHeight="11" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
      <path d="M0,0 L10,5 L0,10 L2.5,5 z" style={{ fill }} />
    </marker>
  )
  return (
    <svg width="0" height="0" className="absolute" aria-hidden>
      <defs>
        {roles.map((r) => m(`cable-${r}`, mix(ROLE_COLOR[r], 60)))}
        {m('cable-live', 'var(--color-dp)')}{m('cable-hover', 'var(--color-ctl)')}
      </defs>
    </svg>
  )
}

const nodeTypes = { block: BlockNode }
const edgeTypes = { cable: CableEdge }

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
    // one cable per connection
    const edges: Edge<CableData>[] = D.LINKS.map((l) => ({
      id: l.id, type: 'cable', source: l.from[0], target: l.to[0],
      sourceHandle: `${l.id}-s`, targetHandle: `${l.id}-t`, data: { link: l }, selectable: false, focusable: false,
    }))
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
      <CableTip />
      <Markers />
      <Legend />
    </div>
  )
}

function Legend() {
  const items: [string, string][] = [
    ['ctl', 'Control'], ['mem', 'SRAM'], ['dp', 'Datapath'], ['out', 'Output path'], ['io', 'Chip ports'],
  ]
  return (
    <div className="pointer-events-none absolute left-4 top-4 flex max-w-[calc(100%-2rem)] flex-wrap items-center gap-x-4 gap-y-1.5 rounded-lg border border-sub-800 bg-sub-950/85 px-3 py-2 text-[12px] text-sub-300 backdrop-blur">
      <span className="border-r border-sub-800 pr-4"><WiringToggle /></span>
      {items.map(([r, n]) => (
        <span key={r} className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: ROLE_COLOR[r as keyof typeof ROLE_COLOR] }} />{n}
        </span>
      ))}
      <span className="flex items-center gap-1.5 border-l border-sub-800 pl-4">
        <svg width="46" height="14" aria-hidden>
          <rect x="1" y="1" width="44" height="12" rx="6" fill="#0a0f1f" stroke="#26315f" />
          {[0, 1, 2, 3].map((k) => <circle key={k} cx={9 + k * 9} cy="7" r="2.6" fill={k === 1 ? '#45c4e6' : '#1a2348'} stroke={k === 1 ? 'none' : '#3a4679'} />)}
        </svg>
        one dot per signal, lit when active
      </span>
      <span className="flex items-center gap-1.5"><span className="font-mono font-semibold text-out">⇄</span> handshake</span>
      <span className="flex items-center gap-1.5">
        <svg width="26" height="6" aria-hidden><line x1="0" y1="3" x2="26" y2="3" stroke="#d7f6ff" strokeWidth="1.8" strokeDasharray="6 10" /></svg>
        data moving now
      </span>
    </div>
  )
}
