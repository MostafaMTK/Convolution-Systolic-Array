// "Check yourself" for the weight-stationary design.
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
  if (sig.tok_v)
    return { text: `A weight token with tag ${sig.tok_tag} enters the snake. In which snake position does it stop?`, answer: sig.tok_tag, why: 'Each PE takes 1 off the tag; the token stops where the tag is 0.' }
  return null
}
