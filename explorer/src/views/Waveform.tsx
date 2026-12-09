import { useEffect, useRef, useState } from 'react'
import { D } from '../designs/active'
import { useApp } from '../store'
import { hoverSignal } from '../explain/hovers'
import { timed } from '../ui/prof'

const PREFERRED = ['clk', 'rst_n', 'start', 'ready', 'in_valid', 'in_ready', 'in_data', 'state', 'cmd_mac', 'cmd_wi',
  'tok_mac', 'tok_w', 'top_res_valid', 'row_valid', 'words_ready', 'out_valid', 'out_ready', 'out_data', 'words_sent', 'done']
// the preferred rows this design records; a design with other wires fills the rest with its own
const ROWS = (() => {
  const have = D.TRACES.map((t) => t.name)
  const rows = PREFERRED.filter((n) => n === 'clk' || have.includes(n))
  const extra = have.filter((n) => !rows.includes(n))
  const at = rows.indexOf('state') + 1
  rows.splice(at, 0, ...extra.slice(0, Math.max(0, PREFERRED.length - rows.length)))
  return rows
})()
const ROW_H = 20, LABEL_W = 132, HEAD_H = 18
const CHAR_W = 6.02            // width of one character of 10px IBM Plex Mono
const width = (name: string) => (name === 'clk' ? 1 : D.TRACES.find((t) => t.name === name)?.width ?? 1)

