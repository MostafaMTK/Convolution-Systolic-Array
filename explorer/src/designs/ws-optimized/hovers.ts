// The ws-optimized design's PE hover card. PEs are numbered by snake position S = 8i + p.
import type { Engine } from '../../sim/engine'
import type { Explanation, Hover } from '../../explain/types'
import { num } from '../../ui/format'
import { unPosTag } from '../base/tags'
import { arrayJob } from '../jobOf'
import type { Snap as Snapshot } from './state'

const pix = (t: number) => { if (t < 0) return 'none yet'; const p = unPosTag(t); return `I[${p.r}][${p.c}]` }
const outp = (t: number) => { if (t < 0) return 'none'; const p = unPosTag(t); return `out[${p.r}][${p.c}]` }

/** Kernel weight held by snake position S for chunk ci. */
export function weightAt(S: number, ci: number, K: number): string {
  if (ci < 0) return 'none yet'
  const i = S >> 3, p = S & 7
  const u = (K > 8 && ci & 2 ? 8 : 0) + (K <= 4 ? i & 3 : i), v = (K > 8 && ci & 1 ? 8 : 0) + p
  return u < K && v < K ? `W[${u}][${v}]` : '0 (padding)'
}

export const hoverPe = (S: number): Hover => ({ key: `pe:${S}`, make: (s, e) => peExplain(S, s as unknown as Snapshot, e) })

function peExplain(S: number, s: Snapshot, e: Engine): Explanation {
  const { sig } = s
  const pe = s.st.pe
  const job = arrayJob(s as never, e)
  const i = S >> 3, p = S & 7
  return {
    title: `PE ${S} (row ${i}, snake step ${p})`,
    kind: 'Processing element: keeps a weight, passes pixels and partial sums',
    body: `This PE keeps ${weightAt(S, pe.act_ci[S], job.K)} = ${pe.w_act[S]}. Every cycle it adds w × x to the partial sum passing by and hands it to snake position ${S + 1}${S === 31 ? ' (in split mode the first half ends here)' : ''}; the pixel moves on to the next PE of its row${p === 0 ? ' (it leaves the row here)' : ''}.`,
    rows: [
      { label: 'w_act', value: `${pe.w_act[S]}`, meaning: `the weight in use: ${weightAt(S, pe.act_ci[S], job.K)}` },
      { label: 'w_sh', value: `${pe.w_sh[S]}`, meaning: `the weight of the next chunk: ${weightAt(S, pe.sh_ci[S], job.K)}` },
      { label: 'x_q', value: `${pe.x_q[S]}`, meaning: `the pixel here now: ${pix(pe.x_tag[S])}` },
      { label: 'p_q', value: pe.pv_q[S] ? num(pe.p_q[S]) : 'not a real psum', meaning: `partial sum of ${outp(pe.p_tag[S])}` },
      { label: 'full', value: `${pe.full[S]}`, meaning: pe.full[S] ? 'w_sh holds the next chunk\'s weight: later tokens pass on' : 'w_sh is free: the next token that arrives stays here' },
      { label: 'token', value: pe.wv_q[S] ? `w ${pe.wt_q[S]}, passing on` : 'none', meaning: 'a weight travelling to a PE further down the snake' },
    ],
    formula: `p_next = p_in + w_act × x = ${num(sig.pe_p_in[S])} + ${pe.w_act[S]} × ${pe.x_q[S]} = ${num(sig.pe_p_next[S])}`,
    next: sig.pe_mine[S] ? `The shadow register is free, so the arriving token stays: w_sh becomes ${sig.pe_wt_in[S]}.` : sig.pe_sw_in[S] ? `The swap bit passes: w_act becomes ${pe.w_sh[S]}.` : 'The psum and the pixel move on one PE.',
  }
}
