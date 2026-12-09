// The base design's memory map: what the shared memory view needs from this design.
import { KERNEL_BASE, traffic } from '../../../memory/layout'
import type { MemoryMap } from '../../../memory/types'
import { CASES } from './cases'

export const MAP: MemoryMap = {
  traffic: (s) => traffic(s, true),
  kernelBase: () => KERNEL_BASE,
  writeWord: (a, s) => (a.who.endsWith('B') ? s.sig.wr_w0 + 1 : s.sig.row_valid ? s.sig.wr_w0 : s.st.wr.pend_word),
  outJob: (s) => ({ base: 0, wout: s.sig.wout, sent: s.sig.words_sent, ready: s.sig.words_ready }),
  absoluteWords: false,
  io: (s) => ({ kernelWords: s.sig.kernel_words, imageWords: s.sig.image_words, n: s.sig.n, outActive: !!s.sig.out_active }),
  CASES,
}
