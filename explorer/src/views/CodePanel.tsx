import { useEffect, useMemo, useRef, useState } from 'react'
import type { HighlighterCore } from 'shiki/core'
import { D } from '../designs/active'
import { probesByFile, type PlacedProbe } from '../explain/probes'
import { useApp, useSnap } from '../store'
import { timed } from '../ui/prof'

let hl: Promise<HighlighterCore> | null = null
function highlighter() {
  hl ??= (async () => {
    const { createHighlighterCore } = await import('shiki/core')
    const { createJavaScriptRegexEngine } = await import('shiki/engine/javascript')
    return createHighlighterCore({
      themes: [import('@shikijs/themes/tokyo-night')],
      langs: [import('@shikijs/langs/verilog')],
      engine: createJavaScriptRegexEngine(),
    })
  })()
  return hl
}

const RTL = D.RTL
const FILES = Object.keys(RTL).sort()
// the order a reader meets the files in, for the debugger tabs
const TAB_ORDER = D.TAB_ORDER
const short = (f: string) => f.replace('.v', '')

// the panel's width, if the user dragged it (remembered between visits)
const WIDTH_KEY = 'conv-accel-explorer-code-width'
const clampWidth = (w: number) => Math.round(Math.max(300, Math.min(w, window.innerWidth - 320)))
function savedWidth(): number | null {
  try { const w = Number(localStorage.getItem(WIDTH_KEY)); return w > 0 ? clampWidth(w) : null } catch { return null }
}
function saveWidth(w: number | null) {
  try { if (w) localStorage.setItem(WIDTH_KEY, String(w)); else localStorage.removeItem(WIDTH_KEY) } catch { /* not remembered */ }
}