export function Waveform() {
  const engine = useApp((s) => s.engine)
  const cycle = useApp((s) => s.cycle)
  const setCycle = useApp((s) => s.setCycle)
  const [ppc, setPpc] = useState(18)         // pixels per cycle
  const wrap = useRef<HTMLDivElement>(null)
  const cv = useRef<HTMLCanvasElement>(null)
  const [w, setW] = useState(800)

  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const ro = new ResizeObserver(() => setW(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const plotW = Math.max(100, w - LABEL_W)
  const visible = plotW / ppc
  const start = Math.max(0, Math.min(engine.cycles - visible, cycle - visible * 0.45))

  useEffect(() => timed('waveform', () => {
    const c = cv.current
    if (!c) return
    const dpr = window.devicePixelRatio || 1
    const H = HEAD_H + ROWS.length * ROW_H + 4
    // resizing a canvas reallocates its bitmap: only when the size really changes
    if (c.width !== Math.round(plotW * dpr) || c.height !== Math.round(H * dpr)) {
      c.width = Math.round(plotW * dpr); c.height = Math.round(H * dpr)
      c.style.width = `${plotW}px`; c.style.height = `${H}px`
    }
    const g = c.getContext('2d')!
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    g.clearRect(0, 0, plotW, H)
    const X = (cy: number) => (cy - start) * ppc
    const c0 = Math.floor(start), c1 = Math.min(engine.cycles, Math.ceil(start + visible) + 1)

    // grid + cycle numbers
    g.font = '10px "IBM Plex Mono", monospace'
    const every = ppc >= 14 ? 5 : ppc >= 6 ? 10 : ppc >= 2 ? 50 : 200
    for (let cy = c0 - (c0 % every); cy < c1; cy += every) {
      g.fillStyle = '#1a2348'; g.fillRect(X(cy), HEAD_H, 1, H)
      g.fillStyle = '#7d88b8'; g.fillText(String(cy), X(cy) + 2, 12)
    }
    // event ticks
    for (const e of engine.events) {
      if (e.cycle < c0 || e.cycle > c1) continue
      g.fillStyle = e.kind === 'phase' || e.kind === 'accept' || e.kind === 'done' ? '#e7a83c' : e.kind.startsWith('tile') ? '#ff7a59' : '#5fcf8c'
      g.fillRect(X(e.cycle), HEAD_H - 4, 2, 4)
    }
    // the current cycle
    g.fillStyle = '#45c4e622'; g.fillRect(X(cycle), HEAD_H, Math.max(2, ppc), H)
    g.fillStyle = '#45c4e6'; g.fillRect(X(cycle), HEAD_H, 1.5, H)

    ROWS.forEach((name, r) => {
      const y0 = HEAD_H + r * ROW_H + 3, y1 = y0 + ROW_H - 6
      const wd = width(name)
      if (name === 'clk') {
        g.strokeStyle = '#7d88b8'; g.lineWidth = 1; g.beginPath()
        for (let cy = c0; cy < c1; cy++) {          // a cycle ends with a rising edge
          g.moveTo(X(cy), y1); g.lineTo(X(cy), y0); g.lineTo(X(cy + 0.5), y0); g.lineTo(X(cy + 0.5), y1); g.lineTo(X(cy + 1), y1)
        }
        g.stroke(); return
      }
      const tr = engine.traces[name]
      if (wd === 1) {
        g.strokeStyle = '#45c4e6'; g.lineWidth = 1.3; g.beginPath()
        for (let cy = c0; cy < c1; cy++) {
          const y = tr[cy] ? y0 : y1
          if (cy === c0) g.moveTo(X(cy), y); else g.lineTo(X(cy), y)
          g.lineTo(X(cy + 1), y)
        }
        g.stroke()
        g.fillStyle = '#45c4e614'
        for (let cy = c0; cy < c1; cy++) if (tr[cy]) g.fillRect(X(cy), y0, ppc, y1 - y0)
        return
      }
      // a bus: one hexagon per stable value
      g.lineWidth = 1
      let cy = c0
      while (cy < c1) {
        let e = cy + 1
        while (e < c1 && tr[e] === tr[cy]) e++
        const a = X(cy), b = X(e), m = Math.min(3, (b - a) / 2), ym = (y0 + y1) / 2
        g.strokeStyle = name === 'state' ? '#e7a83c' : '#5fcf8c'
        g.beginPath()
        g.moveTo(a, ym); g.lineTo(a + m, y0); g.lineTo(b - m, y0); g.lineTo(b, ym); g.lineTo(b - m, y1); g.lineTo(a + m, y1); g.closePath()
        g.stroke()
        const label = name === 'state' ? D.STATE_NAMES[tr[cy]] : wd > 12 ? tr[cy].toString(16).padStart(Math.ceil(wd / 4), '0') : String(tr[cy])
        // the font is monospaced: no need to measure each label
        const fit = Math.floor((b - a - 8) / CHAR_W)
        if (fit >= 2) {
          g.fillStyle = '#e4e8f7'
          g.fillText(label.length > fit ? label.slice(0, fit) : label, a + 5, y1 - 3)
        }
        cy = e
      }
    })
  }), [engine, cycle, ppc, plotW, start, visible])

  const onClick = (e: React.MouseEvent) => {
    const r = cv.current!.getBoundingClientRect()
    setCycle(Math.floor(start + (e.clientX - r.left) / ppc))
  }

  return (
    <section className="flex h-[232px] shrink-0 flex-col border-t border-sub-800 bg-sub-950" aria-label="Waveform">
      <div className="flex items-center gap-3 border-b border-sub-900 px-3 py-1 text-[12px] text-sub-400">
        <span className="font-semibold text-sub-200">Waveform</span>
        <span>Every wire, cycle by cycle, as a logic analyser shows it. Click to move to a cycle.</span>
        <span className="ml-auto">Zoom</span>
        <button className="rounded border border-sub-700 px-2 text-sub-200 hover:border-sub-400" onClick={() => setPpc((p) => Math.max(0.5, p / 1.6))} aria-label="Zoom out">−</button>
        <button className="rounded border border-sub-700 px-2 text-sub-200 hover:border-sub-400" onClick={() => setPpc((p) => Math.min(60, p * 1.6))} aria-label="Zoom in">+</button>
      </div>
      <div ref={wrap} className="flex min-h-0 flex-1 overflow-y-auto">
        <div className="shrink-0 font-mono text-[11.5px] text-sub-300" style={{ width: LABEL_W, paddingTop: HEAD_H }}>
          {ROWS.map((n) => (
            <div key={n} className="flex cursor-help items-center justify-between truncate px-3 hover:bg-sub-900" style={{ height: ROW_H }}
              onMouseEnter={() => useApp.getState().setHover(hoverSignal(n, width(n)))} onMouseLeave={() => useApp.getState().setHover(null)}>
              <span>{n}</span>
              <span className="text-sub-600">{width(n) > 1 ? `[${width(n) - 1}:0]` : ''}</span>
            </div>
          ))}
        </div>
        <canvas ref={cv} onClick={onClick} className="cursor-crosshair" />
      </div>
    </section>
  )
}
