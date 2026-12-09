import { arrayJobIndex } from '../jobOf'
import type { Engine } from '../../sim/engine'
import type { Snap as Snapshot } from './state'
import { rescale } from '../../sim/jobs'
import { unCmdTag } from './tags'
import { num } from '../../ui/format'

/** How far the PE is in its tile: products already added, and the one added now (or -1). */
export function termProgress(s: Snapshot, n: number, K: number): { done: number; cur: number } | null {
  const tag = s.st.pe.tag_q[n]
  if (tag < 0) return null
  const t = unCmdTag(tag)
  const v = t.idx - 7
  if (s.st.pe.mac_q[n]) return { done: t.u * K + v, cur: t.u * K + v }
  if (t.idx < 7) return { done: t.u * K, cur: -1 }
  return { done: Math.min(K * K, t.u * K + Math.min(K, v)), cur: -1 }
}

/**
 * The selected PE's output pixel written out: every product of out[r][c] = Σ I·W, lit when
 * already added, orange when added in this cycle; then the rescale to 8 bits, compared with
 * what the chip actually sent.
 */
export function OutputPixel({ n, snap, engine }: { n: number; snap: Snapshot; engine: Engine }) {
  const jn = arrayJobIndex(snap, engine)
  const job = engine.test.jobs[jn]
  const K = job.K, N = job.N, wout = N - K + 1
  const tag = snap.st.pe.tag_q[n]
  if (tag < 0) return <p className="text-[12px] text-sub-400">No tile has reached this PE yet.</p>
  const t = unCmdTag(tag)
  const r = t.r0 + (n >> 3), c = t.c0 + (n & 7)
  if (r >= wout || c >= wout)
    return (
      <p className="text-[12.5px] leading-snug text-sub-300">
        This PE would compute out[{r}][{c}], which is outside the {wout} × {wout} output image. All 64 PEs work in lock-step, so it
        computes anyway; the output writer simply never stores its result.
      </p>
    )
  const prog = termProgress(snap, n, K)!
  const terms: { a: number; w: number; p: number }[] = []
  for (let u = 0; u < K; u++)
    for (let v = 0; v < K; v++) {
      const a = job.image[(r + u) * N + c + v], w = job.kernel[u * K + v]
      terms.push({ a, w, p: a * w })
    }
  const partial = terms.slice(0, prog.done).reduce((x, y) => x + y.p, 0)
  const full = terms.reduce((x, y) => x + y.p, 0)
  const out = rescale(full, job.M, job.s)
  const q = r * wout + c
  const sentWord = engine.outputs[jn][q >> 2]
  const sent = sentWord === undefined ? undefined : (sentWord >>> (8 * (q & 3))) & 255
  const size = Math.max(9, Math.min(28, Math.floor(292 / K)))
  const half = job.s ? 2 ** (job.s - 1) : 0
  return (
    <div className="flex flex-col gap-2">
      <p className="text-[12px] leading-snug text-sub-400">
        out[{r}][{c}] = Σ I[{r}+u][{c}+v] × W[u][v]: {K * K} products, added one per MAC in this order (row by row).
      </p>
      <div className="grid gap-[2px]" style={{ gridTemplateColumns: `repeat(${K}, ${size}px)` }}>
        {terms.map((x, k) => {
          const cur = k === prog.cur, done = k < prog.done
          return (
            <div key={k} title={`I[${r + Math.floor(k / K)}][${c + (k % K)}] × W[${Math.floor(k / K)}][${k % K}] = ${x.a} × ${x.w} = ${x.p}`}
              className="grid place-items-center overflow-hidden rounded-[3px] font-mono"
              style={{
                height: size, fontSize: size >= 24 ? 9 : 7,
                background: cur ? '#ff7a59' : done ? '#45c4e655' : '#141b3a',
                color: cur ? '#0a0f1f' : done ? '#e4e8f7' : '#3a4679',
              }}>
              {size >= 20 ? x.p : ''}
            </div>
          )
        })}
      </div>
      <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 font-mono text-[12px]">
        <dt className="text-sub-400">products added</dt><dd className="text-right text-sub-100">{prog.done} of {K * K}</dd>
        <dt className="text-sub-400">their sum</dt><dd className="text-right text-dp">{num(partial)}</dd>
        <dt className="text-sub-400">acc register</dt><dd className="text-right text-sub-100">{num(snap.st.pe.acc[n])}</dd>
        <dt className="text-sub-400">full sum</dt><dd className="text-right text-sub-100">{num(full)}</dd>
      </dl>
      {prog.done === 0 && snap.st.pe.acc[n] !== 0 && (
        <p className="text-[11.5px] leading-snug text-sub-400">acc still holds the previous tile's sum; the first MAC of this tile starts it again from 0.</p>
      )}
      <p className="rounded-md bg-sub-900 px-2.5 py-1.5 font-mono text-[11.5px] leading-relaxed text-sub-300">
        rescale: ({num(full)} × {job.M} + {num(half)}) ≫ {job.s} = {num(Math.floor((full * job.M + half) / 2 ** job.s))}
        {Math.floor((full * job.M + half) / 2 ** job.s) > 255 ? ' → clamped to 255' : ''}
        <br />
        <span className="text-out">output pixel = {out}</span>
        {sent !== undefined && <span className={sent === out ? 'text-out' : 'text-hot'}>{sent === out ? ', and the chip sent ' + sent : `, but the chip sent ${sent}`}</span>}
      </p>
    </div>
  )
}
