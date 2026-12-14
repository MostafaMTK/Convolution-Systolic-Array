// The ws-optimized design's memory map: a ring of 28 image rows and the kernel (row-aligned at
// 224) in the two 1 KB image macros; one 1 KB output macro holding the circular buffer of
// output words (256 words, or 128 for K > 8 with the parked psums at 128 + 64b + m).
// Its traffic follows image_ram.v (port 0: writes, else the kernel read; port 1: every
// pixel-feeder read) and out_ram.v (port 0: the writer; port 1: psum reads, then output reads).
import type { Access } from '../../../memory/layout'
import type { Loc } from '../../../memory/layout'
import type { MemoryMap, RowLayout } from '../../../memory/types'
import type { Snapshot } from '../../../sim/engine'
import { CASES } from './cases'
import { FeederUnit, OutputUnit, WeightUnit, WriterUnit } from './Units'

const KB = 224, RING = 28, PSUM = 128

function traffic(s: Snapshot): Access[] {
  const g = s.sig
  const out: Access[] = []
  for (let bk = 0; bk < 2; bk++) {
    // ---- image RAM, port 0: a write if one targets this bank, else the weight feeder's kernel read
    const what = g.load_kernel ? 'kernel' : 'image'
    if (g.ia_en && g.ia_bank === bk) out.push({ unit: 'input', ram: 'img', port: 0, bank: bk, addr: g.ia_addr, kind: 'write', mask: g.ia_mask, data: g.ia_data >>> 0, who: `${what}, write channel A` })
    else if (g.ib_en && g.ib_bank === bk) out.push({ unit: 'input', ram: 'img', port: 0, bank: bk, addr: g.ib_addr, kind: 'write', mask: g.ib_mask, data: g.ib_data >>> 0, who: `${what}, write channel B (row tail)` })
    else if (g.wt_rd_en && g.wt_rd_bank === bk) out.push({ unit: 'weight', ram: 'img', port: 0, bank: bk, addr: g.wt_rd_addr, kind: 'read', who: 'weight read' })
    // ---- port 1: the pixel-feeder read on this bank (stream B of feeder f, or stream A of a chain head)
    for (let q = 0; q < 10; q++)
      if (g.px_rd_en[q] && g.px_rd_bank[q] === bk) {
        const f = q < 8 ? q : q === 8 ? 0 : 4
        out.push({ unit: 'feeder', ram: 'img', port: 1, bank: bk, addr: g.px_rd_addr[q], kind: 'read', who: `feeder ${f}, stream ${q < 8 ? 'B' : 'A'}`, feeders: [f] })
        break
      }
  }
  // ---- output RAM (one macro): port 0 the writer; port 1 psum reads first, then the output side
  if (g.c_en) out.push({ unit: 'writer', ram: 'out', port: 0, bank: 0, addr: g.c_addr, kind: 'write', mask: g.c_mask, data: g.c_data >>> 0,
    who: g.ps_wr ? `psum park, stream ${g.parity ? 'B' : 'A'}` : `output word ${s.st.wr.pk[g.gsel].pnd_w} (stream ${g.gsel})` })
  if (g.ps_rd_en) out.push({ unit: 'weight', ram: 'out', port: 1, bank: 0, addr: g.ps_rd_addr, kind: 'read', who: 'psum feeder read' })
  else if (g.os_rd_en) out.push({ unit: 'output', ram: 'out', port: 1, bank: 0, addr: g.os_rd_addr, kind: 'read', who: 'output read' })
  return out
}

const nOf = (s: Snapshot) => s.sig.n || s.st.ctrl.n
const woutOf = (s: Snapshot) => s.sig.wout || s.st.ctrl.wout_r
const ringWords = (s: Snapshot) => (s.st.ctrl.k > 8 ? 128 : 256)

