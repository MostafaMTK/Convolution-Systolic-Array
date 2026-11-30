// =============================================================================
// hovers.ts - the detailed explanation of whatever is under the mouse
// =============================================================================
import { BLOCKS, LINKS, ROLE_NAME, type Link } from '../graph/overview'
import { declLine, portNames } from '../data/repo'
import type { Engine, Snapshot } from '../sim/engine'
import { STATE_NAMES } from '../sim/state'
import { unCmdTag, unPosTag } from '../sim/tags'
import { fmtVal, hex, num } from '../ui/format'
import { meaning } from './signals'
import type { Explanation, Hover } from './types'

const jobOf = (s: Snapshot, e: Engine) => e.test.jobs[e.jobAtCycle(s.cycle)]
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

// ---------------------------------------------------------------------------- a block of the diagram
export const hoverBlock = (id: string): Hover => ({ key: `blk:${id}`, make: (s) => blockExplain(id, s) })

function blockExplain(id: string, s: Snapshot): Explanation {
  const b = BLOCKS.find((x) => x.id === id)!
  const ins = LINKS.filter((l) => l.to[0] === id).map((l) => l.label)
  const outs = LINKS.filter((l) => l.from[0] === id).map((l) => l.label)
  return {
    title: b.title,
    kind: `${ROLE_NAME[b.role]}: ${b.module}${b.instance ? `, ${b.instance}` : ''}`,
    body: b.about,
    rows: [
      ...(b.badge ? [{ label: 'Now', value: b.badge(s) }] : []),
      { label: 'Gets', value: ins.join(', ') || 'nothing' },
      { label: 'Sends', value: outs.join(', ') || 'nothing' },
    ],
    note: b.file ? `Its Verilog is rtl/${b.file}. Click </> on the block to read it.` : undefined,
  }
}

// ---------------------------------------------------------------------------- a wire (link)
export const hoverLink = (id: string): Hover => ({ key: `lnk:${id}`, make: (s) => linkExplain(id, s) })

function linkExplain(id: string, s: Snapshot): Explanation {
  const l = LINKS.find((x) => x.id === id)!
  const from = BLOCKS.find((b) => b.id === l.from[0])!, to = BLOCKS.find((b) => b.id === l.to[0])!
  return {
    title: `${l.label}: ${from.title} to ${to.title}`,
    kind: `${l.wires.length} signal${l.wires.length > 1 ? 's' : ''}, ${l.wires.reduce((a, w) => a + w.width, 0)} bits in all`,
    rows: l.wires.map((w) => ({
      label: `${w.dir === -1 ? '← ' : ''}${w.name}${w.width > 1 ? `[${w.width - 1}:0]` : ''}`,
      value: fmtVal(w.get(s), w.width),
      meaning: meaning(w.name),
    })),
    note: 'Signals marked ← travel back, from the receiving block to the sender.',
  }
}

// ---------------------------------------------------------------------------- one signal (waveform row)
export const hoverSignal = (name: string, width: number): Hover => ({
  key: `sig:${name}`,
  make: (s, e) => ({
    title: name,
    kind: `${width === 1 ? 'one bit' : `${width}-bit bus`}`,
    body: meaning(name) ?? '',
    rows: [{ label: `At cycle ${s.cycle}`, value: name === 'clk' ? 'rising edge at the end of the cycle' : name === 'state' ? STATE_NAMES[e.traces.state[s.cycle]] : fmtVal(e.traces[name]?.[s.cycle] ?? 0, width) }],
  }),
})

