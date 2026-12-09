// The weight-stationary design's memory map: base's image RAM and circular output buffer,
// the kernel row-aligned at 128 of the output RAM, and the psums of kernel chunks 0..2
// parked at 160 + m (K > 8). Its traffic follows out_ram.v's port priorities.
import type { Access } from '../../../memory/layout'
import type { MemoryMap } from '../../../memory/types'
import type { Snapshot } from '../../../sim/engine'
import { CASES } from './cases'
import { FeederUnit, WeightUnit, WriterUnit } from './Units'

const KB = 128, PSUM = 160

function traffic(s: Snapshot): Access[] {
  const g = s.sig
  const out: Access[] = []
  const lk = !!g.load_kernel, li = !!g.load_image
  for (let bk = 0; bk < 2; bk++) {
    // ---- image RAM: port 0 takes the image writes, else the reads of feeders 0..3; port 1 those of 4..7
    if (li && g.ia_en && g.ia_bank === bk) out.push({ unit: 'input', ram: 'img', port: 0, bank: bk, addr: g.ia_addr, kind: 'write', mask: g.ia_mask, data: g.ia_data >>> 0, who: 'write channel A' })
    else if (li && g.ib_en && g.ib_bank === bk) out.push({ unit: 'input', ram: 'img', port: 0, bank: bk, addr: g.ib_addr, kind: 'write', mask: g.ib_mask, data: g.ib_data >>> 0, who: 'write channel B (pending word)' })
    for (const [port, fs] of [[0, [0, 1, 2, 3]], [1, [4, 5, 6, 7]]] as const) {
      const f = fs.filter((x) => g.px_rd_en[x] && g.px_rd_bank[x] === bk)
      if (f.length && !(port === 0 && li)) out.push({ unit: 'feeder', ram: 'img', port, bank: bk, addr: g.px_rd_addr[f[0]], kind: 'read', who: `feeder ${f.join(', ')}`, feeders: [...f] })
    }
    // ---- output RAM, port 0: the kernel rows while loading, else the writer (bank 0 channel A, bank 1 channel B)
    if (lk) {
      if (g.ia_en && g.ia_bank === bk) out.push({ unit: 'input', ram: 'out', port: 0, bank: bk, addr: g.ia_addr & 255, kind: 'write', mask: g.ia_mask, data: g.ia_data >>> 0, who: 'kernel, channel A' })
      else if (g.ib_en && g.ib_bank === bk) out.push({ unit: 'input', ram: 'out', port: 0, bank: bk, addr: g.ib_addr & 255, kind: 'write', mask: g.ib_mask, data: g.ib_data >>> 0, who: 'kernel, channel B' })
    } else {
      const en = bk ? g.c1_en : g.c0_en, addr = bk ? g.c1_addr : g.c0_addr
      if (en) out.push({ unit: 'writer', ram: 'out', port: 0, bank: bk, addr, kind: 'write', mask: bk ? g.c1_mask : g.c0_mask, data: (bk ? g.c1_data : g.c0_data) >>> 0,
        who: addr >= PSUM ? `psum park, stream ${bk ? 'B' : 'A'}` : `write channel ${bk ? 'B' : 'A'}` })
    }
    // ---- port 1: psum reads first, then weight reads, then the output side
    if (g.ps_rd_en && g.ps_rd_bank === bk) out.push({ unit: 'weight', ram: 'out', port: 1, bank: bk, addr: g.ps_rd_addr, kind: 'read', who: 'psum feeder read' })
    else if (g.wt_rd_en && g.wt_rd_bank === bk) out.push({ unit: 'weight', ram: 'out', port: 1, bank: bk, addr: g.wt_rd_addr, kind: 'read', who: 'weight read' })
    else if (g.os_rd_en && g.os_rd_bank === bk) out.push({ unit: 'output', ram: 'out', port: 1, bank: bk, addr: g.os_rd_addr, kind: 'read', who: 'output read' })
  }
  return out
}

