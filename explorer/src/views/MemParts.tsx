// Small pieces of the memory view's unit cards (shared by the designs' own cards).
import { byteOf } from '../memory/layout'

export function Section({ title, children, focus }: { title: string; children: React.ReactNode; focus?: boolean }) {
  return (
    <div className={`mt-2.5 rounded-md border px-2.5 py-2 ${focus ? 'border-ctl/60 bg-ctl/5' : 'border-sub-800'}`}>
      <div className={`mb-1 text-[11px] font-semibold uppercase tracking-wide ${focus ? 'text-ctl' : 'text-sub-400'}`}>{title}</div>
      {children}
    </div>
  )
}
/** A signal: its name and value; lit when it is 1 (or non-zero). */
export function Sig({ name, v, note }: { name: string; v: string | number; note?: string }) {
  const on = v !== 0 && v !== '0' && v !== '–'
  return (
    <div className="flex items-baseline gap-2 font-mono text-[11.5px] leading-[18px]">
      <span className={on ? 'text-sub-100' : 'text-sub-400'}>{name}</span>
      {note && <span className="text-[10.5px] text-sub-500">{note}</span>}
      <span className={`ml-auto ${on ? 'text-dp' : 'text-sub-500'}`}>{v}</span>
    </div>
  )
}
/** Bytes as boxes (a register or a word), with an optional highlight. */
export function Bytes({ vals, labels, hi, color = '#45c4e6', dim }: { vals: (number | null)[]; labels?: string[]; hi?: number[]; color?: string; dim?: boolean }) {
  return (
    <div className="flex gap-1">
      {vals.map((v, i) => (
        <div key={i} className="flex flex-col items-center">
          <div className="flex h-8 w-10 items-center justify-center rounded border font-mono text-[12px]"
            style={{ borderColor: hi?.includes(i) ? color : '#3a4679', background: hi?.includes(i) ? `${color}33` : undefined, color: v === null || dim ? '#3a4679' : '#e4e8f7' }}>
            {v === null ? '·' : v}
          </div>
          {labels && <span className="mt-0.5 font-mono text-[9.5px] text-sub-500">{labels[i]}</span>}
        </div>
      ))}
    </div>
  )
}
export const b4 = (x: number) => [0, 1, 2, 3].map((k) => byteOf(x, k))
export const mask4 = (m: number) => m.toString(2).padStart(4, '0').split('').reverse().join('')

