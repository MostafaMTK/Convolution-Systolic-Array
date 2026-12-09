// =============================================================================
// layout.ts - where data lives in the two RAMs, and what touches them each cycle
// =============================================================================
// The address maps of rtl/image_ram.v and rtl/out_ram.v as functions, and every read and
// write of one cycle as a list, built from the simulation's port signals. Pure functions;
// tests/memory.test.ts checks them against the RAM contents the simulation produces.
// =============================================================================
import type { Snapshot } from '../sim/engine'

export type Ram = 'img' | 'out'
export interface Loc { bank: number; addr: number; byte: number }

// ---------------------------------------------------------------------------- image RAM
/** Image rows are word-aligned, 16 words (64 pixels) per row; even rows in bank 0, odd in bank 1. */
export const WORDS_PER_ROW = 16
export function pixelLoc(R: number, C: number): Loc {
  return { bank: R & 1, addr: ((R >> 1) * WORDS_PER_ROW + (C >> 2)) & 511, byte: C & 3 }
}
/** The image pixel at (bank, addr, byte), if it is inside an N x N image. */
export function pixelAt(bank: number, addr: number, byte: number, N: number): { R: number; C: number } | null {
  const R = ((addr >> 4) << 1) | bank, C = ((addr & 15) << 2) | byte
  return R < N && C < N ? { R, C } : null
}

// ---------------------------------------------------------------------------- output RAM
/** Kernel area: weight wi (= u*K + v) in global kernel word wi/4 -> bank (wi/4) mod 2, address 128 + wi/8. */
export const KERNEL_BASE = 128
/** kbase: the first address of the kernel (a design with two kernel slots has a second area) */
export function weightLoc(wi: number, kbase = KERNEL_BASE): Loc {
  const word = wi >> 2
  return { bank: word & 1, addr: kbase + (word >> 1), byte: wi & 3 }
}
/** Circular output buffer: output word w -> bank w mod 2, address (w/2) mod 128. */
export const BUFFER_WORDS = 256
export function outWordLoc(w: number): { bank: number; addr: number } {
  return { bank: w & 1, addr: (w >> 1) & 127 }
}
/** The buffer slot (0..255) of (bank, addr < 128). */
export const bufferSlot = (bank: number, addr: number) => ((addr & 127) << 1) | bank

export const byteOf = (word: number, b: number) => (word >>> (8 * b)) & 0xff

// ---------------------------------------------------------------------------- traffic
export type Unit = 'input' | 'feeder' | 'weight' | 'writer' | 'output'

export interface Access {
  unit: Unit
  ram: Ram
  port: 0 | 1
  bank: number
  addr: number
  kind: 'read' | 'write'
  /** writes: the bytes written (bit k = byte k) and the data */
  mask?: number
  data?: number
  /** who: "write channel A", "feeder 3", ... */
  who: string
  /** feeders: which feeders asked for this word */
  feeders?: number[]
}

/** Every RAM access of the cycle at s, as the chip makes it (the port arbitration included).
 *  kernelFirst: on port 0 of the output RAM the kernel write wins over the result writes
 *  (base); otherwise the result writes go first and the kernel write takes a free bank. */
export function traffic(s: Snapshot, kernelFirst = true): Access[] {
  const g = s.sig
  const out: Access[] = []
  // ---- image RAM, port 0: write channel A, else B, else the reads of feeders 0..3
  for (let bk = 0; bk < 2; bk++) {
    if (g.ia_en && g.ia_bank === bk) out.push({ unit: 'input', ram: 'img', port: 0, bank: bk, addr: g.ia_addr, kind: 'write', mask: g.ia_mask, data: g.ia_data >>> 0, who: 'write channel A' })
    else if (g.ib_en && g.ib_bank === bk) out.push({ unit: 'input', ram: 'img', port: 0, bank: bk, addr: g.ib_addr, kind: 'write', mask: g.ib_mask, data: g.ib_data >>> 0, who: 'write channel B (pending word)' })
    else {
      const fs = [0, 1, 2, 3].filter((f) => g.px_rd_en[f] && g.px_rd_bank[f] === bk)
      if (fs.length) out.push({ unit: 'feeder', ram: 'img', port: 0, bank: bk, addr: g.px_rd_addr[fs[fs.length - 1]], kind: 'read', who: `feeder${fs.length > 1 ? 's' : ''} ${fs.join(', ')}`, feeders: fs })
    }
    const fs1 = [4, 5, 6, 7].filter((f) => g.px_rd_en[f] && g.px_rd_bank[f] === bk)
    if (fs1.length) out.push({ unit: 'feeder', ram: 'img', port: 1, bank: bk, addr: g.px_rd_addr[fs1[fs1.length - 1]], kind: 'read', who: `feeder${fs1.length > 1 ? 's' : ''} ${fs1.join(', ')}`, feeders: fs1 })
  }
  // ---- output RAM, port 0: one write per bank (see kernelFirst)
  for (let bk = 0; bk < 2; bk++) {
    const kw = !!g.k_wr_en && g.k_wr_bank === bk
    const kernel: Access = { unit: 'input', ram: 'out', port: 0, bank: bk, addr: g.k_wr_addr, kind: 'write', mask: 15, data: g.k_wr_data >>> 0, who: 'kernel write' }
    const wa = !!g.wa_en && g.wa_bank === bk && !(kernelFirst && g.k_wr_en)
    const wb = !!g.wb_en && g.wb_bank === bk
    if (kernelFirst && kw) out.push(kernel)
    else if (wa) out.push({ unit: 'writer', ram: 'out', port: 0, bank: bk, addr: g.wa_addr, kind: 'write', mask: g.wa_mask, data: g.wa_data >>> 0, who: 'write channel A' })
    else if (wb) out.push({ unit: 'writer', ram: 'out', port: 0, bank: bk, addr: g.wb_addr, kind: 'write', mask: g.wb_mask, data: g.wb_data >>> 0, who: 'write channel B' })
    else if (kw) out.push(kernel)
    // port 1: the weight feeder first, otherwise the output side
    if (g.wt_rd_en && g.wt_rd_bank === bk) out.push({ unit: 'weight', ram: 'out', port: 1, bank: bk, addr: g.wt_rd_addr, kind: 'read', who: 'weight read' })
    else if (g.os_rd_en && g.os_rd_bank === bk) out.push({ unit: 'output', ram: 'out', port: 1, bank: bk, addr: g.os_rd_addr, kind: 'read', who: 'output read' })
  }
  return out
}
