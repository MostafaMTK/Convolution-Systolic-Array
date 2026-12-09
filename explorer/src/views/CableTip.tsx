// The small tooltip next to a hovered cable or signal, and the jump to a link's port lines.
import { createPortal } from 'react-dom'
import { stripOrder, type Link } from '../graph/overview'
import { D } from '../designs/active'
import { portLines } from '../data/repo'
import { useApp, useSnap } from '../store'
import { fmtVal } from '../ui/format'

export const isOn = (v: number | ArrayLike<number>) => (typeof v === 'number' ? v !== 0 : Array.from(v).some(Boolean))

/** The small card next to the mouse: one signal, or the signals of the cable (at most 8 rows). */
export function CableTip() {
  const tip = useApp((s) => s.tip)
  const snap = useSnap()
  if (!tip) return null
  const l = D.LINKS.find((x) => x.id === tip.link)
  if (!l) return null
  const left = Math.min(tip.x + 14, window.innerWidth - 270), top = Math.min(tip.y + 12, window.innerHeight - 200)
  const box = 'pointer-events-none fixed z-[1000] rounded-md border border-sub-700 bg-sub-900/95 shadow-lg backdrop-blur'
  if (tip.wire) {
    const w = l.wires.find((x) => x.name === tip.wire)!
    return createPortal(
      <div className={`${box} max-w-[260px] px-2 py-1`} style={{ left, top }}>
        <div className="font-mono text-[11.5px]">
          <span className="text-sub-100">{w.name}</span>{w.width > 1 && <span className="text-sub-600">[{w.width - 1}:0]</span>}
          <span className="ml-2 text-dp">{fmtVal(w.get(snap), w.width)}</span>
        </div>
        {D.meaning(w.name) && <div className="mt-0.5 text-[11px] leading-snug text-sub-400">{D.meaning(w.name)}</div>}
      </div>,
      document.body,
    )
  }
  const wires = stripOrder(l)
  const rows = wires.slice(0, 8)
  return createPortal(
    <div className={`${box} w-[250px] px-2.5 py-1.5`} style={{ left, top }}>
      <div className="mb-1 text-[11.5px] font-semibold text-sub-100">{l.label} <span className="font-normal text-sub-400">{wires.length} signal{wires.length > 1 ? 's' : ''}</span></div>
      {rows.map((w) => {
        const v = w.get(snap)
        return (
          <div key={w.name} className="flex items-center gap-1.5 font-mono text-[11px] leading-[17px]">
            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${isOn(v) ? (w.dir === -1 ? 'bg-out' : 'bg-dp') : 'bg-sub-700'}`} />
            <span className="truncate text-sub-200">{w.dir === -1 ? '← ' : ''}{w.name}</span>
            <span className="ml-auto truncate pl-2 text-sub-400">{fmtVal(v, w.width)}</span>
          </div>
        )
      })}
      {wires.length > 8 && <div className="mt-0.5 text-[11px] text-sub-400">and {wires.length - 8} more: hover the dots</div>}
    </div>,
    document.body,
  )
}

/** Opens conv_accel.v at the lines where this block connects the wires of a link. */
export function showPorts(link: Link, end: 'from' | 'to', only?: string) {
  const blockId = link[end][0]
  const block = D.BLOCKS.find((b) => b.id === blockId)!
  const hit = portLines(D, blockId, only ? [only] : link.wires.map((w) => w.name))
  if (!hit) return
  const isPort = blockId === 'host_in' || blockId === 'host_out'
  const where = isPort ? 'the port list of module conv_accel' : `instance ${block.instance.split(' ')[0]} (${block.module})`
  const what = hit.lines.length
    ? `${block.title}: ${only ? `${only} connects` : `the “${link.label}” wires connect`} in ${where}, line${hit.lines.length > 1 ? 's' : ''} ${hit.lines.join(', ')}.`
    : `${block.title}: no line of ${where} names these wires.`
  const miss = hit.missing.length ? ` Not a port of this block: ${hit.missing.join(', ')}.` : ''
  useApp.getState().openCode({ file: hit.file, lines: hit.lines, range: [hit.from, hit.to], note: what + miss })
}

