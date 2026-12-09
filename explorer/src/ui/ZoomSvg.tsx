// A zoomable, pannable SVG canvas, shared by the logic view and the detailed wiring view.
import { useEffect, useRef, useState, type ReactNode } from 'react'

export interface Box { x: number; y: number; w: number; h: number }
const MAX_IN = 6, MAX_OUT = 2

/** An SVG canvas you can zoom (wheel, buttons, +/− keys) and pan (drag); double-click the background to fit. */
export function ZoomSvg({ box, onBackground, children, maxIn = MAX_IN, defs }: {
  box: Box; onBackground: () => void; children: ReactNode; maxIn?: number; defs?: ReactNode
}) {
  const fit = box
  const [vb, setVbState] = useState<Box>(fit)
  const vbRef = useRef(vb)
  const ref = useRef<SVGSVGElement>(null)
  const drag = useRef<{ cx: number; cy: number; vb: Box; moved: boolean } | null>(null)
  const dragged = useRef(false)
  const [panning, setPanning] = useState(false)
  const setVb = (v: Box) => { vbRef.current = v; setVbState(v) }

  /** Screen pixels per SVG unit and the letterbox offset (viewBox uses xMidYMid meet). */
  const geom = (v: Box) => {
    const r = ref.current!.getBoundingClientRect()
    const s = Math.min(r.width / v.w, r.height / v.h)
    return { r, s, ox: (r.width - v.w * s) / 2, oy: (r.height - v.h * s) / 2 }
  }
  /** Zoom by k (>1 = in) keeping the SVG point under (cx, cy) fixed. */
  const zoomAt = (k: number, cx?: number, cy?: number) => {
    const v = vbRef.current
    const nw = Math.min(fit.w * MAX_OUT, Math.max(fit.w / maxIn, v.w / k))
    const f = nw / v.w
    if (f === 1) return
    const { r, s, ox, oy } = geom(v)
    const px = v.x + ((cx ?? r.left + r.width / 2) - r.left - ox) / s
    const py = v.y + ((cy ?? r.top + r.height / 2) - r.top - oy) / s
    setVb({ x: px - (px - v.x) * f, y: py - (py - v.y) * f, w: nw, h: v.h * f })
  }
  // dev only: lets a test or the console set the view, e.g. __setView({x, y, w, h})
  if (import.meta.env.DEV) (window as unknown as { __setView: (v: Box) => void }).__setView = setVb
  const zoomRef = useRef(zoomAt)
  zoomRef.current = zoomAt

  useEffect(() => {
    const el = ref.current!
    // a non-passive listener, so the wheel zooms the drawing instead of scrolling the page
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const d = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY
      zoomRef.current(Math.exp(-d * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX, e.clientY)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t.closest?.('input, select, textarea, [contenteditable]') || e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === '+' || e.key === '=') zoomRef.current(1.25)
      else if (e.key === '-' || e.key === '_') zoomRef.current(0.8)
      else if (e.key === '0') setVb(fit)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const zoom = Math.round((fit.w / vb.w) * 100)
  const btn = 'flex h-7 min-w-7 items-center justify-center px-1.5 text-[13px] text-sub-200 hover:bg-sub-800 hover:text-sub-100'
  return (
    <>
      <svg ref={ref} viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`} className="h-full w-full select-none"
        style={{ cursor: panning ? 'grabbing' : 'grab', touchAction: 'none' }}
        onPointerDown={(e) => { if (e.button === 0) drag.current = { cx: e.clientX, cy: e.clientY, vb: vbRef.current, moved: false } }}
        onPointerMove={(e) => {
          const d = drag.current
          if (!d) return
          const dx = e.clientX - d.cx, dy = e.clientY - d.cy
          if (!d.moved) {
            if (Math.hypot(dx, dy) < 4) return
            d.moved = true
            setPanning(true)
            try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* synthetic pointer */ }
          }
          const { s } = geom(d.vb)
          setVb({ ...d.vb, x: d.vb.x - dx / s, y: d.vb.y - dy / s })
        }}
        onPointerUp={() => { dragged.current = !!drag.current?.moved; drag.current = null; setPanning(false) }}
        onPointerCancel={() => { drag.current = null; setPanning(false) }}
        onClickCapture={(e) => { if (dragged.current) { e.stopPropagation(); dragged.current = false } }}
        onClick={onBackground}
        onDoubleClick={(e) => { if (e.target === e.currentTarget) setVb(fit) }}>
        {defs && <defs>{defs}</defs>}
        {children}
      </svg>
      <div className="absolute bottom-3 left-4 flex items-center overflow-hidden rounded-md border border-sub-700 bg-sub-950/90 shadow-lg backdrop-blur">
        <button onClick={() => zoomAt(0.8)} className={btn} aria-label="Zoom out" title="Zoom out (−)">−</button>
        <button onClick={() => setVb(fit)} className={`${btn} w-14 border-x border-sub-800 font-mono text-[11.5px]`} title="Fit to view (0)">{zoom}%</button>
        <button onClick={() => zoomAt(1.25)} className={btn} aria-label="Zoom in" title="Zoom in (+)">+</button>
        <span className="border-l border-sub-800 px-2 text-[11px] text-sub-400">scroll to zoom · drag to pan</span>
      </div>
    </>
  )
}

