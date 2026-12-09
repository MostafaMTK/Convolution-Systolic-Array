// "Check yourself" for the base-optimized design.
import { question as baseQuestion, type Question } from '../base/quiz'
import type { Snap as BaseSnap } from '../base/state'
import type { Snap as Snapshot } from './state'

export function question(s: Snapshot, pe: number | null): Question | null {
  const { st, sig } = s
  for (let n = 0; n < 64; n++)
    if (sig.pe_load_in[n] && (pe === null || pe === n || !sig.pe_load_in[pe]))
      return {
        text: `A load token reaches PE(${n >> 3}, ${n & 7}). Its shadow pixel s holds ${st.pe.s_q[n]} and its x holds ${st.pe.x_q[n]}. What is x after the next edge?`,
        answer: st.pe.s_q[n],
        why: `load copies the shadow: x ← s = ${st.pe.s_q[n]}. The new kernel row's window is there in one cycle.`,
      }
  if (sig.k_wr_en)
    return {
      text: `The input side writes kernel word ${sig.k_wr_word}. At which image-RAM address? (The kernel area starts at 192.)`,
      answer: 192 + sig.k_wr_word, why: `Address = 192 + ${sig.k_wr_word}, in both banks.`,
    }
  const q = baseQuestion(s as unknown as BaseSnap, pe)
  return q && !q.text.startsWith('The input side writes kernel word') ? q : null
}
