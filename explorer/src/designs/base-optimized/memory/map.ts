// The base-optimized design's memory map: a ring of 24 image rows and the kernel (at 192,
// the same copy in both banks) in the image RAM; one output macro of 16 output-row slots.
// Its traffic follows image_ram.v's port arbitration (feeder reads first, then the weight
// read on the first free port, then the input side's writes).
import type { Access } from '../../../memory/layout'
import type { MemoryMap, RowLayout } from '../../../memory/types'
import type { Snapshot } from '../../../sim/engine'
import { CASES } from './cases'
import { FeederUnit, OutputUnit, WeightUnit, WriterUnit } from './Units'

const KB = 192, RING = 24, OUT_SLOTS = 16

function traffic(s: Snapshot): Access[] {
  const g = s.sig
  const out: Access[] = []
  for (let bk = 0; bk < 2; bk++) {
    // ---- image RAM, port 0: feeders 0..3 or the bottom feeder, else the weight read, else a write
    const f0 = [0, 1, 2, 3].filter((f) => g.px_rd_en[f] && g.px_rd_bank[f] === bk)
    const bt0 = !!g.bt_rd0_en && g.bt_rd_bank === bk
    if (f0.length) out.push({ unit: 'feeder', ram: 'img', port: 0, bank: bk, addr: g.px_rd_addr[f0[0]], kind: 'read', who: `feeder ${f0.join(', ')}`, feeders: f0 })
    else if (bt0) out.push({ unit: 'feeder', ram: 'img', port: 0, bank: bk, addr: g.bt_rd0_addr, kind: 'read', who: 'bottom feeder (word 1)' })
    else if (g.wt_gnt && !g.wt_port && g.wt_bank === bk) out.push({ unit: 'weight', ram: 'img', port: 0, bank: bk, addr: KB + g.wt_word, kind: 'read', who: 'weight read' })
    else if (g.k_wr_en) out.push({ unit: 'input', ram: 'img', port: 0, bank: bk, addr: KB + g.k_wr_word, kind: 'write', mask: 15, data: g.k_wr_data >>> 0, who: 'kernel word (both banks)' })
    else if (g.ia_en && g.ia_bank === bk) out.push({ unit: 'input', ram: 'img', port: 0, bank: bk, addr: g.ia_addr, kind: 'write', mask: g.ia_mask, data: g.ia_data >>> 0, who: 'write channel A' })
    else if (g.ib_en && g.ib_bank === bk) out.push({ unit: 'input', ram: 'img', port: 0, bank: bk, addr: g.ib_addr, kind: 'write', mask: g.ib_mask, data: g.ib_data >>> 0, who: 'write channel B (pending word)' })
    // ---- port 1: feeders 4..7 or the bottom feeder, else the weight read
    const f1 = [4, 5, 6, 7].filter((f) => g.px_rd_en[f] && g.px_rd_bank[f] === bk)
    const bt1 = !!g.bt_rd1_en && g.bt_rd_bank === bk
    if (f1.length) out.push({ unit: 'feeder', ram: 'img', port: 1, bank: bk, addr: g.px_rd_addr[f1[0]], kind: 'read', who: `feeder ${f1.join(', ')}`, feeders: f1 })
    else if (bt1) out.push({ unit: 'feeder', ram: 'img', port: 1, bank: bk, addr: g.bt_rd1_addr, kind: 'read', who: 'bottom feeder' })
    else if (g.wt_gnt && g.wt_port && g.wt_bank === bk) out.push({ unit: 'weight', ram: 'img', port: 1, bank: bk, addr: KB + g.wt_word, kind: 'read', who: 'weight read' })
  }
  // ---- output RAM (one macro): port 0 the writer, port 1 the output side
  if (g.wr_en) out.push({ unit: 'writer', ram: 'out', port: 0, bank: 0, addr: g.wr_addr, kind: 'write', mask: g.wr_mask, data: g.wr_data >>> 0, who: g.row_valid ? 'tile row (4 pixels)' : 'tile row, second word' })
  if (g.os_rd_en) out.push({ unit: 'output', ram: 'out', port: 1, bank: 0, addr: g.os_rd_addr, kind: 'read', who: 'output read' })
  return out
}

const nOf = (s: Snapshot) => s.sig.n || s.st.ctrl.n
const woutOf = (s: Snapshot) => s.sig.wout || s.st.ctrl.wout_r

