// =============================================================================
// hovers.ts - the base design's own hover cards: a PE, an image pixel, a weight, a feeder
// =============================================================================
// (blocks, wires, port pins, signals and the phase are explained by the shared
// src/explain/hovers.ts from the design's BLOCKS and LINKS)
import { arrayJob } from '../jobOf'
import type { Engine } from '../../sim/engine'
import type { Snap as Snapshot } from './state'
import { unCmdTag, unPosTag } from './tags'
import { hex, num } from '../../ui/format'
import type { Explanation, Hover } from '../../explain/types'

const jobOf = (s: Snapshot, e: Engine) => arrayJob(s, e)
const pix = (t: number) => { if (t < 0) return 'none yet'; const p = unPosTag(t); return `I[${p.r}][${p.c}]` }

// ---------------------------------------------------------------------------- a PE
export const hoverPe = (n: number): Hover => ({ key: `pe:${n}`, make: (s, e) => peExplain(n, s, e) })

export function peExplain(n: number, s: Snapshot, e: Engine): Explanation {
  const { st, sig } = s
  const pe = st.pe
  const i = n >> 3, j = n & 7
  const job = jobOf(s, e)
  const wout = job.N - job.K + 1
  const t = pe.tag_q[n] >= 0 ? unCmdTag(pe.tag_q[n]) : null
  const mac = pe.mac_q[n], sh = pe.shift_q[n]
  const r = t ? t.r0 + i : -1, c = t ? t.c0 + j : -1
  const outside = t && (r >= wout || c >= wout)
  let next = 'Nothing changes on the next edge: no token is in this PE.'
  if (mac) next = `acc becomes ${pe.first_q[n] ? '0' : num(pe.acc[n])} + ${pe.x_q[n]} × ${pe.w_q[n]} = ${num(sig.pe_acc_next[n])}.${sig.pe_finish[n] ? ' That is the last MAC: the sum is finished and goes into res, then up the column.' : ''}`
  else if (sig.pe_shift_in[n]) next = `x becomes ${sig.pe_x_in[n]} (${pix(sig.pe_xtag_in[n])}), taken from the ${j === 7 ? 'pixel feeder of row ' + i : 'PE on the right'}.`
  if (sig.pe_mac_in[n] || sig.pe_shift_in[n]) next += ` A token arrives from ${i === 0 ? 'the weight feeder' : 'the PE above'}.`
  return {
    title: `PE(${i}, ${j})`,
    kind: `Processing element in row ${i}, column ${j}`,
    body: t
      ? `This PE owns output pixel out[${r}][${c}] of the tile at (${t.r0}, ${t.c0}). Over the tile it adds up ${job.K} × ${job.K} = ${job.K * job.K} products I[${r} + u][${c} + v] × W[u][v].${outside ? ` That pixel is outside the ${wout} × ${wout} output image: the PE computes it anyway (all 64 work in lock-step) and the writer throws it away.` : ''}`
      : 'No token has reached this PE yet. When one does, the PE will own one output pixel of the current tile.',
    rows: [
      { label: 'x_q', value: `${pe.x_q[n]}`, meaning: `the pixel it holds now: ${pix(pe.x_tag[n])}` },
      { label: 'w_q', value: `${pe.w_q[n]}`, meaning: t && mac ? `the weight of its token: W[${t.u}][${t.idx - 7}]` : 'the weight of the last token' },
      { label: 'acc', value: num(pe.acc[n]), meaning: 'its running sum (24 bits, stays in the PE)' },
      { label: 'token', value: [sh && 'shift', mac && 'mac', pe.first_q[n] && 'first', pe.last_q[n] && 'last'].filter(Boolean).join(', ') || 'none', meaning: 'the control bits in this PE now' },
      { label: 'res', value: pe.res_valid_q[n] ? num(pe.res_q[n]) : 'empty', meaning: 'a finished sum moving up the column' },
    ],
    formula: mac ? `acc_next = ${pe.first_q[n] ? '0' : num(pe.acc[n])} + x × w = ${pe.first_q[n] ? '0' : num(pe.acc[n])} + ${pe.x_q[n]} × ${pe.w_q[n]} = ${num(sig.pe_acc_next[n])}` : undefined,
    next,
    note: i > 0 ? `This row works ${i} cycle${i > 1 ? 's' : ''} behind row 0: the skew.` : 'Row 0 gets its tokens straight from the weight feeder.',
  }
}

// ---------------------------------------------------------------------------- an image pixel
export const hoverPixel = (r: number, c: number): Hover => ({ key: `px:${r}:${c}`, make: (s, e) => pixelExplain(r, c, s, e) })

