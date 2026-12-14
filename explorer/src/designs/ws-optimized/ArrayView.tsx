// The ws-optimized array (the weight-stationary snake): 64 PEs on a snake. Psums run along the snake (row 0 from right to
// left, row 1 from left to right, ...); pixels enter each row at its far end and run the other way.
import { useApp, useSnap } from '../../store'
import { ZoomSvg } from '../../ui/ZoomSvg'
import { num } from '../../ui/format'
import { unPosTag } from '../base/tags'
import { arrayJob } from '../jobOf'
import { hoverPe, weightAt } from './hovers'
import { arrayStory } from './story'
import type { Snap } from './state'

const CELL = 78, GAP = 14, STEP = CELL + GAP, GX = 70, GY = 40
const col = (S: number) => { const i = S >> 3, p = S & 7; return i % 2 === 0 ? 7 - p : p }
const cx = (S: number) => GX + col(S) * STEP
const cy = (S: number) => GY + (S >> 3) * STEP
const pos = (t: number) => { if (t < 0) return ''; const p = unPosTag(t); return `${p.r},${p.c}` }

export function ArrayView() {
  const snap = useSnap() as Snap
  const engine = useApp((s) => s.engine)
  const sel = useApp((s) => s.pe)
  const explainOpen = useApp((s) => s.explainOpen)
  const full = useApp((s) => s.mode === 'full')
  const job = arrayJob(snap, engine)
  const { st, sig } = snap
  const pe = st.pe
  const story = arrayStory(snap, job)
  const W = GX * 2 + 8 * STEP, H = GY + 8 * STEP + 30
  let valid = 0
  for (let S = 0; S < 64; S++) valid += pe.pv_q[S]
  return (
    <div className="substrate h-full w-full overflow-auto p-4">
      {!explainOpen && (
        <div className="mb-2 max-w-[78ch] rounded-lg border border-sub-800 bg-sub-950/80 px-4 py-3">
          <div className="text-[15px] font-semibold text-sub-100">{story.title}</div>
          <p className="mt-1 text-[13px] leading-relaxed text-sub-300">{story.body}</p>
        </div>
      )}
      <div className="flex flex-wrap gap-4">
        <div className="relative h-[min(72vh,760px)] min-w-[420px] flex-1 overflow-hidden" role="img" aria-label="The ws-optimized array at the current cycle">
        <ZoomSvg box={{ x: 0, y: 0, w: W, h: H }} onBackground={() => {}} maxIn={5}>
          {/* the snake path */}
          {Array.from({ length: 63 }, (_, S) => {
            const a = S, b = S + 1
            return <line key={`s${S}`} x1={cx(a) + CELL / 2} y1={cy(a) + CELL / 2} x2={cx(b) + CELL / 2} y2={cy(b) + CELL / 2}
              stroke={sig.split && S === 31 ? 'transparent' : '#2b3566'} strokeWidth={6} strokeLinecap="round" />
          })}
          {/* pixel feeders at the far end of each row */}
          {Array.from({ length: 8 }, (_, i) => {
            const S = 8 * i + 7
            const x = i % 2 === 0 ? cx(S) - 54 : cx(S) + CELL + 8
            return (
              <g key={`f${i}`}>
                <rect x={x} y={cy(S) + 18} width={46} height={42} rx={6} fill="#1b2147" stroke="#45c4e6" strokeOpacity={sig.px_rd_en[i] ? 1 : 0.3} />
                <text x={x + 23} y={cy(S) + 36} textAnchor="middle" fontSize={11} fill="#8fa0d8">feed {i}</text>
                <text x={x + 23} y={cy(S) + 52} textAnchor="middle" fontSize={13} fill="#dfe6ff">{sig.feeder_px[i]}</text>
              </g>
            )
          })}
          {Array.from({ length: 64 }, (_, S) => {
            const on = pe.pv_q[S], x = cx(S), y = cy(S)
            const selected = sel === S
            return (
              <g key={S} className="cursor-pointer" onClick={() => useApp.getState().selectPe(selected ? null : S)}
                onMouseEnter={() => useApp.getState().setHover(hoverPe(S))} onMouseLeave={() => useApp.getState().setHover(null)}>
                <rect x={x} y={y} width={CELL} height={CELL} rx={9} fill={on ? (pe.pf_q[S] ? '#173d33' : '#16314a') : '#141a3a'}
                  stroke={selected ? '#e7a83c' : pe.wv_q[S] ? '#b0559a' : on ? '#45c4e6' : '#2b3566'} strokeWidth={selected ? 3 : 1.5} />
                <text x={x + 6} y={y + 15} fontSize={10} fill="#6f7cb3">{S}</text>
                <text x={x + CELL - 6} y={y + 15} fontSize={11} textAnchor="end" fill="#e7a83c">w {pe.w_act[S]}</text>
                <text x={x + CELL / 2} y={y + 40} fontSize={13} textAnchor="middle" fill="#dfe6ff">x {pe.x_q[S]}</text>
                <text x={x + CELL / 2} y={y + 62} fontSize={11} textAnchor="middle" fill={on ? '#5fcf8c' : '#4a5488'}>
                  {on ? num(pe.p_q[S]) : '·'}
                </text>
                <title>{`out ${pos(pe.p_tag[S])}`}</title>
              </g>
            )
          })}
          <text x={GX} y={H - 6} fontSize={12} fill="#8fa0d8">
            {`psums in the snake: ${valid} · leaving at 63: ${sig.out_pv ? num(sig.out_p) + (sig.out_pf ? ' (final)' : ' (partial, to the psum area)') : 'none'}${sig.split ? ` · at 31: ${sig.mid_pv ? num(sig.mid_p) : 'none'}` : ''}`}
          </text>
        </ZoomSvg>
        </div>
        <aside className="w-[300px] shrink-0 space-y-3 text-[12.5px] text-sub-300">
          <section className="rounded-lg border border-sub-800 bg-sub-950/85 p-3">
            <h3 className="text-[13.5px] font-semibold text-sub-100">This job</h3>
            <p>{`N = ${job.N}, K = ${job.K}: ${job.K <= 4 ? 'split mode (two half snakes, 4 output rows per segment)' : job.K > 8 ? 'four kernel chunks per row pair' : 'one chunk, 2 output rows per segment'}.`}</p>
            <p className="mt-1">{`Segment: rows ${st.ctrl.cur_r}..${st.ctrl.cur_r + (sig.split ? 3 : 1)}, chunk ${st.ctrl.cur_ci}, step ${st.ctrl.j}/${sig.seg_len}.`}</p>
          </section>
          {sel !== null && (
            <section className="rounded-lg border border-sub-800 bg-sub-950/85 p-3">
              <h3 className="text-[13.5px] font-semibold text-sub-100">{`PE ${sel}`}</h3>
              <p>{`keeps ${weightAt(sel, pe.act_ci[sel], job.K)} = ${pe.w_act[sel]}; next chunk ${weightAt(sel, pe.sh_ci[sel], job.K)} = ${pe.w_sh[sel]}.`}</p>
              <p className="mt-1">{`p_next = ${num(sig.pe_p_in[sel])} + ${pe.w_act[sel]} × ${pe.x_q[sel]} = ${num(sig.pe_p_next[sel])}`}</p>
            </section>
          )}
          {full && <section className="rounded-lg border border-sub-800 bg-sub-950/85 p-3">
            <h3 className="text-[13.5px] font-semibold text-sub-100">How to read it</h3>
            <p>Each box is a PE: its weight (w, orange), the pixel passing through (x) and the partial sum (green when it belongs to a real output pixel). The dark line is the snake the partial sums follow; pixels come from the feeder at the end of each row and run the other way. A pink border is a weight token passing a PE whose shadow register is already full.</p>
          </section>}
        </aside>
      </div>
    </div>
  )
}