/** The output word an output-RAM address holds: the one in [sent, sent + ring) that maps to it, if written yet. */
function wordAt(addr: number, s: Snapshot): number {
  const R = ringWords(s)
  if (addr >= R) return -1
  const sent = s.st.os.words_sent
  const w = sent + ((((addr - sent) % R) + R) % R)
  let hi = s.st.wr.rdy_new - 1
  for (const p of s.st.wr.pk) hi = Math.max(hi, (p.q >> 2) - (p.asm_m ? 0 : 1))
  const total = s.sig.total_words || Math.ceil(woutOf(s) ** 2 / 4)
  return w <= hi && w < total ? w : -1
}
function byteAt(addr: number, byte: number, s: Snapshot): { r: number; c: number } | null {
  const w = wordAt(addr, s), W = woutOf(s)
  if (w < 0 || W <= 0) return null
  const q = 4 * w + byte
  return q < W * W ? { r: Math.floor(q / W), c: q % W } : null
}

const ROWS: RowLayout = {
  macro: (s, ram, bank) => (ram === 'img' ? s.st.img[bank] : s.st.out),
  outBanks: 1,
  kernelRam: 'img',
  imgHi: KB - 1,
  pixelLoc: (R, C) => ({ bank: R & 1, addr: (((R % RING) >> 1) << 4) | (C >> 2), byte: C & 3 }),
  // the ring holds the 28 rows up to the one the input side is writing
  imgRowOf: (bank, addr, s) => {
    if (addr >= KB) return -1
    const slot = ((addr >> 4) << 1) | bank, hi = Math.min(s.st.inp.row, Math.max(0, nOf(s) - 1))
    const R = hi - (((hi - slot) % RING) + RING) % RING
    return R >= 0 ? R : -1
  },
  imgAddrs: (N) => { const a: number[] = []; for (let p = 0; p < Math.ceil(Math.min(RING, N) / 2); p++) for (let w = 0; w < Math.ceil(N / 4); w++) a.push(p * 16 + w); return a },
  imgText: ['2 macros (banks) × 256 words: a ring of 28 image rows', '(addresses 0–223) and the kernel (224–255).', 'Row R → slot R mod 28: bank R mod 2, address (slot/2)·16 + C/4.', 'Dark: rows not in the ring at this cycle.'],
  outPixelLoc: (r, c, s) => { const q = r * woutOf(s) + c; return { bank: 0, addr: (q >> 2) % ringWords(s), byte: q & 3 } },
  outRowOf: (_bank, addr, s) => { const at = byteAt(addr, 0, s); return at ? at.r : -1 },
  outByteAt: (_bank, addr, byte, s) => byteAt(addr, byte, s),
  outMeaning: (_bank, addr, W, s) => {
    if (addr >= ringWords(s)) return addr >= PSUM + 64 ? `psum B, column ${addr - PSUM - 64}` : `psum A, column ${addr - PSUM}`
    const w = wordAt(addr, s)
    if (w < 0) return 'free'
    const a = byteAt(addr, 0, s), b = byteAt(addr, 3, s) ?? byteAt(addr, 2, s) ?? byteAt(addr, 1, s)
    if (!a) return `word ${w}`
    return !b || b.r === a.r ? `word ${w}: row ${a.r}, px ${a.c}–${b ? b.c : a.c}` : `word ${w}: row ${a.r} px ${a.c}–${W - 1}, row ${b.r} px 0–${b.c}`
  },
  outWhere: (L) => `output word ≡ ${L.addr} mod ring size`,
  outText: ['One macro of 256 words: a ring of output words (1024 pixels),', 'pixel q = r·Wout + c → word q/4 at address (q/4) mod 256', '(mod 128 for K > 8: addresses 128–255 then hold the psums).'],
  outProgress: (s) => { const W = Math.max(1, woutOf(s)); return { ready: Math.floor((s.sig.words_ready * 4) / W), read: Math.floor((s.sig.words_sent * 4) / W) } },
}

/** The output word of a writer access: the granted packer's pending word. */
function writeWord(a: Access, s: Snapshot): number {
  if (a.unit !== 'writer' || s.sig.ps_wr) return -1
  return s.st.wr.pk[s.sig.gsel].pnd_w
}

const loc = (bank: number, addr: number, byte: number): Loc => ({ bank, addr, byte })

