import { useEffect, useRef } from 'react'
import type { EventKind } from '../sim/engine'
import { STATE_NAMES } from '../sim/state'
import { useApp } from '../store'
import { hoverPhase } from '../explain/hovers'

const SPEEDS = [1, 2, 4, 8, 16, 32, 100, 400, 2000]
const PHASE_COLOR = ['#26315f', '#d46ba8', '#b0559a', '#45c4e6', '#5fcf8c', '#e7a83c']

const JUMPS: { label: string; kinds?: EventKind[] }[] = [
  { label: 'Any event' },
  { label: 'Phase change', kinds: ['phase', 'accept', 'done'] },
  { label: 'Tile start', kinds: ['tile_start'] },
  { label: 'Tile results', kinds: ['result_out'] },
  { label: 'Output', kinds: ['band_ready', 'first_out', 'done'] },
]

function Btn(p: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  const { label, children, className, ...rest } = p
  return (
    <button title={label} aria-label={label} {...rest}
      className={`grid h-8 min-w-8 place-items-center rounded-md border border-sub-700 bg-sub-900 px-2 text-[13px] text-sub-200 hover:border-sub-400 hover:text-sub-100 disabled:opacity-40 ${className ?? ''}`}>
      {children}
    </button>
  )
}

export function Transport() {
  const { engine, cycle, playing, speed } = useApp()
  const full = useApp((s) => s.mode === 'full')
  const { setCycle, step, setPlaying, setSpeed } = useApp.getState()
  const jumpRef = useRef(0)
  const kinds = () => JUMPS[jumpRef.current].kinds

  // playback
  useEffect(() => {
    if (!playing) return
    let raf = 0, last = performance.now(), acc = 0
    const loop = (t: number) => {
      acc += ((t - last) / 1000) * useApp.getState().speed
      last = t
      if (acc >= 1) {
        const n = Math.floor(acc)
        acc -= n
        const s = useApp.getState()
        if (s.cycle >= s.engine.cycles - 1) { s.setPlaying(false); return }
        s.setCycle(s.cycle + n)
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [playing])

  const jump = (dir: 1 | -1) => {
    const e = engine.nextEvent(useApp.getState().cycle, dir, kinds())
    if (e) setCycle(e.cycle)
    else setCycle(dir > 0 ? engine.cycles - 1 : 0)
  }

  // keyboard: space play, arrows step, shift+arrows jump
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest?.('input,select,textarea')) return
      if (e.key === ' ') { e.preventDefault(); setPlaying(!useApp.getState().playing) }
      else if (e.key === 'ArrowRight') { e.preventDefault(); e.shiftKey ? jump(1) : step(1) }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); e.shiftKey ? jump(-1) : step(-1) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const snap = engine.at(cycle)
  const last = engine.nextEvent(cycle + 1, -1)
  const next = engine.nextEvent(cycle, 1, kinds())
  return (
    <div className="flex shrink-0 flex-col gap-2 border-t border-sub-800 bg-sub-900 px-4 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <Btn label="First cycle" onClick={() => setCycle(0)}>⏮</Btn>
        <Btn label="Previous event (Shift + ←)" onClick={() => jump(-1)}>⏪</Btn>
        <Btn label="Back one cycle (←)" onClick={() => step(-1)}>◀</Btn>
        <Btn label={playing ? 'Pause (Space)' : 'Play (Space)'} onClick={() => setPlaying(!playing)}
          className="!min-w-20 !border-dp/60 !text-dp font-medium">{playing ? 'Pause' : 'Play'}</Btn>
        <Btn label="Forward one cycle (→)" onClick={() => step(1)}>▶</Btn>
        <Btn label="Next event (Shift + →)" onClick={() => jump(1)}>⏩</Btn>
        <Btn label="Last cycle" onClick={() => setCycle(engine.cycles - 1)}>⏭</Btn>

        {full && (
          <label className="ml-2 flex items-center gap-1.5 text-[12.5px] text-sub-400">
            Jump to
            <select defaultValue={0} onChange={(e) => (jumpRef.current = +e.target.value)}
              className="rounded-md border border-sub-700 bg-sub-950 px-1.5 py-1 text-[12.5px] text-sub-100">
              {JUMPS.map((j, i) => <option key={j.label} value={i}>{j.label}</option>)}
            </select>
          </label>
        )}
        <label className="flex items-center gap-1.5 text-[12.5px] text-sub-400">
          Speed
          <select value={speed} onChange={(e) => setSpeed(+e.target.value)}
            className="rounded-md border border-sub-700 bg-sub-950 px-1.5 py-1 text-[12.5px] text-sub-100">
            {SPEEDS.map((s) => <option key={s} value={s}>{s} cycles/s</option>)}
          </select>
        </label>

        <div className="ml-auto flex items-baseline gap-3">
          <span onMouseEnter={() => useApp.getState().setHover(hoverPhase)} onMouseLeave={() => useApp.getState().setHover(null)}
            className="cursor-help rounded-md px-2 py-0.5 font-mono text-[12px] font-medium"
            style={{ background: PHASE_COLOR[snap.st.ctrl.state] + '33', color: PHASE_COLOR[snap.st.ctrl.state] === '#26315f' ? '#a7b0d6' : PHASE_COLOR[snap.st.ctrl.state] }}>
            {STATE_NAMES[snap.st.ctrl.state]}
          </span>
          <label className="flex items-baseline gap-1.5 text-[12.5px] text-sub-400">
            Cycle
            <input type="number" value={cycle} min={0} max={engine.cycles - 1} onChange={(e) => setCycle(+e.target.value)}
              className="w-20 rounded-md border border-sub-700 bg-sub-950 px-2 py-0.5 font-mono text-[13px] text-sub-100" />
            <span className="font-mono">of {engine.cycles - 1}</span>
          </label>
        </div>
      </div>
      <Scrubber />
      <div className="flex gap-6 text-[12px] text-sub-400">
        <span className="truncate">Last event: <span className="text-sub-200">{last ? `${last.label} (cycle ${last.cycle})` : 'none yet'}</span></span>
        <span className="truncate">Next: <span className="text-sub-200">{next ? `${next.label} (cycle ${next.cycle})` : 'end of the run'}</span></span>
      </div>
    </div>
  )
}

/** Run timeline: phases as colour bands, events as ticks, the playhead. */
function Scrubber() {
  const engine = useApp((s) => s.engine)
  const cycle = useApp((s) => s.cycle)
  const setCycle = useApp((s) => s.setCycle)
  const cv = useRef<HTMLCanvasElement>(null)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const c = cv.current, el = box.current
    if (!c || !el) return
    const draw = () => {
      const W = el.clientWidth, H = 22, dpr = window.devicePixelRatio || 1
      c.width = W * dpr; c.height = H * dpr; c.style.width = `${W}px`; c.style.height = `${H}px`
      const g = c.getContext('2d')!
      g.scale(dpr, dpr)
      const st = engine.traces.state, n = engine.cycles
      let a = 0
      for (let i = 1; i <= n; i++) {
        if (i === n || st[i] !== st[a]) {
          g.fillStyle = PHASE_COLOR[st[a]] + (st[a] ? 'aa' : '')
          g.fillRect((a / n) * W, 6, Math.max(1, ((i - a) / n) * W), 10)
          a = i
        }
      }
      for (const e of engine.events) {
        if (e.kind === 'tile_start' || e.kind === 'tile_end') continue
        g.fillStyle = e.kind === 'result_out' ? '#e4e8f755' : '#e4e8f7'
        g.fillRect((e.cycle / n) * W, 2, 1, e.kind === 'result_out' ? 4 : 18)
      }
    }
    draw()
    const ro = new ResizeObserver(draw)
    ro.observe(el)
    return () => ro.disconnect()
  }, [engine])

  return (
    <div ref={box} className="relative h-[22px] w-full">
      <canvas ref={cv} className="absolute inset-0" />
      <input type="range" min={0} max={engine.cycles - 1} value={cycle} onChange={(e) => setCycle(+e.target.value)}
        aria-label="Cycle" className="scrub absolute inset-0 w-full cursor-pointer opacity-0" />
      <div className="pointer-events-none absolute -top-0.5 bottom-[-2px] w-[3px] -translate-x-1/2 rounded bg-sub-100 shadow-[0_0_8px_#45c4e6]"
        style={{ left: `${(cycle / Math.max(1, engine.cycles - 1)) * 100}%` }} />
    </div>
  )
}
