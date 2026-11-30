// =============================================================================
// quiz.ts - "check yourself": predict what the next clock edge does
// =============================================================================
import type { Snapshot } from '../sim/engine'
import { unPosTag } from '../sim/tags'

export interface Question { text: string; answer: number; why: string }

/** A question about the coming edge, built from the live state (null if nothing to ask). */
export function question(s: Snapshot, pe: number | null): Question | null {
  const { st, sig } = s
  // 1. a MAC: the PE's next sum (prefer the selected PE)
  const macs: number[] = []
  for (let n = 0; n < 64; n++) if (st.pe.mac_q[n]) macs.push(n)
  if (macs.length) {
    const n = pe !== null && st.pe.mac_q[pe] ? pe : macs[s.cycle % macs.length]
    const base = st.pe.first_q[n] ? 0 : st.pe.acc[n]
    return {
      text: `PE(${n >> 3}, ${n & 7}) holds x = ${st.pe.x_q[n]}, w = ${st.pe.w_q[n]} and acc = ${st.pe.acc[n]}${st.pe.first_q[n] ? ', and its token is the first MAC of a new tile' : ''}. What is acc after the next edge?`,
      answer: sig.pe_acc_next[n],
      why: `acc ← ${st.pe.first_q[n] ? '0 (first restarts the sum)' : base} + ${st.pe.x_q[n]} × ${st.pe.w_q[n]} = ${sig.pe_acc_next[n]}.`,
    }
  }
  // 2. a shift into the right column: which pixel value arrives?
  for (let i = 0; i < 8; i++)
    if (sig.pe_shift_in[8 * i + 7] && sig.feeder_ptag[i] >= 0) {
      const p = unPosTag(sig.feeder_ptag[i])
      return {
        text: `Row ${i}'s feeder holds the word ${(st.fd.word_q[i] >>> 0).toString(16).padStart(8, '0')} and picks byte (lane) ${st.fd.s2_lane[i]}. Which pixel value enters PE(${i}, 7)? (Lane 0 is the lowest byte.)`,
        answer: sig.feeder_px[i],
        why: `Byte ${st.fd.s2_lane[i]} of the word is ${sig.feeder_px[i]}: pixel I[${p.r}][${p.c}].`,
      }
    }
  // 3. an image write: which bank?
  if (sig.ia_en)
    return {
      text: `The input side writes a word of image row ${st.inp.row}. Which bank of the image RAM gets it (0 or 1)?`,
      answer: sig.ia_bank,
      why: `Bank = row mod 2 = ${st.inp.row} mod 2 = ${sig.ia_bank}. Even rows go to bank 0, odd rows to bank 1.`,
    }
  // 4. a kernel write: which address?
  if (sig.k_wr_en)
    return {
      text: `The input side writes kernel word ${st.inp.k_count}. At which address of the output RAM? (The kernel area starts at 128; word k goes to bank k mod 2.)`,
      answer: sig.k_wr_addr,
      why: `Address = 128 + k / 2 = 128 + ${st.inp.k_count >> 1} = ${sig.k_wr_addr}.`,
    }
  // 5. output words
  if (sig.os_transfer)
    return { text: `The host takes an output word now. How many words will it have taken after this edge?`, answer: sig.words_sent + 1, why: `words_sent goes from ${sig.words_sent} to ${sig.words_sent + 1}.` }
  return null
}