export function CodePanel() {
  const code = useApp((s) => s.code)
  const follow = useApp((s) => s.follow)
  const full = useApp((s) => s.mode === 'full')
  const pe = useApp((s) => s.pe) ?? 0
  const { openCode, setFollow, selectPe, setHover } = useApp.getState()
  const snap = useSnap()
  const [html, setHtml] = useState('')
  const [autoScroll, setAutoScroll] = useState(true)
  const box = useRef<HTMLDivElement>(null)
  const lastLines = useRef('')
  const scrollRaf = useRef(0)
  const file = code?.file ?? 'conv_accel.v'
  const src = RTL[file] ?? ''
  const focus = { pe }
  const focus_ = D.FOCUS.find((f) => f.file === file)

  useEffect(() => {
    let alive = true
    highlighter().then((h) => {
      if (alive) setHtml(h.codeToHtml(src, { lang: 'verilog', theme: 'tokyo-night' }))
    })
    return () => { alive = false }
  }, [src])

  // mark and scroll to the requested line(s)
  useEffect(() => {
    const el = box.current
    if (!el || !html) return
    const lines = el.querySelectorAll<HTMLElement>('.line')
    lines.forEach((l) => l.classList.remove('hl', 'hl-wire', 'hl-port', 'hl-range'))
    if (code?.range) for (let k = code.range[0]; k <= code.range[1]; k++) lines[k - 1]?.classList.add('hl-range')
    for (const k of code?.lines ?? []) lines[k - 1]?.classList.add('hl-port')
    const target = code?.lines?.[0] ?? code?.wireLine ?? code?.line
    if (code?.wireLine) lines[code.wireLine - 1]?.classList.add('hl-wire')
    else if (code?.line) lines[code.line - 1]?.classList.add('hl')
    if (target && lines[target - 1]) lines[target - 1].scrollIntoView({ block: 'center' })
    else if (!follow) el.scrollTop = 0
  }, [html, code]) // eslint-disable-line react-hooks/exhaustive-deps

  // which probes of each file are active this cycle (for the tab dots)
  const all = probesByFile(D)
  const activeIn = (f: string) => (all.get(f) ?? []).filter((p) => p.active(snap, focus))
  const here = follow ? activeIn(file) : []

  // debugger marks: written straight into the highlighted code, every cycle
  useEffect(() => timed('codeMarks', () => {
    const el = box.current
    if (!el || !html) return
    el.querySelectorAll('.dbg-val').forEach((v) => v.remove())
    el.querySelectorAll('.dbg-comb, .dbg-edge').forEach((l) => l.classList.remove('dbg-comb', 'dbg-edge'))
    if (!follow) return
    const lines = el.querySelectorAll<HTMLElement>('.line')
    for (const p of here) {
      const l = lines[p.line - 1]
      if (!l) continue
      l.classList.add(p.kind === 'edge' ? 'dbg-edge' : 'dbg-comb')
      const v = p.values?.(snap, focus)
      if (v) {
        const span = document.createElement('span')
        span.className = 'dbg-val'
        span.textContent = v
        l.appendChild(span)
      }
    }
    // keep an active line in view: only when the set of active lines changed, and measured in
    // the next frame (reading positions right after the writes above would force an extra layout)
    const sig = file + ':' + here.map((p) => p.line).join(',')
    if (autoScroll && here.length && sig !== lastLines.current) {
      lastLines.current = sig
      const first = here[0].line
      cancelAnimationFrame(scrollRaf.current)
      scrollRaf.current = requestAnimationFrame(() => {
        const ls = el.querySelectorAll<HTMLElement>('.line')
        const r = el.getBoundingClientRect()
        const visible = here.some((p) => {
          const b = ls[p.line - 1]?.getBoundingClientRect()
          return b && b.top >= r.top && b.bottom <= r.bottom
        })
        if (!visible) ls[first - 1]?.scrollIntoView({ block: 'center' })
      })
    }
  })) // every render: the cycle, the focus or the file changed

  const jump = () => {
    const first = here[0]
    if (first) box.current?.querySelectorAll<HTMLElement>('.line')[first.line - 1]?.scrollIntoView({ block: 'center' })
  }

  // hovering a probed line explains it in the left column
  const onOver = (e: React.MouseEvent) => {
    const line = (e.target as HTMLElement).closest('.line')
    if (!line || !box.current) return
    const idx = Array.prototype.indexOf.call(box.current.querySelectorAll('.line'), line) + 1
    const p = (all.get(file) ?? []).find((q) => q.line === idx)
    if (!p) return setHover(null)
    setHover({ key: `probe:${file}:${idx}`, make: (s) => probeExplanation(p, s, { pe: useApp.getState().pe ?? 0 }) })
  }

  const lineCount = useMemo(() => src.split('\n').length, [src])
  const [width, setWidth] = useState<number | null>(savedWidth)
  if (!code) return null

  // drag the left edge to resize (remembered); double-click it for the default width
  const resize = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault()
    const el = e.currentTarget
    try { el.setPointerCapture(e.pointerId) } catch { /* synthetic pointer */ }
    const move = (m: PointerEvent) => setWidth(clampWidth(window.innerWidth - m.clientX))
    const up = () => {
      el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up)
      setWidth((w) => { saveWidth(w); return w })
    }
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up)
  }

  return (
    <aside className={`relative flex h-full shrink-0 flex-col border-l border-sub-800 bg-[#1a1b26] ${width ? '' : 'w-[clamp(360px,36vw,640px)]'}`}
      style={width ? { width } : undefined} aria-label="RTL source">
      <div role="separator" aria-orientation="vertical" aria-label="Resize the code panel" title="Drag to resize · double-click for the default width"
        onPointerDown={resize} onDoubleClick={() => { setWidth(null); saveWidth(null) }}
        className="absolute inset-y-0 -left-1 z-20 w-2 cursor-col-resize hover:bg-dp/40 active:bg-dp/60" />
      <div className="flex items-center gap-2 border-b border-sub-800 bg-sub-950 px-3 py-2">
        {!follow && (
          <select value={file} onChange={(e) => openCode({ file: e.target.value })}
            className="rounded-md border border-sub-700 bg-sub-900 px-2 py-1 font-mono text-[12.5px] text-sub-100">
            {FILES.map((f) => <option key={f} value={f}>{D.id}/rtl/{f}</option>)}
          </select>
        )}
        {full && (
          <button onClick={() => setFollow(!follow)} aria-pressed={follow}
            className={`rounded-md border px-2.5 py-1 text-[12.5px] font-medium ${follow ? 'border-hot/70 bg-hot/15 text-hot' : 'border-sub-700 text-sub-300 hover:border-sub-400'}`}>
            {follow ? 'Following the simulation' : 'Follow the simulation'}
          </button>
        )}
        {!follow && <span className="truncate text-[12px] text-sub-400">{lineCount} lines</span>}
        <button className="ml-auto rounded-md px-2 py-1 text-[12.5px] text-sub-300 hover:bg-sub-800 hover:text-sub-100"
          onClick={() => navigator.clipboard?.writeText(src)}>Copy</button>
        <button className="rounded-md px-2 py-1 text-[12.5px] text-sub-300 hover:bg-sub-800 hover:text-sub-100"
          onClick={() => { setFollow(false); openCode(null) }} aria-label="Close the code panel">Close</button>
      </div>

      {follow && (
        <>
          <div className="flex flex-wrap gap-1 border-b border-sub-800 bg-sub-950 px-2 py-1.5" role="tablist" aria-label="RTL files">
            {TAB_ORDER.map((f) => {
              const n = activeIn(f).length
              return (
                <button key={f} role="tab" aria-selected={f === file} onClick={() => openCode({ file: f })}
                  title={n ? `${n} line${n > 1 ? 's' : ''} active this cycle` : 'nothing runs here this cycle'}
                  className={`flex items-center gap-1.5 rounded px-2 py-0.5 font-mono text-[11.5px] ${f === file ? 'bg-sub-800 text-sub-100' : 'text-sub-400 hover:text-sub-100'}`}>
                  <span className={`h-1.5 w-1.5 rounded-full ${n ? 'bg-hot' : 'bg-sub-700'}`} />{short(f)}
                </button>
              )
            })}
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-sub-800 bg-sub-900 px-3 py-1.5 text-[12px] text-sub-300">
            <span><span className="font-mono text-hot">▶</span> runs on the next clock edge</span>
            <span><span className="font-mono text-dp">●</span> true now (combinational)</span>
            {focus_ && (
              <label className="flex items-center gap-1">
                {focus_.label}
                <select value={pe >> 3} onChange={(e) => selectPe(+e.target.value * 8 + (pe & 7))} aria-label="PE row"
                  className="rounded border border-sub-700 bg-sub-950 px-1 font-mono text-sub-100" disabled={!focus_.row}>
                  {Array.from({ length: 8 }, (_, i) => <option key={i} value={i}>{i}</option>)}
                </select>
                {focus_.col && (
                  <select value={pe & 7} onChange={(e) => selectPe((pe & ~7) + +e.target.value)} aria-label="PE column"
                    className="rounded border border-sub-700 bg-sub-950 px-1 font-mono text-sub-100">
                    {Array.from({ length: 8 }, (_, j) => <option key={j} value={j}>{j}</option>)}
                  </select>
                )}
              </label>
            )}
            <label className="ml-auto flex items-center gap-1"><input type="checkbox" checked={autoScroll} onChange={(e) => setAutoScroll(e.target.checked)} /> keep in view</label>
            <button onClick={jump} disabled={!here.length} className="rounded border border-sub-700 px-2 hover:border-sub-400 disabled:opacity-40">Jump to active</button>
          </div>
          {!here.length && (
            <div className="border-b border-sub-800 px-4 py-1.5 text-[12px] text-sub-400">
              Nothing in {file} runs at cycle {snap.cycle}. Files with an orange dot have active lines.
            </div>
          )}
        </>
      )}
      {code.note && !follow && (
        <div className="border-b border-sub-800 bg-sub-900 px-4 py-2 text-[12.5px] leading-snug text-sub-200">{code.note}</div>
      )}
      <div ref={box} onMouseOver={onOver} onMouseLeave={() => setHover(null)}
        className="code min-h-0 flex-1 overflow-auto" dangerouslySetInnerHTML={{ __html: html }} />
    </aside>
  )
}

function probeExplanation(p: PlacedProbe, s: Parameters<PlacedProbe['active']>[0], f: { pe: number }) {
  const on = p.active(s, f)
  return {
    title: `${p.file}, line ${p.line}`,
    kind: p.kind === 'edge' ? 'Clocked: runs on a rising edge' : 'Combinational: follows its inputs at once',
    body: p.why,
    rows: [
      { label: 'This cycle', value: on ? (p.kind === 'edge' ? 'runs on the coming edge' : 'true now') : 'not active' },
      ...(on && p.values ? [{ label: 'Values', value: p.values(s, f) }] : []),
    ],
    note: p.kind === 'edge'
      ? 'Lines inside always @(posedge clk) do not happen "now": the register keeps its old value for the whole cycle and takes the new one at the rising edge.'
      : 'assign and always @* describe wires: they change as soon as their inputs change, within the same cycle.',
  }
}
