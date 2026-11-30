import { Fragment, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { GLOSSARY } from '../explain/glossary'

/** A glossary term: dotted underline, definition on hover or focus. */
export function Term({ id, children }: { id: string; children?: React.ReactNode }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null)
  const ref = useRef<HTMLButtonElement>(null)
  const g = GLOSSARY[id]
  if (!g) return <>{children}</>
  const show = () => { const r = ref.current?.getBoundingClientRect(); if (r) setAt({ x: Math.min(r.left, window.innerWidth - 280), y: r.bottom + 4 }) }
  return (
    <>
      <button ref={ref} type="button" onMouseEnter={show} onMouseLeave={() => setAt(null)} onFocus={show} onBlur={() => setAt(null)}
        className="cursor-help underline decoration-sub-400 decoration-dotted underline-offset-[3px]">
        {children ?? g.term}
      </button>
      {at && createPortal(
        <span role="tooltip" className="pointer-events-none fixed z-[1000] block w-[260px] rounded-md border border-sub-700 bg-sub-900 p-2.5 text-[12px] font-normal leading-snug text-sub-200 shadow-xl"
          style={{ left: at.x, top: at.y }}>
          <span className="block font-semibold text-sub-100">{g.term}</span>{g.def}
        </span>,
        document.body,
      )}
    </>
  )
}

// words in running text that link to the glossary (first match of each, longest first)
const LINKS: [RegExp, string][] = [
  [/\bsystolic array\b/i, 'systolic'], [/\boutput-stationary\b/i, 'os'], [/\bback-pressure\b/i, 'backpressure'],
  [/\bvalid\/ready\b/i, 'handshake'], [/\bhandshake\b/i, 'handshake'], [/\bstate machine\b/i, 'fsm'],
  [/\bcircular (output )?buffer\b/i, 'circular'], [/\brow realigner\b/i, 'realigner'], [/\brealign(s|ed)?\b/i, 'realigner'],
  [/\bclock edge\b/i, 'edge'], [/\brising edge\b/i, 'edge'], [/\bcombinational\b/i, 'comb'], [/\bskew\b/i, 'skew'],
  [/\btokens?\b/i, 'token'], [/\btiles?\b/i, 'tile'], [/\bbands?\b/i, 'band'], [/\bbanks?\b/i, 'bank'],
  [/\bMACs?\b/, 'mac'], [/\bPEs?\b/, 'pe'], [/\brescal(e|ers?)\b/i, 'rescale'],
]

/** Running text with its glossary terms made hoverable (each term once). */
export function Linked({ text }: { text: string }) {
  const used = new Set<string>()
  let parts: (string | { id: string; t: string })[] = [text]
  for (const [re, id] of LINKS) {
    if (used.has(id)) continue
    const next: typeof parts = []
    let done = false
    for (const p of parts) {
      if (done || typeof p !== 'string') { next.push(p); continue }
      const m = re.exec(p)
      if (!m) { next.push(p); continue }
      next.push(p.slice(0, m.index), { id, t: m[0] }, p.slice(m.index + m[0].length))
      done = true
      used.add(id)
    }
    parts = next
  }
  return <>{parts.map((p, k) => (typeof p === 'string' ? <Fragment key={k}>{p}</Fragment> : <Term key={k} id={p.id}>{p.t}</Term>))}</>
}
