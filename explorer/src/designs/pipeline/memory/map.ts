// The pipeline design's memory map: base's RAM layout, with two kernel slots, output
// words numbered across jobs in the shared ring, and result writes ahead of kernel writes.
import { KERNEL_BASE, traffic } from '../../../memory/layout'
import type { MemoryMap } from '../../../memory/types'
import { CASES } from './cases'
import { OutputUnit } from './OutputUnit'

export const MAP: MemoryMap = {
  traffic: (s) => traffic(s, false),
  kernelBase: (s, who) => KERNEL_BASE + 32 * (who === 'load' ? s.sig.l_slot : s.sig.c_slot),
  writeWord: (a, s) => (a.who.endsWith('B') ? (s.sig.wr_w0 + 1) & 0xffff : s.sig.row_valid ? s.sig.wr_w0 : s.st.wr.pend_word),
  outJob: (s) => ({ base: s.sig.tile_base, wout: s.sig.tile_wout, sent: s.st.os.sent_abs, ready: s.sig.words_ready }),
  absoluteWords: true,
  io: (s) => ({ kernelWords: s.sig.l_kernel_words, imageWords: s.sig.l_image_words, n: s.sig.l_n, outActive: s.st.ctrl.cstate !== 0 || s.st.os.q_count > 0 }),
  CASES,
  units: { output: OutputUnit },
  note: 'Two jobs can be in the chip: one loading (its kernel in the other slot), one computing. Output words are numbered across jobs in the shared ring.',
}