// ---------------------------------------------------------------------------- the phase
export const hoverPhase: Hover = {
  key: 'phase',
  make: (s, e) => {
    const st = e.traces.state
    let a = s.cycle, b = s.cycle
    while (a > 0 && st[a - 1] === st[s.cycle]) a--
    while (b < e.cycles - 1 && st[b + 1] === st[s.cycle]) b++
    const what = ['waits for the host to raise start', 'receives the kernel words', 'receives and realigns the image words',
      'issues one command per cycle to the array', 'waits for the last output words to be taken', 'pulses done'][st[s.cycle]]
    return {
      title: `Phase ${STATE_NAMES[st[s.cycle]]}`,
      kind: 'The controller state machine',
      body: `In this phase the controller ${what}. This visit lasts ${b - a + 1} cycle${b > a ? 's' : ''}: cycles ${a} to ${b}.`,
      note: 'IDLE → LOAD_KERNEL → LOAD_IMAGE → COMPUTE → FINISH → DONE → IDLE, one job after the other.',
    }
  },
}

// ---------------------------------------------------------------------------- a port pin
export const hoverPorts = (l: Link, end: 'from' | 'to'): Hover => ({ key: `pin:${l.id}:${end}`, make: (s) => portsExplain(l, end, s) })

function portsExplain(l: Link, end: 'from' | 'to', s: Snapshot): Explanation {
  const b = BLOCKS.find((x) => x.id === l[end][0])!
  const host = b.id.startsWith('host')
  const ports = portNames(b.id, l.wires.map((w) => w.name))
  return {
    title: host ? `Chip ports: ${l.label}` : `Ports of ${b.instance.split(' ')[0]} (${b.module})`,
    kind: `${b.title}, the ${end === 'from' ? 'sending' : 'receiving'} end of “${l.label}”`,
    body: host
      ? 'These are pins of the chip itself, declared in the port list of module conv_accel.'
      : `Inside conv_accel.v the instance connects each of its ports to a wire: .port (wire). The port name is what the module calls the signal; the wire is what the top level calls it.`,
    rows: ports.map((q) => {
      const w = l.wires.find((x) => x.name === q.wire)!
      const sendsBack = (w.dir === -1) === (end === 'from')
      return {
        label: host ? q.port : `.${q.port} (${q.wire})`,
        value: fmtVal(w.get(s), w.width),
        meaning: `${sendsBack ? 'input to' : 'output of'} this block, ${w.width} bit${w.width > 1 ? 's' : ''}. ${meaning(q.wire) ?? ''}`,
      }
    }),
    note: 'Click the pin to open conv_accel.v at these lines.',
  }
}

// ---------------------------------------------------------------------------- one wire
export const hoverWire = (l: Link, name: string): Hover => ({ key: `wire:${l.id}:${name}`, make: (s) => wireExplain(l, name, s) })

function wireExplain(l: Link, name: string, s: Snapshot): Explanation {
  const w = l.wires.find((x) => x.name === name)!
  const back = w.dir === -1
  const src = BLOCKS.find((b) => b.id === (back ? l.to[0] : l.from[0]))!
  const dst = BLOCKS.find((b) => b.id === (back ? l.from[0] : l.to[0]))!
  const portAt = (id: string) => {
    const p = portNames(id, [name])[0]
    return p ? (id.startsWith('host') ? `chip port ${p.port}` : `.${p.port}`) : 'reaches it through an assign'
  }
  const line = declLine('conv_accel.v', name)
  return {
    title: `${name}${w.width > 1 ? `[${w.width - 1}:0]` : ''}`,
    kind: `${w.width === 1 ? 'one bit' : `${w.width} bits`}, from ${src.title} to ${dst.title}`,
    body: meaning(name) ?? '',
    rows: [
      { label: 'Value now', value: fmtVal(w.get(s), w.width) },
      { label: 'Driven by', value: src.title, meaning: portAt(src.id) },
      { label: 'Read by', value: dst.title, meaning: portAt(dst.id) },
      ...(line ? [{ label: 'Declared', value: `conv_accel.v, line ${line}` }] : []),
    ],
    note: `Part of the “${l.label}” group. Click the wire to see its declaration. Drag it to move the group; double-click to put it back.`,
  }
}
