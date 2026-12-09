// Small parts shared by the Optimizations tab's demos: a frame player (play, step, scrub),
// labelled sliders and toggles, colours and an SVG frame that scales to its box.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ZoomSvg } from '../ui/ZoomSvg'

export const C = {
  fill: '#e7a83c', mac: '#5fcf8c', pad: '#4a5488', idle: '#1b2147', edge: '#2b3566', text: '#dfe6ff', dim: '#8fa0d8',
  pixel: '#45c4e6', weight: '#b0559a', psum: '#5fcf8c', out: '#d46ba8', hot: '#ff7a59', a: '#45c4e6', b: '#d46ba8',
}

/** A frame counter that can play, pause and step; it restarts when `reset` changes. */
export function useFrames(n: number, reset: unknown = 0, fps = 4) {
  const [t, setT] = useState(0)
  const [playing, setPlaying] = useState(false)
  const nRef = useRef(n)
  nRef.current = n
  useEffect(() => { setT(0); setPlaying(false) }, [reset])
  useEffect(() => {
    if (!playing) return
    const id = setInterval(() => {
      setT((x) => {
        if (x + 1 >= nRef.current) { setPlaying(false); return x }
        return x + 1
      })
    }, 1000 / fps)
    return () => clearInterval(id)
  }, [playing, fps])
  const tt = Math.max(0, Math.min(n - 1, t))
  return { t: tt, n, playing, setT, setPlaying }
}
export type Frames = ReturnType<typeof useFrames>

/** Play / step / scrub controls for a frame counter. */
export function Player({ f, label }: { f: Frames; label: string }) {
  const btn = 'flex h-8 min-w-8 items-center justify-center rounded-md border border-sub-700 px-2 text-[13px] text-sub-200 hover:border-sub-400 hover:text-sub-100 disabled:opacity-40'
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button className={btn} onClick={() => { f.setPlaying(false); f.setT(0) }} aria-label="Back to the start" disabled={f.t === 0}>⏮</button>
      <button className={btn} onClick={() => { f.setPlaying(false); f.setT(f.t - 1) }} aria-label="Step back" disabled={f.t === 0}>◀</button>
      <button className={`${btn} min-w-16 font-medium`} onClick={() => { if (f.t >= f.n - 1) f.setT(0); f.setPlaying(!f.playing) }}>{f.playing ? 'Pause' : 'Play'}</button>
      <button className={btn} onClick={() => { f.setPlaying(false); f.setT(f.t + 1) }} aria-label="Step forward" disabled={f.t >= f.n - 1}>▶</button>
      <input type="range" min={0} max={f.n - 1} value={f.t} onChange={(e) => { f.setPlaying(false); f.setT(+e.target.value) }}
        className="min-w-[120px] flex-1 accent-[var(--color-dp)]" aria-label="Frame" />
      <span className="min-w-[9ch] font-mono text-[12px] text-sub-300">{label}</span>
    </div>
  )
}

export function Slider({ label, value, min, max, step = 1, onChange, note }: {
  label: string; value: number; min: number; max: number; step?: number; onChange: (v: number) => void; note?: string
}) {
  return (
    <label className="flex items-center gap-2 text-[12.5px] text-sub-300">
      <span className="w-[5.5ch] font-mono text-sub-100">{label} = {value}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)}
        className="w-36 accent-[var(--color-dp)]" aria-label={label} />
      {note && <span className="text-[11.5px] text-sub-400">{note}</span>}
    </label>
  )
}

export function Toggle({ options, value, onChange }: { options: { id: string; label: string }[]; value: string; onChange: (v: string) => void }) {
  return (
    <div className="inline-flex rounded-lg border border-sub-700 p-0.5" role="radiogroup">
      {options.map((o) => (
        <button key={o.id} role="radio" aria-checked={value === o.id} onClick={() => onChange(o.id)}
          className={`rounded-md px-3 py-1 text-[12.5px] font-medium ${value === o.id ? 'bg-sub-800 text-sub-100' : 'text-sub-400 hover:text-sub-100'}`}>{o.label}</button>
      ))}
    </div>
  )
}

/** An SVG drawing that fills the width at its aspect ratio; wheel zooms, drag pans, like the other views. */
export function Fig({ w, h, children, label, maxH = 420 }: { w: number; h: number; children: ReactNode; label: string; maxH?: number }) {
  return (
    <div className="relative w-full overflow-hidden rounded-md" style={{ aspectRatio: `${w} / ${h}`, maxHeight: maxH }} role="img" aria-label={label}>
      <ZoomSvg box={{ x: 0, y: 0, w, h }} onBackground={() => {}} maxIn={5}>
        <g fontFamily="IBM Plex Mono, monospace">{children}</g>
      </ZoomSvg>
    </div>
  )
}

/** A key of colours under a demo. */
export function Legend({ items }: { items: [string, string][] }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] text-sub-300">
      {items.map(([c, t]) => <span key={t} className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: c }} />{t}</span>)}
    </div>
  )
}

/** A number with its label, for the counters beside a demo. */
export function Stat({ k, v, tone }: { k: string; v: ReactNode; tone?: string }) {
  return (
    <div className="rounded-md border border-sub-800 px-2.5 py-1.5">
      <div className="text-[11px] text-sub-400">{k}</div>
      <div className="font-mono text-[15px] font-semibold" style={{ color: tone ?? 'var(--color-sub-100)' }}>{v}</div>
    </div>
  )
}

export const up4 = (x: number) => Math.ceil(x / 4) * 4