/** The output word of a writer access: the packer granted on that bank holds it. */
function writeWord(a: Access, s: Snapshot): number {
  if (a.addr >= KB) return -1
  const pk = s.st.wr.pk
  for (let k = 0; k < 4; k++) if ((s.sig.grant >> k) & 1 && (pk[k].pnd_w & 1) === a.bank) return pk[k].pnd_w
  return -1
}

export const MAP: MemoryMap = {
  traffic,
  kernelBase: () => KB,
  writeWord,
  outJob: (s) => ({ base: 0, wout: s.sig.wout, sent: s.sig.words_sent, ready: s.sig.words_ready }),
  absoluteWords: false,
  io: (s) => ({ kernelWords: s.sig.kernel_words, imageWords: s.sig.image_words, n: s.sig.n, outActive: !!s.sig.out_active }),
  CASES,
  // kernel row u -> bank u mod 2, 4 words per pair of rows
  weightLoc: (wi, K, kb) => { const u = Math.floor(wi / K), v = wi % K; return { bank: u & 1, addr: kb + (u >> 1) * 4 + (v >> 2), byte: v & 3 } },
  kernelAddrs: (K, kb, s) => {
    const a: number[] = []
    for (let p = 0; p < Math.ceil(K / 2); p++) for (let w = 0; w < Math.ceil(K / 4); w++) a.push(kb + p * 4 + w)
    if (K > 8) for (let m = 0; m < (s.sig.wout || 1); m++) a.push(PSUM + m)
    return a
  },
  kernelMeaning: (bank, addr, K, kb) => {
    if (addr >= PSUM) return `psum ${bank ? 'B' : 'A'}, column ${addr - PSUM}`
    const u = ((addr - kb) >> 2) * 2 + bank, v = (addr & 3) * 4
    return u < K && v < K ? `row ${u}, v ${v}–${Math.min(v + 3, K - 1)}` : 'unused'
  },
  kernelText: (kb) => [`Addresses ${kb}–${kb + 31} of both banks, row-aligned:`, 'kernel row u → bank u mod 2, 4 words per row pair;', `W[u][v] → address ${kb} + (u/2)·4 + v/4, byte v mod 4.`, 'Cell outline: its bank (cyan 0, pink 1).'],
  unitText: {
    input: { sub: 'host → Image RAM; the kernel → the output RAM', arrows: ['in_data, in_valid →\n← in_ready', 'port 0: ia_* / ib_* (image RAM,\nor the kernel rows in the output RAM)'] },
    feeder: { sub: 'Image RAM → the snake, two streams per row', arrows: ['p0_dout (feeders 0–3)\np1_dout (feeders 4–7)', 'feeder_px: one pixel per\narray row, enters at p = 7'] },
    weight: { title: 'Weight + psum feeders', sub: 'kernel → stationary weights; parked psums → the snake', file: 'weight_feeder.v, psum_feeder.v',
      arrows: ['dout1 (port 1): weight words\nand parked psums', 'tokens with a hop count;\npsum into PE 0'] },
    writer: { sub: 'snake ends → rescale → the output buffer', file: 'output_writer.v (4 × out_packer)', arrows: ['the snake\'s two ends, rescaled\n(4 packers, 2 per stream)', 'port 0: c0_* (bank 0)\nc1_* (bank 1), psums at 160+'] },
  },
  idle: (unit, s) => {
    const g = s.sig
    if (unit === 'weight') return g.wl_busy ? 'loading a kernel chunk: no read this cycle' : g.cmd_rd ? undefined : 'idle: the weights are in place, no psum to read back'
    if (unit === 'writer') return g.out_active ? 'no final psum leaves the snake this cycle' : 'idle: no results yet'
    if (unit === 'feeder') return g.out_active ? 'not a read phase of any feeder' : 'idle: the array is not computing'
    return undefined
  },
  busy: (s) => [...(s.st.os.in_flight ? ['output' as const] : []), ...(s.st.wf.s1_v ? ['weight' as const] : [])],
  units: { feeder: FeederUnit, weight: WeightUnit, writer: WriterUnit },
  note: 'The kernel sits row-aligned in the output RAM; for K > 8 the psums of each kernel chunk wait there too (160 + column), so port 1 serves three readers.',
}