function pixelExplain(r: number, c: number, s: Snapshot, e: Engine): Explanation {
  const job = jobOf(s, e)
  const wout = job.N - job.K + 1
  // output pixels (R, C) with R <= r < R + K and C <= c < C + K
  const rs = [Math.max(0, r - job.K + 1), Math.min(wout - 1, r)], cs = [Math.max(0, c - job.K + 1), Math.min(wout - 1, c)]
  const uses = Math.max(0, rs[1] - rs[0] + 1) * Math.max(0, cs[1] - cs[0] + 1)
  const holders: string[] = []
  for (let n = 0; n < 64; n++) {
    if (s.st.pe.x_tag[n] < 0) continue
    const p = unPosTag(s.st.pe.x_tag[n])
    if (p.r === r && p.c === c) holders.push(`PE(${n >> 3}, ${n & 7})${s.st.pe.mac_q[n] ? ' (multiplying)' : ''}`)
  }
  return {
    title: `Image pixel I[${r}][${c}] = ${job.image[r * job.N + c]}`,
    kind: 'One 8-bit input pixel',
    body: `It is used by ${uses} output pixel${uses === 1 ? '' : 's'}: out[${rs[0]}..${rs[1]}][${cs[0]}..${cs[1]}], each multiplying it by a different weight. The chip reads it from SRAM again for every tile and kernel row that needs it; the PEs pass it to their left neighbours in between.`,
    rows: [
      { label: 'Stored in', value: `image RAM bank ${r & 1}, address ${(r >> 1) * 16 + (c >> 2)}, byte ${c & 3}`, meaning: 'even rows in bank 0, odd rows in bank 1, 16 words per row' },
      { label: 'Arrived in', value: `input word ${Math.ceil(job.K * job.K / 4) + ((r * job.N + c) >> 2)}`, meaning: 'the image is sent packed, 4 pixels per word' },
      { label: 'In a PE now', value: holders.length ? holders.join(', ') : 'none' },
    ],
  }
}

// ---------------------------------------------------------------------------- a kernel weight
export const hoverWeight = (u: number, v: number): Hover => ({ key: `w:${u}:${v}`, make: (s, e) => weightExplain(u, v, s, e) })

function weightExplain(u: number, v: number, s: Snapshot, e: Engine): Explanation {
  const job = jobOf(s, e)
  const wi = u * job.K + v
  const rows: number[] = []
  for (let i = 0; i < 8; i++) {
    const n = 8 * i
    if (s.st.pe.mac_q[n] && s.st.pe.tag_q[n] >= 0) { const t = unCmdTag(s.st.pe.tag_q[n]); if (t.u * job.K + t.idx - 7 === wi) rows.push(i) }
  }
  return {
    title: `Weight W[${u}][${v}] = ${job.kernel[wi]}`,
    kind: `Weight number ${wi} of ${job.K * job.K}`,
    body: `In every tile, the MAC that uses this weight is number ${wi + 1} of ${job.K * job.K}: kernel row ${u}, step ${v + 7} of that row's stream (the first 7 steps only shift pixels in). All 64 PEs use it, row i i cycles after row 0.`,
    rows: [
      { label: 'Stored in', value: `kernel word ${wi >> 2}, byte ${wi & 3}`, meaning: `output RAM bank ${(wi >> 2) & 1}, address ${128 + (wi >> 3)}` },
      { label: 'Used now by', value: rows.length ? `array row${rows.length > 1 ? 's' : ''} ${rows.join(', ')}` : 'no row this cycle' },
    ],
  }
}

// ---------------------------------------------------------------------------- a pixel feeder row
export const hoverFeeder = (i: number): Hover => ({ key: `fd:${i}`, make: (s) => feederExplain(i, s) })

function feederExplain(i: number, s: Snapshot): Explanation {
  const { sig, st } = s
  return {
    title: `Pixel feeder of row ${i}`,
    kind: 'pixel_feeder, a three-stage pipeline',
    body: `It streams image row r0 + u + ${i} into PE(${i}, 7), one pixel per shift. It sees each command ${i} cycle${i === 1 ? '' : 's'} after feeder 0, because the command is passed down the chain of feeders one per cycle: that delay is the skew.`,
    rows: [
      { label: 'S0 (now)', value: sig.fd_cmd_shift[i] ? `asks ${pix(sig.fd_ptag[i])}${sig.px_rd_en[i] ? `, reads bank ${sig.px_rd_bank[i]} addr ${sig.px_rd_addr[i]}` : ', its word is already here'}` : 'no command', meaning: 'the request' },
      { label: 'S1', value: st.fd.s1_read[i] ? 'the SRAM is reading' : 'no read in flight', meaning: 'the SRAM answers one cycle later' },
      { label: 'S2', value: sig.pe_shift_in[8 * i + 7] ? `gives ${sig.feeder_px[i]} = ${pix(sig.feeder_ptag[i])}` : 'idle', meaning: 'one byte of the word goes into the array' },
      { label: 'word_q', value: hex(st.fd.word_q[i]), meaning: '4 pixels kept between reads' },
    ],
    note: `Feeder ${i} reads only on cycles where cycle mod 4 = ${i % 4}; feeders 0 to 3 use SRAM port 0, 4 to 7 port 1. So two reads never collide.`,
  }
}