const ROWS: RowLayout = {
  macro: (s, ram, bank) => (ram === 'img' ? s.st.img[bank] : s.st.out),
  outBanks: 1,
  kernelRam: 'img',
  pixelLoc: (R, C) => ({ bank: R & 1, addr: (((R % RING) >> 1) << 4) | (C >> 2), byte: C & 3 }),
  // the ring holds the 24 rows up to the one the input side is writing
  imgRowOf: (bank, addr, s) => {
    if (addr >= KB) return -1
    const slot = ((addr >> 4) << 1) | bank, hi = Math.min(s.st.inp.row, Math.max(0, nOf(s) - 1))
    const R = hi - (((hi - slot) % RING) + RING) % RING
    return R >= 0 ? R : -1
  },
  imgAddrs: (N) => { const a: number[] = []; for (let p = 0; p < Math.ceil(Math.min(RING, N) / 2); p++) for (let w = 0; w < Math.ceil(N / 4); w++) a.push(p * 16 + w); return a },
  imgText: ['2 macros (banks) × 256 words: a ring of 24 image rows', '(addresses 0–191) and the kernel (192–255, both banks).', 'Row R → slot R mod 24: bank R mod 2, address (slot/2)·16 + C/4.', 'Dark: rows not in the ring at this cycle.'],
  outPixelLoc: (r, c) => ({ bank: 0, addr: ((r % OUT_SLOTS) << 4) | (c >> 2), byte: c & 3 }),
  // 16 row slots: the band being written and the one before it
  outRowOf: (_bank, addr, s) => {
    const hi = Math.min(Math.max(0, woutOf(s) - 1), s.st.wr.tile_r0 + 7), slot = addr >> 4
    const r = hi - (((hi - slot) % OUT_SLOTS) + OUT_SLOTS) % OUT_SLOTS
    return r >= 0 ? r : -1
  },
  outText: ['One macro of 256 words: output row r → slot r mod 16,', '16 words (64 pixels) per slot: pixel (r, c) → address', '(r mod 16)·16 + c/4. Two bands of 8 rows: one written, one read.'],
  outProgress: (s) => ({ ready: s.sig.rows_ready, read: s.st.os.rows_read }),
}

export const MAP: MemoryMap = {
  traffic,
  kernelBase: () => KB,
  writeWord: () => -1,
  outJob: (s) => ({ base: 0, wout: woutOf(s), sent: s.sig.words_sent, ready: 0 }),
  absoluteWords: false,
  io: (s) => ({ kernelWords: s.sig.kernel_words, imageWords: s.sig.image_words, n: s.sig.n, outActive: !!s.sig.out_active }),
  CASES,
  rows: ROWS,
  weightLoc: (wi, _K, kb) => ({ bank: 0, addr: kb + (wi >> 2), byte: wi & 3 }),
  kernelAddrs: (K, kb) => Array.from({ length: Math.max(1, Math.ceil((K * K) / 4)) }, (_, i) => kb + i),
  kernelMeaning: (_bank, addr, K, kb) => { const w = (addr - kb) * 4; return w < K * K ? `wi ${w}–${Math.min(w + 3, K * K - 1)}` : 'unused' },
  kernelText: (kb) => [`Addresses ${kb}–255 of the image RAM, the same copy`, 'in both banks (a weight read takes any free port).', `Weight wi = u·K + v → address ${kb} + wi/4, byte wi mod 4.`],
  unitText: {
    input: { sub: 'host → the image ring and the kernel (image RAM)', arrows: ['in_data, in_valid →\n← in_ready', 'port 0 when free: ia_* / ib_*\n(ring), k_wr_* (kernel)'] },
    feeder: { sub: 'Image RAM → the array: 8 feeders and the bottom feeder', file: 'pixel_feeder.v × 8, bottom_feeder.v', arrows: ['p0 (feeders 0–3), p1 (4–7);\nthe bottom feeder on both', 'feeder_px (rows) and\nbottom_px (row 8 pixels)'] },
    weight: { sub: 'kernel (image RAM) → the array, from the top', arrows: ['dout of the first free port\n(bank 0/1, port 1/0)', 'tok_w + control bits\n→ top row of the array'] },
    writer: { sub: 'tile rows → output row slots', arrows: ['row_pixels: a tile row\nfrom the rescalers', 'port 0: wr_* (one word,\nthe second one next cycle)'] },
    output: { sub: 'row slots → out_data, packed', arrows: ['dout1 (port 1):\nthe words of row r', 'out_data, out_valid →\n← out_ready (the host)'] },
  },
  busy: (s) => [...(s.st.os.in_flight ? ['output' as const] : []), ...(s.st.wf.in_flight ? ['weight' as const] : [])],
  units: { feeder: FeederUnit, weight: WeightUnit, writer: WriterUnit, output: OutputUnit },
  note: 'The image streams through a ring of 24 rows while the array computes, so images up to 64 × 64 fit in 2 KB. The output side reads rows from their slots and packs them into one stream.',
}
