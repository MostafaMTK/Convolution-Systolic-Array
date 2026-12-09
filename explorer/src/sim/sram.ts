// =============================================================================
// sram.ts - the sky130 OpenRAM macros (1rw1r), shared by every design
// =============================================================================

/** One SRAM macro: memory, the input registers latched on the last edge, and dout. */
export interface Sram {
  mem: Uint32Array
  // port 0 (read/write), latched on the edge
  csb0: number; web0: number; mask0: number; addr0: number; din0: number
  // port 1 (read only)
  csb1: number; addr1: number
  dout0: number; dout1: number
  /** dout is valid in this cycle (a read was latched on the last edge) */
  dout0_ok: number; dout1_ok: number
}

export function newSram(words: number): Sram {
  return {
    mem: new Uint32Array(words), csb0: 1, web0: 1, mask0: 0, addr0: 0, din0: 0,
    csb1: 1, addr1: 0, dout0: 0, dout1: 0, dout0_ok: 0, dout1_ok: 0,
  }
}

/** One SRAM port request, as the RAM wrappers drive it (csb/web active low). */
export interface PortReq { csb: number; web: number; mask: number; addr: number; din: number }

export const idlePort = (): PortReq => ({ csb: 1, web: 1, mask: 0, addr: 0, din: 0 })

export function clearPort(p: PortReq): void { p.csb = 1; p.web = 1; p.mask = 0; p.addr = 0; p.din = 0 }

/**
 * One rising edge of an OpenRAM macro: inputs are latched; the write happens at the
 * following falling edge; read data appears in the cycle after the edge.
 */
export function sramEdge(m: Sram, p0: PortReq, p1: PortReq): void {
  m.csb0 = p0.csb; m.web0 = p0.web; m.mask0 = p0.mask; m.addr0 = p0.addr; m.din0 = p0.din >>> 0
  m.csb1 = p1.csb; m.addr1 = p1.addr
  if (!m.csb0 && !m.web0) {
    let w = m.mem[m.addr0]
    for (let k = 0; k < 4; k++)
      if (m.mask0 & (1 << k)) w = (w & ~(0xff << (8 * k))) | (m.din0 & (0xff << (8 * k)))
    m.mem[m.addr0] = w >>> 0
  }
  m.dout0_ok = !m.csb0 && m.web0 ? 1 : 0
  if (m.dout0_ok) m.dout0 = m.mem[m.addr0]
  m.dout1_ok = !m.csb1 ? 1 : 0
  if (m.dout1_ok) m.dout1 = m.mem[m.addr1]
}

// ---- small bit helpers the models share
export const b = (x: boolean | number): number => (x ? 1 : 0)
export const byteOf = (w: number, i: number): number => (w >>> (8 * i)) & 255
export const shr32 = (x: number, n: number): number => (n >= 32 ? 0 : x >>> n)
export const pack4 = (bytes: ArrayLike<number>, from: number): number =>
  ((bytes[from] | (bytes[from + 1] << 8) | (bytes[from + 2] << 16) | (bytes[from + 3] << 24)) >>> 0)
