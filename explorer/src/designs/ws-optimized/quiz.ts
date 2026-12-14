// "Check yourself" for the ws-optimized design.
import type { Question } from '../base/quiz'
import type { Snap as Snapshot } from './state'

export function question(s: Snapshot, pe: number | null): Question | null {
  const { st, sig } = s
  const order = pe === null ? [...Array(64).keys()] : [pe, ...Array(64).keys()]
  for (const S of order)
    if (sig.pe_pv_in[S])
      return {
        text: `A psum of ${sig.pe_p_in[S]} reaches PE ${S}. It keeps weight ${st.pe.w_act[S]} and holds pixel ${st.pe.x_q[S]}. What psum leaves it?`,
        answer: sig.pe_p_next[S],
        why: `p_q = p_in + w_act × x = ${sig.pe_p_in[S]} + ${st.pe.w_act[S]} × ${st.pe.x_q[S]} = ${sig.pe_p_next[S]}.`,
      }
  // a token entering while no swap wave is on the snake: every full shadow register holds this chunk
  const swapping = st.pe.sw_q.some(Boolean) || st.pf.sw || st.pf.d_sw
  if (sig.tok_v && !swapping) {
    let full = 0, moving = 0
    for (let S = 0; S < 64; S++) { full += st.pe.full[S]; moving += st.pe.wv_q[S] }
    return {
      text: `A weight token enters the snake. ${full} PEs already keep a weight of this chunk and ${moving} tokens are still travelling. In which snake position does the new token stop?`,
      answer: full + moving,
      why: `Tokens leave in snake order and each PE keeps the first token that reaches it while its shadow register is free, so token s stops at PE s: ${full} + ${moving} = ${full + moving}.`,
    }
  }
  return null
}