export const MAP: MemoryMap = {
  traffic,
  kernelBase: () => KB,
  writeWord,
  outJob: (s) => ({ base: 0, wout: woutOf(s), sent: s.sig.words_sent, ready: s.sig.words_ready }),
  absoluteWords: false,
  io: (s) => ({ kernelWords: s.sig.kernel_words, imageWords: s.sig.image_words, n: s.sig.n, outActive: !!s.sig.out_active }),
  CASES,
  rows: ROWS,
  // kernel row u -> bank u mod 2, 4 words per pair of rows
  weightLoc: (wi, K, kb) => { const u = Math.floor(wi / K), v = wi % K; return loc(u & 1, kb + (u >> 1) * 4 + (v >> 2), v & 3) },
  kernelAddrs: (K, kb) => {
    const a: number[] = []
    for (let p = 0; p < Math.ceil(K / 2); p++) for (let w = 0; w < Math.ceil(K / 4); w++) a.push(kb + p * 4 + w)
    return a
  },
  kernelMeaning: (bank, addr, K, kb) => {
    const u = ((addr - kb) >> 2) * 2 + bank, v = (addr & 3) * 4
    return u < K && v < K ? `row ${u}, v ${v}–${Math.min(v + 3, K - 1)}` : 'unused'
  },
  kernelText: (kb) => [`Addresses ${kb}–255 of both image macros, row-aligned:`, 'kernel row u → bank u mod 2, 4 words per row pair;', `W[u][v] → address ${kb} + (u/2)·4 + v/4, byte v mod 4.`, 'Cell outline: its bank (cyan 0, pink 1).'],
  unitText: {
    input: { sub: 'host → the image ring and the kernel (image RAM)', arrows: ['in_data, in_valid →\n← in_ready (ring room, port 0)', 'port 0: ia_* / ib_*\n(kernel at 224+, ring rows)'] },
    feeder: { sub: 'Image RAM → the snake: stream B per feeder, stream A from the chain', arrows: ['p1_dout (port 1):\nevery feeder read', 'feeder_px: one pixel per\narray row, enters at p = 7'] },
    weight: { title: 'Weight + psum feeders', sub: 'kernel → stationary weights; parked psums → the snake', file: 'weight_feeder.v, psum_feeder.v',
      arrows: ['wt_dout (image RAM port 0);\nparked psums (output RAM port 1)', 'tokens in snake order;\npsum into PE 0'] },
    writer: { sub: 'snake ends → rescale → the output word ring', file: 'output_writer.v (4 × out_packer)', arrows: ['the snake\'s two ends, rescaled\n(4 packers, one per stream)', 'port 0: one channel c_*,\noldest pending word first'] },
    output: { sub: 'the word ring → out_data, one word per cycle', arrows: ['dout1 (port 1), when the\npsum feeder leaves it', 'out_data (and a skid word)\n→ the host'] },
  },
  idle: (unit, s) => {
    const g = s.sig
    if (unit === 'weight') return g.wl_busy ? (g.wt_want ? 'the input side writes a row tail into this bank' : 'loading a kernel chunk: the buffer is full') : g.cmd_rd ? undefined : 'idle: the weights are in place, no psum to read back'
    if (unit === 'writer') return g.out_active ? 'no psum leaves the snake and no word is pending' : 'idle: no results yet'
    if (unit === 'feeder') return g.out_active ? 'not a read phase of any feeder' : 'idle: the array is not computing'
    if (unit === 'input' && g.load_image && !g.image_in && s.inp.in_valid) return g.ring_ok ? 'waits: the weight feeder reads this row\'s bank' : 'waits: the ring is full (rows still read)'
    return undefined
  },
  busy: (s) => [...(s.st.os.in_flight ? ['output' as const] : []), ...(s.st.wf.s1_v || s.st.wf.s2_v ? ['weight' as const] : [])],
  units: { feeder: FeederUnit, weight: WeightUnit, writer: WriterUnit, output: OutputUnit },
  note: 'The image streams through a ring of 28 rows while the array computes, and the kernel shares the image macros, so the whole design needs 3 KB of SRAM: two image macros and one output macro.',
}
