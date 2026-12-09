// "Check yourself" for the pipeline design: the base questions, with the kernel slot and the
// absolute output word count where they differ.
import { question as baseQuestion, type Question } from '../base/quiz'
import type { Snap as BaseSnap } from '../base/state'
import type { Snap as Snapshot } from './state'

export function question(s: Snapshot, pe: number | null): Question | null {
  const { st, sig } = s
  const q = baseQuestion(s as unknown as BaseSnap, pe)
  if (q && !q.text.startsWith('The input side writes kernel word') && !q.text.startsWith('The host takes')) return q
  if (sig.take)
    return {
      text: `Job ${st.ctrl.l_job + 1} enters COMPUTE now. The jobs before it fill the output ring up to word ${st.ctrl.next_base}, and it has ${sig.t_total} words. Where does the NEXT job's output start?`,
      answer: (st.ctrl.next_base + sig.t_total) & 0xffff,
      why: `next_base ← ${st.ctrl.next_base} + ${sig.t_total} = ${(st.ctrl.next_base + sig.t_total) & 0xffff}: jobs follow each other in the ring without gaps.`,
    }
  if (sig.k_wr_en)
    return {
      text: `The input side writes kernel word ${st.inp.k_count} of a job that uses kernel slot ${sig.l_slot}. At which output-RAM address? (Slot 0 starts at 128, slot 1 at 160; word k goes to bank k mod 2.)`,
      answer: sig.k_wr_addr,
      why: `Address = 128 + 32 × ${sig.l_slot} + ${st.inp.k_count} / 2 = ${sig.k_wr_addr}.`,
    }
  if (sig.os_transfer)
    return {
      text: 'The host takes an output word now. How many words (of all jobs) will it have taken after this edge?',
      answer: (sig.sent_abs + 1) & 0xffff,
      why: `sent_abs goes from ${sig.sent_abs} to ${sig.sent_abs + 1}: the output side counts words of every job together.`,
    }
  return null
}
